/* eslint-disable @typescript-eslint/consistent-type-assertions -- test mocks cross typed service boundaries */
/**
 * planning#961 — an `areas` grant on a PARENT area admits a device that sits in a
 * grandchild, on a RUNNING hub: through the real device-meta mirror, the real
 * `createTrpcContext` lookup builder and the real `checkScopeAccess`. No grant is
 * re-saved between the moves below; only the device row / the area tree change.
 *
 * The matcher alone is proved elsewhere (`scope-access.spec`, with an injected
 * lookup). This spec proves the WIRING: `makeDeviceScopeLookup` must supply
 * `getAreaId` / `getAreas` from the mirror, and the mirror must follow both a device
 * moving (`areaId` event) and the tree changing (`areaTree` event).
 * Neutralisation: drop `getAreaId` / `getAreas` from `makeDeviceScopeLookup` and every
 * "admits" expectation flips to a denial (an absent area source admits nothing).
 */
import type { Area, IScopedLogger, TokenScope } from '@dominevo/types'
import { checkScopeAccess } from '@dominevo/server/system'
import { describe, expect, it, vi } from 'vitest'
import type { AddonRegistryService } from '../../../core/addon/addon-registry.service.js'
import {
  AREAS_STALE_MS,
  DeviceMetaMirror,
  type MirrorTimings,
} from '../../../core/addon/device-meta-mirror.js'
import type { AuthService } from '../../../core/auth/auth.service.js'
import { createTrpcContext } from '../trpc.context.js'
import type { TrpcRequest } from '../trpc.context.js'

const DEVICE = 77
const PATH = 'cameraStreams.getCameraStreams'

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

const HOUSE: Area = { id: 'house', name: 'House', parentId: null }
const FLOOR: Area = { id: 'floor', name: 'Floor 1', parentId: 'house' }
const LOUNGE_UNDER_FLOOR: Area = { id: 'lounge', name: 'Lounge', parentId: 'floor' }
const LOUNGE_DETACHED: Area = { id: 'lounge', name: 'Lounge', parentId: null }

interface World {
  deviceArea: string | null
  tree: readonly Area[]
  failTree?: boolean
}

/** Controllable clock and scheduler for the mirror's retry / revalidate timing. */
function timed() {
  let nowMs = 1_000_000
  const scheduled: Array<() => void> = []
  const timings: Partial<MirrorTimings> = {
    now: () => nowMs,
    schedule: (fn) => {
      scheduled.push(fn)
    },
  }
  return {
    timings,
    scheduled,
    advance: (ms: number) => {
      nowMs += ms
    },
    runScheduled: () => {
      for (const fn of scheduled.splice(0)) fn()
    },
  }
}

function build(world: World, timings: Partial<MirrorTimings> = {}) {
  const mirror = new DeviceMetaMirror(
    async () => [
      {
        id: DEVICE,
        type: 'camera',
        location: null,
        parentDeviceId: null,
        areaId: world.deviceArea,
      },
    ],
    { parentDeviceId: () => null, type: () => null, location: () => null },
    logger(),
    async () => [],
    timings,
    async () => {
      if (world.failTree === true) throw new Error('hub busy')
      return world.tree
    },
  )
  // The hub's AddonRegistryService delegates its `getPersisted*` reads to this mirror.
  const registry = {
    getPersistedAncestors: (id: number) => mirror.ancestorsOf(id),
    getPersistedType: (id: number) => mirror.typeOf(id),
    getPersistedLocation: (id: number) => mirror.locationOf(id),
    getPersistedOwner: (id: number) => mirror.ownerOf(id),
    getPersistedGrantees: (id: number) => mirror.granteesOf(id),
    isPersistedDeviceAbsent: (id: number) => mirror.isConfirmedAbsent(id),
    getPersistedAreaId: (id: number) => mirror.areaIdOf(id),
    getPersistedAreas: () => mirror.areas(),
  } as unknown as AddonRegistryService
  return { mirror, registry }
}

const emptyReq = { headers: {} } as unknown as TrpcRequest
const fakeAuth = {
  verifyToken: () => {
    throw new Error('this test drives a token-less request')
  },
} as unknown as AuthService

