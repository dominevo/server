/**
 * The hub-wide widget library (planning#1388): publish then list, author-or-admin gates, the
 * bound, a design the schema refuses, and an entry that outlives the provider.
 *
 * Disarm: drop the `existing.data.authorId !== actor.userId && !actor.isAdmin` test in
 * `unpublish` (or in the replace branch) and the non-author specs fail; drop the `count` check
 * and the bound spec fails; restore the in-memory kind per provider and the restart spec fails.
 */
import {
  WIDGET_LIBRARY_MAX,
  deviceTilesCapability,
  makeInMemoryRecords,
  type CapCaller,
  type IScopedLogger,
  type WidgetDesign,
  type WidgetNode,
  WIDGET_MAX_DEPTH,
} from '@dominevo/types'
import { englishLookup } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createDeviceTilesProvider } from '../device-tiles-provider.js'
import { NO_HEALTH_PORTS } from './no-health-ports.js'
import { deviceTilesRecordKinds } from '../record-kinds.js'
import { createGridPresets } from '../grid-presets.js'
import { createWidgetLibrary } from '../widget-library.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

const ALICE: CapCaller = { userId: 'u-alice', isAdmin: false }
const BOB: CapCaller = { userId: 'u-bob', isAdmin: false }
const ROOT: CapCaller = { userId: 'u-root', isAdmin: true }
const USERS: Readonly<Record<string, { username: string; isAdmin: boolean }>> = {
  'u-alice': { username: 'alice', isAdmin: false },
  'u-bob': { username: 'bob', isAdmin: false },
  'u-root': { username: 'root', isAdmin: true },
}

const design = (id: string, name = 'Front door'): WidgetDesign => ({
  version: 2,
  id,
  name,
  place: 'home',
  families: ['small'],
  sources: [],
  sizes: { small: { kind: 'text', text: name } },
  tap: 'open-app',
})

const deepDesign = (depth: number): WidgetDesign => {
  let tree: WidgetNode = { kind: 'text', text: 'x' }
  for (let i = 0; i < depth; i += 1) tree = { kind: 'row', children: [tree] }
  return { ...design('deep'), sizes: { small: tree } }
}

async function setup() {
  const world = makeInMemoryRecords('device-tiles')
  await world.records.declare(deviceTilesRecordKinds)
  const kind = world.records.kind(deviceTilesRecordKinds['widget-library'])
  const presetKind = world.records.kind(deviceTilesRecordKinds['grid-presets'])
  let clock = 1_000
  /** A provider over the same records: calling it twice is a restart of the hub's process. */
  const boot = () =>
    createDeviceTilesProvider({
      health: NO_HEALTH_PORTS,
      gridPresets: createGridPresets({ kind: () => presetKind, logger }),
      widgetLibrary: createWidgetLibrary({
        kind: () => kind,
        logger,
        now: () => (clock += 1),
      }),
      catalogLookup: () => englishLookup,
      deviceManager: () => null,
      actions: () => null,
      heroLayout: () => null,
      addonNames: () => new Map(),
      todayExtremes: { read: async () => null },
      clusterMetrics: {
        nodeMetric: async () => ({ status: 'failed', reason: 'no-value' }),
        pipelineMetric: async () => ({ status: 'failed', reason: 'no-value' }),
      },
      coreBlocks: () => null,
      deviceList: () => null,
      deviceStates: () => null,
      deviceProvider: () => null,
      subject: async (userId) => {
        const u = USERS[userId]
        return u === undefined ? null : { ...u, scopes: [] }
      },
      logger,
    })
  return { kind, boot, provider: boot() }
}

