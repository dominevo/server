import { describe, expect, it, vi } from 'vitest'
import type { HmSysVar } from 'nodehomematic'
import { buildCcuFaultHandlers } from '../ccu/ccu-faults-actions.js'
import { watchdogFaultReading } from '../homematic-fault-mapping.js'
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

/** A WatchDog alarm variable: the CCU makes it read-only for a value write. */
function sysVar(name: string, value: boolean): HmSysVar {
  return { id: name, name, type: 'LOGIC', value, writable: false, isInternal: false }
}

function setup(facade: Parameters<typeof fakeDeps>[0]) {
  const refreshHub = vi.fn().mockResolvedValue(undefined)
  const { deps, logger } = fakeDeps(facade === null ? null : { refreshHub, ...facade })
  const ccuChanged = vi.fn().mockResolvedValue(undefined)
  const withGateway = { ...deps, refreshGateway: ccuChanged, gatewayDeviceId: () => 77 }
  return { handlers: buildCcuFaultHandlers(withGateway), logger, ccuChanged, refreshHub }
}

describe('WatchDog alarm reading', () => {
  it('maps to no fault', () => {
    const cleared = [sysVar('WatchDog: low-voltage', false)]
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
  it('acknowledges the read-only alarm variable (never writes it), refreshes the gateway and logs the device id', async () => {
    const acknowledgeAlarm = vi
      .fn()
      .mockResolvedValue({ name: 'WatchDog: low-voltage', alState: 'false', value: false })
    const setSystemVariable = vi.fn()
    const { handlers, logger, ccuChanged } = setup({
      systemVariables: () => [sysVar('WatchDog: low-voltage', true)],
      acknowledgeAlarm,
      setSystemVariable,
    })
    const out = await handlers.resetWatchdogFault({
      integrationId: 'hm_1',
      key: 'low-voltage',
      confirmed: true,
    })
    expect(out).toEqual({ ok: true })
    expect(acknowledgeAlarm).toHaveBeenCalledWith('WatchDog: low-voltage')
    expect(setSystemVariable).not.toHaveBeenCalled()
    expect(ccuChanged).toHaveBeenCalledWith('hm_1')
    expect(logger.lines.some((l) => l.tags['deviceId'] === 77)).toBe(true)
  })

  it('fails, logging it with the device id, when the alarm is still active after the acknowledgement', async () => {
    const { handlers, logger, ccuChanged } = setup({
      systemVariables: () => [sysVar('WatchDog: low-voltage', true)],
      acknowledgeAlarm: vi
        .fn()
        .mockResolvedValue({ name: 'WatchDog: low-voltage', alState: 'true', value: true }),
    })
    await expect(
      handlers.resetWatchdogFault({ integrationId: 'hm_1', key: 'low-voltage', confirmed: true }),
    ).rejects.toThrow(/still active/)
    expect(ccuChanged).not.toHaveBeenCalled()
    expect(logger.lines.some((l) => l.level === 'warn' && l.tags['deviceId'] === 77)).toBe(true)
  })

  it('refuses a key that is not a WatchDog alarm and one the CCU has no variable for', async () => {
    const acknowledgeAlarm = vi.fn()
    const { handlers } = setup({ systemVariables: () => [], acknowledgeAlarm })
    await expect(
      handlers.resetWatchdogFault({ integrationId: 'hm_1', key: 'radio-silent', confirmed: true }),
    ).rejects.toThrow(/not a WatchDog/)
    await expect(
      handlers.resetWatchdogFault({ integrationId: 'hm_1', key: 'low-voltage', confirmed: true }),
    ).rejects.toThrow(/no system variable/)
    expect(acknowledgeAlarm).not.toHaveBeenCalled()
  })

  it('surfaces a failure saying which alarm and why, logging it with the device id', async () => {
    const { handlers, logger, ccuChanged } = setup({
      systemVariables: () => [sysVar('WatchDog: low-voltage', true)],
      acknowledgeAlarm: vi.fn().mockRejectedValue(new Error('Unknown alarm')),
    })
    await expect(
      handlers.resetWatchdogFault({ integrationId: 'hm_1', key: 'low-voltage', confirmed: true }),
    ).rejects.toThrow(/did not acknowledge the alarm "WatchDog: low-voltage": Unknown alarm/)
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
      acknowledgeAlarm: async () => {
        order.push('write')
        return { name: 'WatchDog: low-voltage', alState: 'false', value: false }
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
