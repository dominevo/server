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
  const { deps, logger } = fakeDeps(facade)
  const ccuChanged = vi.fn()
  const withGateway = { ...deps, ccuChanged, gatewayDeviceId: async () => 77 }
  return { handlers: buildCcuFaultHandlers(withGateway), logger, ccuChanged }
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
    expect(out).toEqual({ acknowledged: 1, failures: [{ id: '1', error: 'denied' }] })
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