describe('widget library', () => {
  it('refuses a design over a bound with its typed reason, and stores nothing', async () => {
    const { provider } = await setup()
    expect(
      await provider.publishDesign({
        design: deepDesign(WIDGET_MAX_DEPTH + 2),
        caller: ALICE,
      }),
    ).toEqual({ status: 'refused', reason: 'too-deep' })
    expect((await provider.listSharedDesigns({ caller: ALICE })).entries).toHaveLength(0)
  })

  it('publishes a design whose device and camera sources omit the device id (unbound)', async () => {
    const { provider } = await setup()
    const unbound: WidgetDesign = {
      ...design('unbound'),
      sources: [
        { key: 'a', kind: 'device', cap: 'lock' },
        { key: 'cam', kind: 'camera' },
      ],
    }
    expect((await provider.publishDesign({ design: unbound, caller: ALICE })).status).toBe('ok')
  })

  it('lists what was published, with the author and the time', async () => {
    const { provider } = await setup()
    const first = await provider.publishDesign({
      design: design('d1'),
      caller: ALICE,
    })
    if (first.status !== 'ok') throw new Error('expected ok')
    await provider.publishDesign({
      design: design('d2', 'Garage'),
      caller: BOB,
    })
    const list = await provider.listSharedDesigns({ caller: BOB })
    expect(list.max).toBe(WIDGET_LIBRARY_MAX)
    expect(list.entries.map((e) => e.design.name)).toEqual(['Garage', 'Front door'])
    expect(list.entries[1]).toMatchObject({
      id: first.entry.id,
      authorId: 'u-alice',
      authorName: 'alice',
    })
    expect(list.entries[1]?.publishedAt).toBeGreaterThan(0)
  })

  it('refuses an unpublish by a non-author, allows the author and an administrator', async () => {
    const { provider } = await setup()
    const a = await provider.publishDesign({
      design: design('d1'),
      caller: ALICE,
    })
    const b = await provider.publishDesign({
      design: design('d2'),
      caller: ALICE,
    })
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected ok')
    expect(await provider.unpublishDesign({ id: a.entry.id, caller: BOB })).toEqual({
      status: 'refused',
      reason: 'not-author',
    })
    expect((await provider.listSharedDesigns({ caller: BOB })).entries).toHaveLength(2)
    expect((await provider.unpublishDesign({ id: a.entry.id, caller: ALICE })).status).toBe('ok')
    expect((await provider.unpublishDesign({ id: b.entry.id, caller: ROOT })).status).toBe('ok')
    expect((await provider.listSharedDesigns({ caller: BOB })).entries).toHaveLength(0)
    expect(await provider.unpublishDesign({ id: b.entry.id, caller: ROOT })).toEqual({
      status: 'refused',
      reason: 'not-found',
    })
  })

  it('replaces only for the author or an administrator, keeping the entry and its author', async () => {
    const { provider } = await setup()
    const a = await provider.publishDesign({
      design: design('d1'),
      caller: ALICE,
    })
    if (a.status !== 'ok') throw new Error('expected ok')
    const next = design('d1', 'Renamed')
    expect(
      await provider.publishDesign({
        design: next,
        replaceId: a.entry.id,
        caller: BOB,
      }),
    ).toEqual({ status: 'refused', reason: 'not-author' })
    const byAdmin = await provider.publishDesign({
      design: next,
      replaceId: a.entry.id,
      caller: ROOT,
    })
    if (byAdmin.status !== 'ok') throw new Error('expected ok')
    expect(byAdmin.entry).toMatchObject({
      id: a.entry.id,
      authorId: 'u-alice',
    })
    const list = await provider.listSharedDesigns({ caller: BOB })
    expect(list.entries.map((e) => e.design.name)).toEqual(['Renamed'])
  })

  it('refuses a publish over the bound, and a replace is still allowed at the bound', async () => {
    const { provider, kind } = await setup()
    const first = await provider.publishDesign({
      design: design('d0'),
      caller: ALICE,
    })
    if (first.status !== 'ok') throw new Error('expected ok')
    for (let i = 1; i < WIDGET_LIBRARY_MAX; i += 1) {
      await kind.put({
        id: `e${i}`,
        data: { ...first.entry, id: `e${i}`, design: design(`d${i}`) },
      })
    }
    expect(await provider.publishDesign({ design: design('over'), caller: BOB })).toEqual({
      status: 'refused',
      reason: 'limit',
    })
    expect(await kind.count({})).toBe(WIDGET_LIBRARY_MAX)
    const replaced = await provider.publishDesign({
      design: design('d0', 'Same slot'),
      replaceId: first.entry.id,
      caller: ALICE,
    })
    expect(replaced.status).toBe('ok')
  })

  it('does not let two concurrent publishes pass the bound together', async () => {
    const { provider, kind } = await setup()
    const seed = await provider.publishDesign({
      design: design('d0'),
      caller: ALICE,
    })
    if (seed.status !== 'ok') throw new Error('expected ok')
    for (let i = 1; i < WIDGET_LIBRARY_MAX - 1; i += 1) {
      await kind.put({ id: `e${i}`, data: { ...seed.entry, id: `e${i}` } })
    }
    const results = await Promise.all([
      provider.publishDesign({ design: design('x1'), caller: ALICE }),
      provider.publishDesign({ design: design('x2'), caller: BOB }),
    ])
    expect(results.map((r) => r.status).toSorted()).toEqual(['ok', 'refused'])
    expect(await kind.count({})).toBe(WIDGET_LIBRARY_MAX)
  })

  it('refuses a design the schema refuses, before the provider runs', () => {
    const publish = deviceTilesCapability.methods.publishDesign
    expect(publish.input.safeParse({ design: design('d1') }).success).toBe(true)
    expect(publish.input.safeParse({ design: { ...design('d1'), name: '' } }).success).toBe(false)
    expect(publish.input.safeParse({ design: { ...design('d1'), tap: 'nope' } }).success).toBe(
      false,
    )
    expect(publish.input.safeParse({ design: { id: 'd1' } }).success).toBe(false)
  })

  it('refuses a caller that is not an enabled user', async () => {
    const { provider } = await setup()
    const ghost: CapCaller = { userId: 'u-gone', isAdmin: false }
    expect(await provider.publishDesign({ design: design('d1'), caller: ghost })).toEqual({
      status: 'refused',
      reason: 'unavailable',
    })
    await expect(provider.listSharedDesigns({ caller: ghost })).rejects.toThrow()
  })

  it('keeps an entry across a restart of the provider', async () => {
    const { provider, boot } = await setup()
    const a = await provider.publishDesign({
      design: design('d1'),
      caller: ALICE,
    })
    if (a.status !== 'ok') throw new Error('expected ok')
    const restarted = boot()
    const list = await restarted.listSharedDesigns({ caller: BOB })
    expect(list.entries.map((e) => e.id)).toEqual([a.entry.id])
    expect((await restarted.unpublishDesign({ id: a.entry.id, caller: ALICE })).status).toBe('ok')
  })
})
