import { describe, expect, it, vi } from 'vitest'
import { buildCcuInboxHandlers } from '../ccu/ccu-inbox-actions.js'
import { buildCcuDevicesHandlers } from '../ccu/ccu-devices-actions.js'
import { fakeDeps } from './ccu-fake.js'
import type { HmDevice } from 'nodehomematic'

const ADDRESS = '00315F298E5093'
function plain(address: string): HmDevice {
  return { address, type: 'HmIP-eTRV-2', name: null, channels: [] }
}
const input = { integrationId: 'hm_1', address: ADDRESS }

describe('confirmCcuInboxDevice', () => {
  it('takes the device out of the inbox through the facade, only once confirmed', async () => {
    const confirmInboxDevice = vi.fn(async () => ({ address: ADDRESS, readyConfig: true }))
    const changed = vi.fn()
    const { deps, logger } = fakeDeps({ confirmInboxDevice })
    const handlers = buildCcuInboxHandlers({ ...deps, ccuChanged: changed })
    await expect(handlers.confirmCcuInboxDevice({ ...input, confirmed: false })).rejects.toThrow(
      /confirmation/,
    )
    expect(confirmInboxDevice).not.toHaveBeenCalled()

    expect(await handlers.confirmCcuInboxDevice({ ...input, confirmed: true })).toEqual({
      address: ADDRESS,
      inbox: false,
    })
    expect(confirmInboxDevice).toHaveBeenCalledWith(ADDRESS)
    expect(changed).toHaveBeenCalledWith('hm_1')
    expect(
      logger.lines.some(
        (l) =>
          l.extras?.meta?.['address'] === ADDRESS && l.extras?.meta?.['integrationId'] === 'hm_1',
      ),
    ).toBe(true)
  })

  it('tags the log line with the Dominevo device id when the CCU device is adopted', async () => {
    const { deps, logger } = fakeDeps({
      confirmInboxDevice: async () => ({ address: ADDRESS, readyConfig: true }),
    })
    const handlers = buildCcuInboxHandlers({
      ...deps,
      adoptedAddresses: async () => new Map([[ADDRESS, 42]]),
    })
    await handlers.confirmCcuInboxDevice({ ...input, confirmed: true })
    expect(logger.lines.some((l) => l.tags['deviceId'] === 42)).toBe(true)
  })

  it('fails when the CCU still lists the device in the inbox, and announces no change', async () => {
    const changed = vi.fn()
    const { deps } = fakeDeps({
      confirmInboxDevice: async () => ({ address: ADDRESS, readyConfig: false }),
    })
    const handlers = buildCcuInboxHandlers({ ...deps, ccuChanged: changed })
    await expect(handlers.confirmCcuInboxDevice({ ...input, confirmed: true })).rejects.toThrow(
      /still lists/,
    )
    expect(changed).not.toHaveBeenCalled()
  })
})

describe('listCcuDevices inbox flag', () => {
  it('marks the devices the CCU holds in its inbox, and no other', async () => {
    const { deps } = fakeDeps({
      devices: () => [plain(ADDRESS), plain('OTHER000000001')],
      inboxAddresses: async () => [ADDRESS],
    })
    const out = await buildCcuDevicesHandlers(deps).listCcuDevices({ integrationId: 'hm_1' })
    expect(out.devices.map((d) => [d.address, d.inbox])).toEqual([
      [ADDRESS, true],
      ['OTHER000000001', false],
    ])
  })

  it('logs an unreadable inbox once per change of state, not on every poll', async () => {
    let failing = true
    const { deps, logger } = fakeDeps({
      devices: () => [plain(ADDRESS)],
      inboxAddresses: async () => {
        if (failing) throw new Error('no WebUI credentials')
        return []
      },
    })
    const handlers = buildCcuDevicesHandlers(deps)
    await handlers.listCcuDevices({ integrationId: 'hm_1' })
    await handlers.listCcuDevices({ integrationId: 'hm_1' })
    expect(logger.lines.filter((l) => l.level === 'warn')).toHaveLength(1)
    failing = false
    await handlers.listCcuDevices({ integrationId: 'hm_1' })
    expect(logger.lines.filter((l) => /read again/.test(l.message))).toHaveLength(1)
    failing = true
    await handlers.listCcuDevices({ integrationId: 'hm_1' })
    expect(logger.lines.filter((l) => l.level === 'warn')).toHaveLength(2)
  })

  it('says unknown (null), never "not in the inbox", when the CCU cannot be asked', async () => {
    const { deps, logger } = fakeDeps({
      devices: () => [plain(ADDRESS)],
      inboxAddresses: async () => {
        throw new Error('no WebUI credentials')
      },
    })
    const out = await buildCcuDevicesHandlers(deps).listCcuDevices({ integrationId: 'hm_1' })
    expect(out.devices[0]?.inbox).toBeNull()
    expect(logger.lines.some((l) => l.level === 'warn' && /inbox/.test(l.message))).toBe(true)
  })
})
