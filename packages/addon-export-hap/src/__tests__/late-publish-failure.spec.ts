/**
 * A publish that fails AFTER the start (planning#1548): a rename, a settings refresh, a rebuild by
 * the reconcile, a bridge restarted by hand. It is in the status of its own bridge and tried again
 * by the one retry of D1243, until it works or nobody wants it any more.
 */
import { Accessory } from '@homebridge/hap-nodejs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NETWORK_SETTLED_RECHECK_MS, NETWORK_UNSETTLED_RECHECK_MS } from '../announce-network.js'
import { BridgeHost } from '../bridge-host.js'
import { HAP_DEFAULT_INSTANCE_ID } from '../hap-instance-kinds.js'
import {
  CAMERA,
  exposureOf,
  GATE,
  LAMP,
  type PublishRecorder,
  recordPublishes,
  TestAddon,
} from './announce-addon-fixture.js'

const MAIN_ID = HAP_DEFAULT_INSTANCE_ID
const OTHER_ID = 'hap-b2'
const CAMERA_DEVICE = { type: 'camera', name: 'Camera', features: ['motion'], probed: true }
const key = (setting: string) => `hap:${MAIN_ID}:8:${setting}`

let hap: PublishRecorder
const addons: TestAddon[] = []

const started = async (
  over: Partial<Pick<TestAddon, 'bridgeIds' | 'exposure'>> = {},
): Promise<TestAddon> => {
  const addon = Object.assign(new TestAddon(), {
    bridgeIds: [MAIN_ID],
    exposure: exposureOf([CAMERA]),
    ...over,
  })
  addons.push(addon)
  await addon.start()
  return addon
}
const patch = (addon: TestAddon, values: Record<string, unknown>) =>
  addon.provider().applyDeviceSettingsPatch?.({ deviceId: 8, patch: values })
const attempts = () => vi.mocked(Accessory.prototype.publish).mock.calls.length
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const firstRetry = () => pass(NETWORK_UNSETTLED_RECHECK_MS)

