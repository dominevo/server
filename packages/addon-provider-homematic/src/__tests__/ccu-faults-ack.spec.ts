import { describe, expect, it, vi } from 'vitest'
import type { HmSysVar } from 'nodehomematic'
import { buildCcuFaultHandlers } from '../ccu/ccu-faults-actions.js'
import { WATCHDOG_CLEAR_VALUE, watchdogFaultReading } from '../homematic-fault-mapping.js'
import { fakeDeps } from './ccu-fake.js'

function message(id: string, acknowledgeable: boolean) {
  return {
    id,
    name: null,
    address: 'ABC',
    channel: 0,
    type: 'STICKY_UNREACH',
    timestamp: 1,
    acknowledgeable,
  }
}

function sysVar(name: string, value: boolean): HmSysVar {
  return { id: name, name, type: 'LOGIC', value, writable: true, isInternal: false }
}

function setup(facade: Parameters<typeof fakeDeps>[0]) {
  const refreshHub = vi.fn().mockResolvedValue(undefined)
  const { deps, logger } = fakeDeps(facade === null ? null : { refreshHub, ...facade })
  const ccuChanged = vi.fn().mockResolvedValue(undefined)
  const withGateway = { ...deps, refreshGateway: ccuChanged, gatewayDeviceId: () => 77 }
  return { handlers: buildCcuFaultHandlers(withGateway), logger, ccuChanged, refreshHub }
}

describe('WatchDog reset value', () => {
  it('maps to no fault', () => {
    const cleared = [sysVar('WatchDog: low-voltage', WATCHDOG_CLEAR_VALUE)]
    expect(watchdogFaultReading(cleared, 1).active).toBe(false)
    expect(watchdogFaultReading([sysVar('WatchDog: low-voltage', true)], 1).active).toBe(true)
  })
})

describe('acknowledgeAllServiceMessages', () => {
  it('acknowledges only the acknowledgeable ones, refreshes the gateway, logs with the gateway device id', async () => {
    const acknowledgeServiceMessage = vi.fn().mockResolvedValue(undefined)
    const { handlers, logger, ccuChanged } = setup({
      serviceMessages: async () => [message('1', true), message('2', false), message('3', true)],
      acknowledgeServiceMessage,
    })
    const out = await handlers.acknowledgeAllServiceMessages({
      integrationId: 'hm_1',
      confirmed: true,
    })
    expect(acknowledgeServiceMessage.mock.calls.map((c) => c[0])).toEqual(['1', '3'])
    expect(out).toEqual({ acknowledged: 2, failures: [] })
    expect(ccuChanged).toHaveBeenCalledWith('hm_1')
    expect(logger.lines.some((l) => l.tags['deviceId'] === 77)).toBe(true)
  })

  it('names the messages that failed and keeps going', async () => {
    const acknowledgeServiceMessage = vi
      .fn()
      .mockRejectedValueOnce(new Error('denied'))
      .mockResolvedValue(undefined)
    const { handlers } = setup({
      serviceMessages: async () => [message('1', true), message('3', true)],
      acknowledgeServiceMessage,
    })
    const out = await handlers.acknowledgeAllServiceMessages({
      integrationId: 'hm_1',
      confirmed: true,
    })
    expect(out).toEqual({
      acknowledged: 1,
      failures: [{ id: '1', label: 'STICKY_UNREACH · ABC', error: 'denied' }],
    })
  })

  it('refuses without the confirmation', async () => {
    const acknowledgeServiceMessage = vi.fn()
    const { handlers } = setup({ serviceMessages: async () => [], acknowledgeServiceMessage })
    await expect(
      handlers.acknowledgeAllServiceMessages({ integrationId: 'hm_1', confirmed: false }),
    ).rejects.toThrow(/confirmation/)
  })
})

