/** The dashboards as `local-auth` builds them (planning#765): where a condition is really read. */
import {
  type AddonApi,
  type AutomationWhen,
  type CapCaller,
  createRecordsAccess,
  UserRecordSchema,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../../sqlite-storage/__tests__/support/records-world.js'
import { sharingRecordKinds } from '../../sharing-record-kinds.js'
import { SharingStore } from '../../sharing-store.js'
import {
  clearPersonDeviceReach,
  type PersonDeviceReachOf,
  publishPersonDeviceReach,
} from '../device-reach.js'
import { OFFERED_HELD_MS } from '../offered-cache.js'
import { createDashboards } from '../wire.js'
import { ALICE, BOB, silentLogger } from './support.js'

const CAMERA = 5
const ADDRESS = 'rtsp://someone:hunter2@camera.test/live'

/** Only alice sees the camera. */
const reachOf: PersonDeviceReachOf = ({ userId }) => {
  const has = () => userId === 'alice'
  return {
    sight: () => (has() ? 'seen' : 'hidden'),
    mayCommand: has,
    mayWatch: has,
    mayChart: has,
  }
}

const reads = (fieldPath: string, value: string): AutomationWhen => ({
  kind: 'device-is',
  deviceId: CAMERA,
  cap: 'stream-catalog',
  fieldPath,
  operator: 'contains',
  value,
})

const account = (id: string) =>
  UserRecordSchema.parse({
    id,
    username: id,
    passwordHash: '',
    isAdmin: false,
    scopes: [],
    createdAt: 0,
    updatedAt: 0,
  })

async function wired() {
  const w = makeRecordsWorld()
  await w.provider.init()
  const records = createRecordsAccess({
    owner: 'local-auth',
    transport: w.transportFor('local-auth'),
    secrets: null,
  })
  await records.declare(sharingRecordKinds)
  const slice = vi.fn(
    async (_: unknown): Promise<unknown> => ({
      main: ADDRESS,
      descriptors: [{ url: ADDRESS }],
    }),
  )
  const offered = vi.fn(async (_: { deviceId: number }) => ({
    caps: [{ cap: 'stream-catalog', fields: [{ path: 'main', kind: 'string' }] }],
  }))
  // Test boundary: the calls the wiring makes, in place of the whole client.
  const api = {
    deviceState: { getCapSlice: { query: slice } },
    deviceManager: { getWireableFields: { query: offered } },
  } as unknown as AddonApi
  const service = await createDashboards({
    records,
    sharing: new SharingStore(records.kind(sharingRecordKinds['sharing-grants']), { owners: {} }),
    users: () => ({ findById: async (id) => account(id) }),
    eventBus: { emit: vi.fn() },
    api: () => api,
    logger: silentLogger(),
  })
  return { service, slice, offered }
}

type Wired = Awaited<ReturnType<typeof wired>>

async function ask({ service }: Wired, caller: CapCaller, ...whens: readonly AutomationWhen[]) {
  const conditions = whens.map((when, i) => ({ widgetId: `w${i}`, when }))
  return (await service.judgeConditions({ caller, conditions })).map(({ verdict }) => verdict)
}

beforeEach(() => publishPersonDeviceReach(reachOf))
afterEach(() => {
  clearPersonDeviceReach(reachOf)
  vi.useRealTimers()
})

describe('the conditions of the wired dashboards', () => {
  it('are read from the live state, only what the device offers and without its login', async () => {
    const w = await wired()
    expect(
      await ask(
        w,
        ALICE,
        reads('main', 'camera.test'),
        reads('main', 'hunter2'),
        reads('descriptors.0.url', 'camera.test'),
      ),
    ).toEqual(['shown', 'hidden', 'unknown'])
    expect(w.slice.mock.calls).toEqual([
      [{ deviceId: CAMERA, capName: 'stream-catalog', confirmed: true }],
    ])
    expect(w.offered.mock.calls).toEqual([[{ deviceId: CAMERA }]])
  })

  it('ask what a device offers once in a while, and how it is every time', async () => {
    const w = await wired()
    const main = reads('main', 'camera.test')
    vi.useFakeTimers({ toFake: ['Date'] })
    await ask(w, ALICE, main)
    await ask(w, ALICE, main)
    expect(w.offered).toHaveBeenCalledTimes(1)
    expect(w.slice).toHaveBeenCalledTimes(2)
    vi.setSystemTime(Date.now() + OFFERED_HELD_MS)
    await ask(w, ALICE, main)
    expect(w.offered).toHaveBeenCalledTimes(2)
  })

  it('give nobody the answer of somebody else', async () => {
    const w = await wired()
    const main = reads('main', 'camera.test')
    expect(await ask(w, ALICE, main)).toEqual(['shown'])
    expect(await ask(w, BOB, main)).toEqual(['unknown'])
    expect(w.slice).toHaveBeenCalledTimes(1)
    expect(await ask(w, ALICE, main)).toEqual(['shown'])
  })

  it('ask again after a read of what the device offers that failed', async () => {
    const w = await wired()
    const main = reads('main', 'camera.test')
    w.offered.mockRejectedValueOnce(new Error('no answer'))
    expect(await ask(w, ALICE, main)).toEqual(['unknown'])
    expect(await ask(w, ALICE, main)).toEqual(['shown'])
  })
})