beforeEach(() => {
  vi.useFakeTimers()
  hap = recordPublishes()
})
afterEach(async () => {
  for (const addon of addons.splice(0)) for (const dispose of addon.disposers) await dispose()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('a publish that fails after the start is shown and tried again', () => {
  it('after a rename, under the new name', async () => {
    const addon = await started()
    hap.refused.add('Porch')
    await expect(
      addon.provider().setExposedName?.({ instanceId: MAIN_ID, deviceId: '8', name: 'Porch' }),
    ).rejects.toThrow('Porch refused')
    expect(await addon.status()).toMatchObject({
      linkState: 'error',
      error: expect.stringContaining('1 devices and 0 actions'),
    })

    hap.refused.clear()
    await firstRetry()
    expect(hap.seen()).toEqual(['Camera@eth0', 'Porch@eth0'])
    expect((await addon.status()).error).toBeUndefined()
  })

  it('after a settings refresh, which keeps the device exposed with its new settings', async () => {
    const addon = await started()
    hap.refused.add('Camera')
    await patch(addon, { [key('streamPreference')]: 'mid' })
    expect((await addon.status()).error).toContain('1 devices')
    expect(addon.devicesOf(MAIN_ID)).toEqual([
      expect.objectContaining({
        deviceId: '8',
        settings: expect.objectContaining({ streamPreference: 'mid' }),
      }),
    ])

    hap.refused.clear()
    await firstRetry()
    expect(hap.seen()).toEqual(['Camera@eth0', 'Camera@eth0'])
    expect((await addon.status()).error).toBeUndefined()
  })

  it('after a rebuild by the reconcile, under the name it moved to', async () => {
    const addon = await started()
    addon.deviceOf = () => ({ ...CAMERA_DEVICE, name: 'Garden' })
    hap.refused.add('Garden')
    addon.rebuild(MAIN_ID, '8')
    await pass(0)
    expect((await addon.status()).error).toContain('1 devices')

    hap.refused.clear()
    await firstRetry()
    expect(hap.seen()).toEqual(['Camera@eth0', 'Garden@eth0'])
    expect((await addon.status()).error).toBeUndefined()
  })

  it('for an action exposed again', async () => {
    vi.spyOn(BridgeHost.prototype, 'add').mockResolvedValue(false)
    const addon = await started({ exposure: exposureOf([], [GATE]) })
    hap.refused.add(GATE.displayName)
    const entity = { kind: 'action' as const, actionId: GATE.actionId }
    await expect(addon.provider().exposeEntity?.({ instanceId: MAIN_ID, entity })).rejects.toThrow(
      'refused',
    )
    expect((await addon.status()).error).toContain('0 devices and 1 actions')
    hap.refused.clear()
    await firstRetry()
    expect(hap.seen()).toHaveLength(2)
    expect((await addon.status()).error).toBeUndefined()
  })

  it('for a bridge that a change of its record could not start again', async () => {
    const addon = await started({ bridgeIds: [MAIN_ID, OTHER_ID] })
    addon.unreadable.add(OTHER_ID)
    await expect(addon.restartBridgeQueued(OTHER_ID)).rejects.toThrow('busy')
    const status = await addon.provider().getStatus({ instanceId: OTHER_ID })
    expect(status.error).toContain(`Bridge ${OTHER_ID} (record store is busy)`)
    addon.unreadable.clear()
    await firstRetry()
    expect((await addon.provider().getStatus({ instanceId: OTHER_ID })).error).toBeUndefined()
    expect(hap.seen()).toHaveLength(3)
  })
})

describe('the retry', () => {
  it('waits longer each time, up to five minutes, and never overlaps', async () => {
    const addon = await started()
    hap.refused.add('Camera')
    await patch(addon, { [key('streamPreference')]: 'mid' })
    const from = attempts()
    const at: number[] = []
    for (let s = 5; s <= 1_200; s += 5) {
      const before = attempts()
      await pass(5_000)
      const more = attempts() - before
      expect(more).toBeLessThanOrEqual(1)
      if (more === 1) at.push(s)
    }
    expect(at).toEqual([15, 45, 105, 225, 465, 765, 1065])
    expect(attempts() - from).toBe(at.length)
  })

  it('is soon again for something that fails while another failure already waits long', async () => {
    const addon = await started({
      exposure: exposureOf([CAMERA, { ...CAMERA, deviceId: '9', displayName: 'Yard' }]),
    })
    hap.refused.add('Camera')
    await patch(addon, { [key('streamPreference')]: 'mid' })
    await pass(470_000)
    hap.refused.add('Yard')
    await addon.provider().applyDeviceSettingsPatch?.({
      deviceId: 9,
      patch: { [`hap:${MAIN_ID}:9:streamPreference`]: 'mid' },
    })
    hap.refused.clear()
    await firstRetry()
    expect((await addon.status()).error).toBeUndefined()
  })

  it('leaves a device alone while a reconcile is building it', async () => {
    const addon = await started()
    addon.deviceOf = () => CAMERA_DEVICE
    hap.refused.add('Camera')
    await patch(addon, { [key('streamPreference')]: 'mid' })
    hap.refused.clear()
    let open = () => {}
    addon.buildGate = new Promise((resolve) => {
      open = resolve
    })
    addon.rebuild(MAIN_ID, '8')
    const builds = addon.built.length
    await firstRetry()
    addon.buildGate = null
    open()
    await pass(NETWORK_SETTLED_RECHECK_MS)
    expect(addon.built).toHaveLength(builds + 1)
    expect(hap.seen()).toEqual(['Camera@eth0', 'Camera@eth0'])
    expect((await addon.status()).error).toBeUndefined()
  })

  it.each([
    [
      'unexposed',
      (addon: TestAddon) => addon.provider().unexposeDevice({ instanceId: MAIN_ID, deviceId: '8' }),
    ],
    ['switched off', (addon: TestAddon) => patch(addon, { [key('enabled')]: false })],
    [
      'gone with the export',
      async (addon: TestAddon) => {
        for (const dispose of addon.disposers) await dispose()
      },
    ],
  ])('ends when the device is %s', async (_how, leave) => {
    const addon = await started()
    hap.refused.add('Camera')
    await patch(addon, { [key('streamPreference')]: 'mid' })
    await leave(addon)
    hap.refused.clear()
    const before = attempts()
    await pass(3 * NETWORK_SETTLED_RECHECK_MS)
    expect(attempts()).toBe(before)
  })

  it('is not started for a first expose that was refused: the operator has the answer', async () => {
    const addon = await started({ exposure: exposureOf([]) })
    hap.refused.add('Camera')
    await expect(
      addon.provider().exposeDevice({ instanceId: MAIN_ID, deviceId: '8' }),
    ).rejects.toThrow('refused')
    expect((await addon.status()).error).toBeUndefined()
    const before = attempts()
    await pass(NETWORK_SETTLED_RECHECK_MS)
    expect(attempts()).toBe(before)
  })
})

describe('a bridge stopped while a rebuild waits', () => {
  /** A call that waits until it is let go. */
  const held = () => {
    let letGo = () => {}
    const wait = new Promise<void>((resolve) => {
      letGo = resolve
    })
    return { wait, letGo: () => letGo() }
  }

  it('for the old accessory to go down publishes nothing', async () => {
    const addon = await started()
    const { wait, letGo } = held()
    const [old] = addon.built
    if (old === undefined) throw new Error('nothing was built')
    vi.mocked(old.dispose).mockReturnValueOnce(wait)
    const attached = addon.attach(MAIN_ID, CAMERA)
    const ended = expect(attached).rejects.toThrow('was stopped while device 8')
    await pass(0)
    expect(old.dispose).toHaveBeenCalledOnce()
    await addon.stopBridge(MAIN_ID)
    letGo()
    await ended
    expect(hap.seen()).toEqual(['Camera@eth0'])
    expect(addon.built[1]?.dispose).toHaveBeenCalledOnce()
  })

  it('for its build leaves the old accessory to the stop, which takes it down', async () => {
    const yard = { ...CAMERA, deviceId: '9', displayName: 'Yard' }
    const addon = await started({ exposure: exposureOf([yard, CAMERA]) })
    const [oldYard, old] = addon.built
    if (oldYard === undefined || old === undefined) throw new Error('nothing was built')
    const build = held()
    addon.buildGate = build.wait
    const ended = expect(addon.attach(MAIN_ID, CAMERA)).rejects.toThrow('was stopped')
    // the stop is still at the first device when the build of the second one comes back
    const first = held()
    vi.mocked(oldYard.dispose).mockReturnValueOnce(first.wait)
    const stopping = addon.stopBridge(MAIN_ID)
    await pass(0)
    build.letGo()
    await ended
    first.letGo()
    await stopping
    expect(old.dispose).toHaveBeenCalledOnce()
  })

  it('for the build of a bridged device disposes the new one and leaves the old one to the stop', async () => {
    const other = { ...LAMP, deviceId: '9', displayName: 'Other lamp' }
    const addon = await started({ exposure: exposureOf([other, LAMP]) })
    const [oldOther, old] = addon.built
    if (oldOther === undefined || old === undefined) throw new Error('nothing was built')
    const build = held()
    addon.buildGate = build.wait
    const ended = expect(addon.attach(MAIN_ID, LAMP)).rejects.toThrow('was stopped while device 7')
    // the stop is still at the first device: the bridge holds the old accessory of the second one
    const first = held()
    vi.mocked(oldOther.dispose).mockReturnValueOnce(first.wait)
    const stopping = addon.stopBridge(MAIN_ID)
    await pass(0)
    build.letGo()
    await ended
    expect(addon.built[2]?.dispose).toHaveBeenCalledOnce()
    expect(old.dispose).not.toHaveBeenCalled()
    first.letGo()
    await stopping
    expect(old.dispose).toHaveBeenCalledOnce()
  })

  it('for the first publish of the bridge itself takes the bridge off the network again', async () => {
    const addon = await started({ exposure: exposureOf([]) })
    const { wait, letGo } = held()
    vi.mocked(Accessory.prototype.publish).mockReturnValueOnce(wait)
    const ended = expect(addon.attach(MAIN_ID, LAMP)).rejects.toThrow('was stopped while device 7')
    await pass(0)
    const bridge = addon.runtimeOf(MAIN_ID).bridgeHost.accessory
    expect(bridge).not.toBeNull()
    await addon.stopBridge(MAIN_ID)
    letGo()
    await ended
    expect(vi.mocked(Accessory.prototype.unpublish).mock.contexts).toContain(bridge)
    expect(addon.built[0]?.dispose).toHaveBeenCalledOnce()
  })

  it('for its publish takes the accessory off the network again', async () => {
    const addon = await started()
    const { wait, letGo } = held()
    vi.mocked(Accessory.prototype.publish).mockReturnValueOnce(wait)
    const ended = expect(addon.attach(MAIN_ID, CAMERA)).rejects.toThrow('was stopped')
    await pass(0)
    await addon.stopBridge(MAIN_ID)
    letGo()
    await ended
    const rebuilt = addon.built[1]
    expect(vi.mocked(Accessory.prototype.unpublish).mock.contexts).toContain(rebuilt?.accessory)
    expect(rebuilt?.dispose).toHaveBeenCalledOnce()
  })
})

describe('the status of a bridge', () => {
  /** Two bridges, the second one with a camera that cannot be published. */
  const oneFailing = async () => {
    const addon = await started({ bridgeIds: [MAIN_ID, OTHER_ID], exposure: exposureOf([LAMP]) })
    hap.refused.add('Camera')
    addon.stored.set(OTHER_ID, exposureOf([CAMERA]))
    await addon.restartBridgeQueued(OTHER_ID)
    return addon
  }
  const errorOf = async (addon: TestAddon, instanceId: string) =>
    (await addon.provider().getStatus({ instanceId })).error

  it('is an error only for the bridge that has the problem', async () => {
    const addon = await oneFailing()
    expect(await errorOf(addon, OTHER_ID)).toContain(`Bridge ${OTHER_ID}`)
    expect(await errorOf(addon, MAIN_ID)).toBeUndefined()
    expect((await addon.status()).error).toContain(`Bridge ${OTHER_ID}`)
  })

  it('is the same after a retry that failed again', async () => {
    const addon = await oneFailing()
    await firstRetry()
    expect(await errorOf(addon, OTHER_ID)).toContain(`Bridge ${OTHER_ID}`)
    expect(await errorOf(addon, MAIN_ID)).toBeUndefined()
  })

  it.each(['disabled', 'deleted'] as const)('is clear once that bridge is %s', async (how) => {
    const addon = await oneFailing()
    if (how === 'disabled') addon.disabled.add(OTHER_ID)
    await addon.changeBridge(OTHER_ID, how === 'disabled' ? 'enabled' : how)
    expect((await addon.status()).error).toBeUndefined()
  })

  it.each([
    'disabled',
    'deleted',
  ] as const)('is clear once a bridge that could not start is %s', async (how) => {
    const addon = await started({ bridgeIds: [MAIN_ID, OTHER_ID] })
    addon.unreadable.add(OTHER_ID)
    await expect(addon.restartBridgeQueued(OTHER_ID)).rejects.toThrow('busy')
    expect((await addon.status()).error).toContain('busy')
    addon.unreadable.clear()
    if (how === 'disabled') addon.disabled.add(OTHER_ID)
    await addon.changeBridge(OTHER_ID, how === 'disabled' ? 'enabled' : how)
    expect((await addon.status()).error).toBeUndefined()
  })
})