describe('resetWatchdogFault', () => {
  it('writes the clear value to the variable, refreshes the gateway and logs the device id', async () => {
    const setSystemVariable = vi.fn().mockResolvedValue(undefined)
    const { handlers, logger, ccuChanged } = setup({
      systemVariables: () => [sysVar('WatchDog: low-voltage', true)],
      setSystemVariable,
    })
    const out = await handlers.resetWatchdogFault({
      integrationId: 'hm_1',
      key: 'low-voltage',
      confirmed: true,
    })
    expect(out).toEqual({ ok: true })
    expect(setSystemVariable).toHaveBeenCalledWith('WatchDog: low-voltage', WATCHDOG_CLEAR_VALUE)
    expect(ccuChanged).toHaveBeenCalledWith('hm_1')
    expect(logger.lines.some((l) => l.tags['deviceId'] === 77)).toBe(true)
  })

  it('refuses a key that is not a WatchDog alarm and one the CCU has no variable for', async () => {
    const setSystemVariable = vi.fn()
    const { handlers } = setup({ systemVariables: () => [], setSystemVariable })
    await expect(
      handlers.resetWatchdogFault({ integrationId: 'hm_1', key: 'radio-silent', confirmed: true }),
    ).rejects.toThrow(/not a WatchDog/)
    await expect(
      handlers.resetWatchdogFault({ integrationId: 'hm_1', key: 'low-voltage', confirmed: true }),
    ).rejects.toThrow(/no system variable/)
    expect(setSystemVariable).not.toHaveBeenCalled()
  })

  it('surfaces a write failure, logging it with the device id', async () => {
    const { handlers, logger, ccuChanged } = setup({
      systemVariables: () => [sysVar('WatchDog: low-voltage', true)],
      setSystemVariable: vi.fn().mockRejectedValue(new Error('read-only')),
    })
    await expect(
      handlers.resetWatchdogFault({ integrationId: 'hm_1', key: 'low-voltage', confirmed: true }),
    ).rejects.toThrow(/read-only/)
    expect(ccuChanged).not.toHaveBeenCalled()
    expect(logger.lines.some((l) => l.level === 'warn' && l.tags['deviceId'] === 77)).toBe(true)
  })
})

describe('the fresh state is published before the action answers', () => {
  it('reset: refreshes the hub, then awaits the gateway re-read, before resolving', async () => {
    const order: string[] = []
    let gatewayDone = false
    const { deps } = fakeDeps({
      systemVariables: () => [sysVar('WatchDog: low-voltage', true)],
      setSystemVariable: async () => {
        order.push('write')
      },
      refreshHub: async () => {
        order.push('refreshHub')
      },
    })
    const handlers = buildCcuFaultHandlers({
      ...deps,
      refreshGateway: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        gatewayDone = true
        order.push('gateway')
      },
    })
    await handlers.resetWatchdogFault({
      integrationId: 'hm_1',
      key: 'low-voltage',
      confirmed: true,
    })
    expect(gatewayDone).toBe(true)
    expect(order).toEqual(['write', 'refreshHub', 'gateway'])
  })

  it('ack-all: the same, and nothing is refreshed when nothing was acknowledged', async () => {
    const { handlers, ccuChanged, refreshHub } = setup({
      serviceMessages: async () => [message('2', false)],
      acknowledgeServiceMessage: vi.fn(),
    })
    await handlers.acknowledgeAllServiceMessages({ integrationId: 'hm_1', confirmed: true })
    expect(refreshHub).not.toHaveBeenCalled()
    expect(ccuChanged).not.toHaveBeenCalled()
    const acked = setup({
      serviceMessages: async () => [message('1', true)],
      acknowledgeServiceMessage: vi.fn().mockResolvedValue(undefined),
    })
    await acked.handlers.acknowledgeAllServiceMessages({ integrationId: 'hm_1', confirmed: true })
    expect(acked.refreshHub).toHaveBeenCalledTimes(1)
    expect(acked.ccuChanged).toHaveBeenCalledWith('hm_1')
  })

  it('tags the integration when no gateway is adopted, and logs an unreadable message list', async () => {
    const { deps, logger } = fakeDeps({
      serviceMessages: async () => {
        throw new Error('no credentials')
      },
    })
    await expect(
      buildCcuFaultHandlers(deps).acknowledgeAllServiceMessages({
        integrationId: 'hm_1',
        confirmed: true,
      }),
    ).rejects.toThrow(/no credentials/)
    expect(logger.lines.some((l) => l.level === 'warn' && l.tags['integrationId'] === 'hm_1')).toBe(
      true,
    )
  })
})
