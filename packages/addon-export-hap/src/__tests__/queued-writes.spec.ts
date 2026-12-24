/**
 * The six writes of the export cap run in the queue of the bridges (D1243): while a start or a
 * move holds it they do nothing, then they act on the bridge that is running, not on the one that
 * was. One that waits long says so, once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HAP_DEFAULT_INSTANCE_ID } from '../hap-instance-kinds.js'
import {
  CAMERA,
  exposureOf,
  GATE,
  LAMP,
  recordPublishes,
  TestAddon,
} from './announce-addon-fixture.js'

const ID = HAP_DEFAULT_INSTANCE_ID
const instanceId = ID
const deviceId = '8'
const action = { kind: 'action' as const, actionId: GATE.actionId }

type Provider = ReturnType<TestAddon['provider']>

const WRITES: readonly {
  readonly name: string
  readonly exposure: TestAddon['exposure']
  readonly write: (provider: Provider) => Promise<unknown> | undefined
}[] = [
  {
    name: 'exposeDevice',
    exposure: exposureOf([LAMP]),
    write: (p) => p.exposeDevice({ instanceId, deviceId }),
  },
  {
    name: 'setExposedName',
    exposure: exposureOf([CAMERA]),
    write: (p) => p.setExposedName?.({ instanceId, deviceId, name: 'Porch' }),
  },
  {
    name: 'unexposeDevice',
    exposure: exposureOf([CAMERA]),
    write: (p) => p.unexposeDevice({ instanceId, deviceId }),
  },
  {
    name: 'exposeEntity',
    exposure: exposureOf([LAMP]),
    write: (p) => p.exposeEntity?.({ instanceId, entity: action }),
  },
  {
    name: 'unexposeEntity',
    exposure: exposureOf([LAMP], [GATE]),
    write: (p) => p.unexposeEntity?.({ instanceId, entity: action }),
  },
  {
    name: 'applyDeviceSettingsPatch',
    exposure: exposureOf([CAMERA]),
    write: (p) =>
      p.applyDeviceSettingsPatch?.({
        deviceId: 8,
        patch: { [`hap:${ID}:8:streamPreference`]: 'mid' },
      }),
  },
]

const addons: TestAddon[] = []
const startedWith = async (exposure: TestAddon['exposure']): Promise<TestAddon> => {
  const addon = Object.assign(new TestAddon(), { bridgeIds: [ID], exposure })
  addons.push(addon)
  await addon.start()
  return addon
}
const flush = () => vi.advanceTimersByTimeAsync(0)
const waits = (addon: TestAddon) =>
  addon.logger.lines.filter((l) => l.message.includes('is waiting for the bridges'))

beforeEach(() => {
  vi.useFakeTimers()
  recordPublishes()
})
afterEach(async () => {
  for (const addon of addons.splice(0)) for (const dispose of addon.disposers) await dispose()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe.each(WRITES)('$name', ({ name, exposure, write }) => {
  it('does nothing while the queue is held, then writes on the bridge that replaced the old one', async () => {
    const addon = await startedWith(exposure)
    const before = addon.runtimeOf(ID)
    const free = addon.occupyQueue()
    const replaced = addon.restartBridgeQueued(ID)
    const writing = write(addon.provider())
    await flush()
    expect(addon.stored.size).toBe(0)
    expect(addon.runtimeOf(ID)).toBe(before)

    free()
    await replaced
    await writing
    const now = addon.runtimeOf(ID)
    expect(now).not.toBe(before)
    expect(addon.stored.get(ID)).toBeDefined()
    expect(now.exposure).toEqual(addon.stored.get(ID))
    expect(before.exposure).toEqual(exposure)
    expect(before.exposed.size).toBe(0)
  })

  it('says once that it waits', async () => {
    const addon = await startedWith(exposure)
    const free = addon.occupyQueue()
    const writing = write(addon.provider())
    await vi.advanceTimersByTimeAsync(4_000)
    expect(waits(addon)).toEqual([])
    await vi.advanceTimersByTimeAsync(20_000)
    expect(waits(addon)).toEqual([
      expect.objectContaining({
        level: 'warn',
        meta: expect.objectContaining({ write: name }),
        tags: name.endsWith('Entity') ? {} : { deviceId: 8 },
      }),
    ])
    free()
    await writing
    await vi.advanceTimersByTimeAsync(20_000)
    expect(waits(addon)).toHaveLength(1)
  })

  it('says nothing when it goes through at once', async () => {
    const addon = await startedWith(exposure)
    await write(addon.provider())
    await vi.advanceTimersByTimeAsync(20_000)
    expect(waits(addon)).toEqual([])
  })
})