const GRANT_ON_HOUSE: readonly TokenScope[] = [
  { type: 'device', selector: { kind: 'areas', areas: ['house'] }, access: ['view'] },
]

it('the lookup tells a device that is confirmed gone from one that is not known (planning#765)', async () => {
  const { mirror, registry } = build({ deviceArea: null, tree: [] })
  const { deviceScopeLookup: devices } = await createTrpcContext(emptyReq, fakeAuth, registry)
  const GONE = 404
  await mirror.refreshAll()
  expect(devices?.isConfirmedAbsent?.(GONE)).toBe(false)
  mirror.onDeviceEvent({ deviceId: GONE })
  await vi.waitFor(() => expect(devices?.isConfirmedAbsent?.(GONE)).toBe(true))
  // Refused before and after alike: no access rule reads it.
  expect(devices?.getOwner?.(GONE)).toBeUndefined()
})

async function admits(registry: AddonRegistryService): Promise<boolean> {
  const ctx = await createTrpcContext(emptyReq, fakeAuth, registry)
  return checkScopeAccess(GRANT_ON_HOUSE, PATH, { deviceId: DEVICE }, ctx.deviceScopeLookup).ok
}

describe('an areas grant on a parent area, through the real lookup builder (planning#961)', () => {
  it('admits a device put into a grandchild area, with no grant re-save', async () => {
    const world: World = { deviceArea: null, tree: [HOUSE, FLOOR, LOUNGE_UNDER_FLOOR] }
    const { mirror, registry } = build(world)
    await mirror.refreshAll()
    expect(await admits(registry)).toBe(false) // in no area yet

    world.deviceArea = 'lounge' // the operator moves the camera; the grant is untouched
    mirror.onDeviceEvent({ deviceId: DEVICE, field: 'areaId', value: 'lounge' })
    await vi.waitFor(() => expect(mirror.areaIdOf(DEVICE)).toBe('lounge'))

    expect(await admits(registry)).toBe(true)
  })

  it('follows the TREE: an area moved under the granted parent admits its devices', async () => {
    const world: World = { deviceArea: 'lounge', tree: [HOUSE, FLOOR, LOUNGE_DETACHED] }
    const { mirror, registry } = build(world)
    await mirror.refreshAll()
    expect(await admits(registry)).toBe(false) // the lounge is outside the house

    world.tree = [HOUSE, FLOOR, LOUNGE_UNDER_FLOOR]
    mirror.onDeviceEvent({ field: 'areaTree' })
    await vi.waitFor(() => expect(mirror.areas()).toHaveLength(3))
    await vi.waitFor(() =>
      expect(mirror.areas().find((a) => a.id === 'lounge')?.parentId).toBe('floor'),
    )

    expect(await admits(registry)).toBe(true)
  })

  it('a failed area read keeps the previous tree: the grant never vanishes, never widens', async () => {
    const world: World = { deviceArea: 'lounge', tree: [HOUSE, FLOOR, LOUNGE_UNDER_FLOOR] }
    const t = timed()
    const { mirror, registry } = build(world, t.timings)
    await mirror.refreshAll()
    expect(await admits(registry)).toBe(true)

    world.failTree = true
    await mirror.refreshAreas() // throws: nothing changes
    expect(mirror.areas()).toHaveLength(3)
    expect(await admits(registry)).toBe(true) // still admitted after the failed read
  })

  it('a failed BOOT read is retried on the bounded backoff, and the grant then admits', async () => {
    const world: World = {
      deviceArea: 'lounge',
      tree: [HOUSE, FLOOR, LOUNGE_UNDER_FLOOR],
      failTree: true,
    }
    const t = timed()
    const { mirror, registry } = build(world, t.timings)
    await mirror.refreshAll()
    expect(await admits(registry)).toBe(false) // no tree yet: fail closed
    expect(t.scheduled).toHaveLength(1) // the retry is queued

    world.failTree = false
    t.runScheduled()
    await vi.waitFor(() => expect(mirror.areas()).toHaveLength(3))
    expect(await admits(registry)).toBe(true)
  })

  it('a DROPPED areaTree event is repaired once the cached tree is stale (serve-and-revalidate)', async () => {
    const world: World = { deviceArea: 'lounge', tree: [HOUSE, FLOOR, LOUNGE_DETACHED] }
    const t = timed()
    const { mirror, registry } = build(world, t.timings)
    await mirror.refreshAll()
    expect(await admits(registry)).toBe(false)

    world.tree = [HOUSE, FLOOR, LOUNGE_UNDER_FLOOR] // re-parented; the event never arrives
    expect(await admits(registry)).toBe(false) // inside the window: the cache answers
    t.advance(AREAS_STALE_MS + 1)
    expect(await admits(registry)).toBe(false) // stale: still SERVES the cache...
    await vi.waitFor(() =>
      expect(mirror.areas().find((a) => a.id === 'lounge')?.parentId).toBe('floor'),
    )
    expect(await admits(registry)).toBe(true) // ...and the background re-read landed
  })

  it('an areaTree event DURING a slow read is not absorbed: a second read follows it', async () => {
    const world: World = { deviceArea: 'lounge', tree: [HOUSE, FLOOR, LOUNGE_DETACHED] }
    const t = timed()
    const releases: Array<() => void> = []
    let reads = 0
    const mirror = new DeviceMetaMirror(
      async () => [
        { id: DEVICE, type: 'camera', location: null, parentDeviceId: null, areaId: 'lounge' },
      ],
      { parentDeviceId: () => null, type: () => null, location: () => null },
      logger(),
      async () => [],
      t.timings,
      async () => {
        reads += 1
        const snapshot = world.tree // the read sees the tree as it was when it STARTED
        if (reads <= 2) await new Promise<void>((r) => releases.push(r))
        return reads <= 2 ? snapshot : world.tree
      },
    )
    const registry = {
      getPersistedAncestors: () => [],
      getPersistedType: (id: number) => mirror.typeOf(id),
      getPersistedLocation: () => null,
      getPersistedOwner: () => undefined,
      getPersistedGrantees: () => [],
      isPersistedDeviceAbsent: () => false,
      getPersistedAreaId: (id: number) => mirror.areaIdOf(id),
      getPersistedAreas: () => mirror.areas(),
    } as unknown as AddonRegistryService
    const boot = mirror.refreshAreas() // slow first read, started on the detached tree
    world.tree = [HOUSE, FLOOR, LOUNGE_UNDER_FLOOR] // the operator re-parents meanwhile
    mirror.onDeviceEvent({ field: 'areaTree' }) // ...and the event lands DURING the read
    releases[0]?.()
    await vi.waitFor(() => expect(releases).toHaveLength(2)) // the dirty re-read started
    releases[1]?.()
    await boot
    expect(reads).toBe(2)
    expect(mirror.areas().find((a) => a.id === 'lounge')?.parentId).toBe('floor')
    await mirror.refreshAll() // device meta (areaId) only; the tree is already current
    expect(await admits(registry)).toBe(true)
  })

  it('never starts a second CONCURRENT area read, and never a stale-triggered one under a pending retry', async () => {
    const world: World = { deviceArea: null, tree: [HOUSE], failTree: true }
    const t = timed()
    const { mirror } = build(world, t.timings)
    await mirror.refreshAreas() // fails: one retry timer pending
    expect(t.scheduled).toHaveLength(1)
    t.advance(AREAS_STALE_MS + 1)
    mirror.areas() // stale, but the retry owns the next read
    mirror.areas()
    expect(t.scheduled).toHaveLength(1)
  })
})

describe('a legacy locations grant (planning#961)', () => {
  it('admits nothing and is reported ONCE per selector, not per call', async () => {
    const world: World = { deviceArea: 'lounge', tree: [HOUSE, FLOOR, LOUNGE_UNDER_FLOOR] }
    const { mirror, registry } = build(world)
    await mirror.refreshAll()
    const warn = vi.fn()
    const ctx = await createTrpcContext(emptyReq, fakeAuth, registry, {
      info: vi.fn(),
      warn,
    })
    const legacy: readonly TokenScope[] = [
      {
        type: 'device',
        selector: { kind: 'locations', locations: ['Kitchen-legacy'] },
        access: ['view'],
      },
    ]
    for (let i = 0; i < 5; i += 1) {
      expect(checkScopeAccess(legacy, PATH, { deviceId: DEVICE }, ctx.deviceScopeLookup).ok).toBe(
        false,
      )
    }
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
