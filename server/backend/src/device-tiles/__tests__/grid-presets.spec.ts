/**
 * Per-user grid presets (planning#1431) through the real provider over in-memory records.
 *
 * Disarm: drop the `existing.data.userId !== userId` tests in the store and the other-user specs
 * fail; drop the version compare and the stale spec fails; drop `gridPresetViolation` and the
 * four grid specs fail; drop the `count` check and the 33rd-preset spec fails; make
 * `removeDevice` a no-op and the removal spec fails.
 */
import {
  GRID_PRESET_NAME_MAX,
  GRID_PRESET_SLOTS,
  GRID_PRESETS_MAX,
  GridPresetInputSchema,
  GridPresetSchema,
  makeInMemoryRecords,
  reconcileRemovedDevices,
  type CapCaller,
  type GridCell,
  type GridPreset,
  type GridPresetInput,
  type IScopedLogger,
} from '@dominevo/types'
import { englishLookup } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createDeviceTilesProvider } from '../device-tiles-provider.js'
import { NO_HEALTH_PORTS } from './no-health-ports.js'
import { createGridPresets, gridPresetRemovalHook, tombstoneSourceOf } from '../grid-presets.js'
import { deviceTilesRecordKinds } from '../record-kinds.js'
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

/** What the caller may see: an admin sees every device, a user with no scope sees none. */
const ADMIN = { username: 'alice', isAdmin: true, scopes: [] }
const BLIND = { username: 'alice', isAdmin: false, scopes: [] }

async function setup(opts: { readonly bound?: boolean } = {}) {
  let subject: typeof ADMIN = ADMIN
  const world = makeInMemoryRecords('device-tiles')
  await world.records.declare(deviceTilesRecordKinds)
  const kind = world.records.kind(deviceTilesRecordKinds['grid-presets'])
  let clock = 1_000
  let counter = 0
  const gridPresets = createGridPresets({
    kind: () => (opts.bound === false ? null : kind),
    logger,
    now: () => (clock += 1),
    randomId: () => Buffer.alloc(16, (counter += 1)),
  })
  const provider = createDeviceTilesProvider({
    health: NO_HEALTH_PORTS,
    gridPresets,
    widgetLibrary: createWidgetLibrary({ kind: () => null, logger }),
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
    subject: async () => subject,
    logger,
  })
  return {
    provider,
    gridPresets,
    kind,
    sees: (who: typeof ADMIN) => {
      subject = who
    },
  }
}

const cell = (slot: number, deviceId: number, span: 1 | 2 = 1, label?: string): GridCell => ({
  slot,
  span,
  deviceId,
  ...(label !== undefined ? { label } : {}),
})
const body = (cells: GridCell[], over: Partial<GridPresetInput> = {}): GridPresetInput => ({
  name: 'Living room',
  family: 'large',
  density: 'compact',
  cells,
  ...over,
})

describe('grid presets', () => {
  // Disarm: drop `title` from the schema or from the stored body and this fails.
  it('a title is kept trimmed, stays when a save does not name it, and goes with an empty one', async () => {
    const { provider } = await setup()
    const save = async (preset: GridPresetInput): Promise<GridPreset> => {
      const r = await provider.saveGridPreset({
        preset: GridPresetInputSchema.parse(preset),
        caller: ALICE,
      })
      if (r.status !== 'ok') throw new Error(r.reason)
      return GridPresetSchema.parse(r.preset)
    }
    expect('title' in (await save(body([cell(0, 11)])))).toBe(false)
    const first = await save(body([cell(0, 11)], { title: '  Ground floor ' }))
    expect(first.title).toBe('Ground floor')
    // An app that does not know titles replaces the whole record without one.
    const second = await save(body([cell(0, 12)], { id: first.id, version: 1 }))
    expect(second.title).toBe('Ground floor')
    const listed = await provider.listGridPresets({ caller: ALICE })
    expect(listed.presets.find((p) => p.id === first.id)?.title).toBe('Ground floor')
    const third = await save(body([cell(0, 12)], { id: first.id, version: 2, title: ' ' }))
    expect('title' in third).toBe(false)
    const long = body([], { title: 'x'.repeat(GRID_PRESET_NAME_MAX + 1) })
    expect(GridPresetInputSchema.safeParse(long).success).toBe(false)
  })

  it('create mints grp_ + 22 base64url, version 1, and keeps cells and labels whole', async () => {
    const { provider } = await setup()
    const r = await provider.saveGridPreset({
      preset: body([cell(0, 11, 2, 'Lamp'), cell(2, 12)]),
      caller: ALICE,
    })
    if (r.status !== 'ok') throw new Error(r.reason)
    expect(r.preset.id).toMatch(/^grp_[A-Za-z0-9_-]{22}$/)
    expect(r.preset.version).toBe(1)
    expect(r.preset.cells).toEqual([cell(0, 11, 2, 'Lamp'), cell(2, 12)])
    expect(await provider.getGridPreset({ id: r.preset.id, caller: ALICE })).toEqual({
      preset: r.preset,
    })
    expect(await provider.listGridPresets({ caller: ALICE })).toEqual({ presets: [r.preset] })
  })

  it('a replace carries the stored version, which rises; a stale one is refused', async () => {
    const { provider } = await setup()
    const made = await provider.saveGridPreset({ preset: body([cell(0, 11)]), caller: ALICE })
    if (made.status !== 'ok') throw new Error('create')
    const second = await provider.saveGridPreset({
      preset: { ...body([cell(1, 11)]), id: made.preset.id, version: 1 },
      caller: ALICE,
    })
    if (second.status !== 'ok') throw new Error('replace')
    expect(second.preset.version).toBe(2)
    expect(second.preset.cells).toEqual([cell(1, 11)])
    expect(
      await provider.saveGridPreset({
        preset: { ...body([cell(2, 11)]), id: made.preset.id, version: 1 },
        caller: ALICE,
      }),
    ).toEqual({ status: 'refused', reason: 'stale' })
    const kept = await provider.getGridPreset({ id: made.preset.id, caller: ALICE })
    expect(kept.preset?.cells).toEqual([cell(1, 11)])
  })

  it("another user's preset is invisible to list and get, refused on save, and not deleted", async () => {
    const { provider } = await setup()
    const made = await provider.saveGridPreset({ preset: body([cell(0, 11)]), caller: ALICE })
    if (made.status !== 'ok') throw new Error('create')
    expect(await provider.listGridPresets({ caller: BOB })).toEqual({ presets: [] })
    expect(await provider.getGridPreset({ id: made.preset.id, caller: BOB })).toEqual({
      preset: null,
    })
    expect(
      await provider.saveGridPreset({
        preset: { ...body([cell(0, 99)]), id: made.preset.id, version: 1 },
        caller: BOB,
      }),
    ).toEqual({ status: 'refused', reason: 'not-found' })
    expect(await provider.deleteGridPreset({ id: made.preset.id, caller: BOB })).toEqual({
      deleted: false,
    })
    expect((await provider.getGridPreset({ id: made.preset.id, caller: ALICE })).preset).not.toBe(
      null,
    )
  })

  it('a deleted preset reads null, and a second delete says false', async () => {
    const { provider } = await setup()
    const made = await provider.saveGridPreset({ preset: body([cell(0, 11)]), caller: ALICE })
    if (made.status !== 'ok') throw new Error('create')
    expect(await provider.deleteGridPreset({ id: made.preset.id, caller: ALICE })).toEqual({
      deleted: true,
    })
    expect(await provider.getGridPreset({ id: made.preset.id, caller: ALICE })).toEqual({
      preset: null,
    })
    expect(await provider.deleteGridPreset({ id: made.preset.id, caller: ALICE })).toEqual({
      deleted: false,
    })
  })

  it('a read that fails is an error, never null', async () => {
    const { provider } = await setup({ bound: false })
    await expect(
      provider.getGridPreset({ id: 'grp_AAAAAAAAAAAAAAAAAAAAAA', caller: ALICE }),
    ).rejects.toThrow()
    await expect(provider.listGridPresets({ caller: ALICE })).rejects.toThrow()
  })

  it('a save throws when the kind is unbound, it is never a refusal', async () => {
    const { provider } = await setup({ bound: false })
    await expect(provider.saveGridPreset({ preset: body([]), caller: ALICE })).rejects.toThrow()
  })

  describe('a device the caller cannot view', () => {
    it('is refused when a create names it, with the slot', async () => {
      const { provider, kind, sees } = await setup()
      sees(BLIND)
      const r = await provider.saveGridPreset({
        preset: body([cell(0, 11), cell(3, 12)]),
        caller: ALICE,
      })
      expect(r).toEqual({ status: 'refused', reason: 'device-not-visible', slot: 0 })
      expect(await kind.count({})).toBe(0)
    })

    it('is refused when a replace ADDS it, and not when it was already stored', async () => {
      const { provider, sees } = await setup()
      const created = await provider.saveGridPreset({ preset: body([cell(0, 11)]), caller: ALICE })
      if (created.status !== 'ok') throw new Error('create refused')
      sees(BLIND)
      const added = await provider.saveGridPreset({
        preset: body([cell(0, 11), cell(2, 12)], { id: created.preset.id, version: 1 }),
        caller: ALICE,
      })
      expect(added).toEqual({ status: 'refused', reason: 'device-not-visible', slot: 2 })
      // Device 11 became invisible after it was stored: keeping it (moved, relabelled) is fine.
      const kept = await provider.saveGridPreset({
        preset: body([cell(1, 11, 1, 'Lamp')], { id: created.preset.id, version: 1 }),
        caller: ALICE,
      })
      expect(kept).toMatchObject({
        status: 'ok',
        preset: { version: 2, cells: [{ deviceId: 11, slot: 1 }] },
      })
    })

    it('does not mask a stale version: the version is judged first', async () => {
      const { provider, sees } = await setup()
      const created = await provider.saveGridPreset({ preset: body([cell(0, 11)]), caller: ALICE })
      if (created.status !== 'ok') throw new Error('create refused')
      sees(BLIND)
      const r = await provider.saveGridPreset({
        preset: body([cell(0, 11), cell(2, 12)], { id: created.preset.id, version: 9 }),
        caller: ALICE,
      })
      expect(r).toEqual({ status: 'refused', reason: 'stale' })
    })
  })

  describe('the grid rules, each with its reason', () => {
    const save = async (preset: GridPresetInput) => {
      const { provider, kind } = await setup()
      const r = await provider.saveGridPreset({ preset, caller: ALICE })
      return { r, stored: await kind.count({}) }
    }
    it('a slot past the grid overflows', async () => {
      const { cols, rows } = GRID_PRESET_SLOTS.compact.large
      const { r, stored } = await save(body([cell(cols * rows, 11)]))
      expect(r).toEqual({ status: 'refused', reason: 'slot-out-of-range' })
      expect(stored).toBe(0)
      // The last slot fits; a span 2 on the last slot does not.
      expect((await save(body([cell(cols * rows - 1, 11)]))).r.status).toBe('ok')
      expect((await save(body([cell(cols * rows - 1, 11, 2)]))).r).toEqual({
        status: 'refused',
        reason: 'slot-out-of-range',
      })
      expect(
        (await save(body([cell(2, 11)], { density: 'extended', family: 'medium' }))).r,
      ).toEqual({ status: 'refused', reason: 'slot-out-of-range' })
    })
    it('a span 2 starts on an even column', async () => {
      expect((await save(body([cell(1, 11, 2)]))).r).toEqual({
        status: 'refused',
        reason: 'span-misaligned',
      })
      expect((await save(body([cell(5, 11, 2)]))).r).toEqual({
        status: 'refused',
        reason: 'span-misaligned',
      })
      expect((await save(body([cell(4, 11, 2)]))).r.status).toBe('ok')
    })
    it('two cells never overlap', async () => {
      expect((await save(body([cell(0, 11, 2), cell(1, 12)]))).r).toEqual({
        status: 'refused',
        reason: 'overlap',
      })
      expect((await save(body([cell(3, 11), cell(3, 12)]))).r).toEqual({
        status: 'refused',
        reason: 'overlap',
      })
    })
    it('a device sits at most once', async () => {
      expect((await save(body([cell(0, 11), cell(1, 11)]))).r).toEqual({
        status: 'refused',
        reason: 'duplicate-device',
      })
    })
  })

  it('refuses the 33rd preset of a user; another user is not counted', async () => {
    const { provider } = await setup()
    for (let i = 0; i < GRID_PRESETS_MAX; i += 1) {
      const r = await provider.saveGridPreset({
        preset: body([], { name: `P${i}` }),
        caller: ALICE,
      })
      expect(r.status).toBe('ok')
    }
    expect(await provider.saveGridPreset({ preset: body([]), caller: ALICE })).toEqual({
      status: 'refused',
      reason: 'limit',
    })
    expect((await provider.saveGridPreset({ preset: body([]), caller: BOB })).status).toBe('ok')
  })

  describe('the tombstone reconcile over device-manager', () => {
    const tombstone = { deviceId: 12, deletedAt: 5, providerAddonId: 'x' }
    const seeded = async () => {
      const world = await setup()
      const made = await world.provider.saveGridPreset({
        preset: body([cell(0, 11), cell(1, 12)]),
        caller: ALICE,
      })
      if (made.status !== 'ok') throw new Error('create')
      return { ...world, id: made.preset.id }
    }

    it('drops a deleted device from the cells when device-manager is up', async () => {
      const { provider, gridPresets, id } = await seeded()
      const hook = gridPresetRemovalHook(gridPresets)
      const out = await reconcileRemovedDevices({
        api: tombstoneSourceOf(() => ({ listDeletedSince: async () => [tombstone] })),
        logger,
        remove: (input) => hook.onDeviceRemoved(input),
      })
      expect(out).toEqual({ read: true, applied: 1, failed: 0 })
      expect((await provider.getGridPreset({ id, caller: ALICE })).preset).toMatchObject({
        cells: [cell(0, 11)],
        version: 2,
      })
    })

    it('reads nothing and deletes nothing when device-manager is not up yet', async () => {
      const { provider, gridPresets, id } = await seeded()
      const hook = gridPresetRemovalHook(gridPresets)
      const out = await reconcileRemovedDevices({
        api: tombstoneSourceOf(() => null),
        logger,
        remove: (input) => hook.onDeviceRemoved(input),
      })
      expect(out).toEqual({ read: false, applied: 0, failed: 0 })
      expect((await provider.getGridPreset({ id, caller: ALICE })).preset?.version).toBe(1)
    })
  })

  it('a removed device is dropped from every cell of every user, with a version bump', async () => {
    const { provider, gridPresets } = await setup()
    const a = await provider.saveGridPreset({
      preset: body([cell(0, 11, 2, 'Lamp'), cell(2, 12)]),
      caller: ALICE,
    })
    const b = await provider.saveGridPreset({ preset: body([cell(0, 12)]), caller: BOB })
    const untouched = await provider.saveGridPreset({ preset: body([cell(0, 13)]), caller: ALICE })
    if (a.status !== 'ok' || b.status !== 'ok' || untouched.status !== 'ok')
      throw new Error('create')
    const hook = gridPresetRemovalHook(gridPresets)
    expect(await hook.listDeviceData()).toEqual([
      { store: 'gridPresetCells', deviceId: 11, count: 1 },
      { store: 'gridPresetCells', deviceId: 12, count: 2 },
      { store: 'gridPresetCells', deviceId: 13, count: 1 },
    ])
    const out = await hook.onDeviceRemoved({ deviceId: 12, deletedAt: 5, providerAddonId: 'x' })
    expect(out.counts).toEqual({ gridPresets: 2, gridPresetCells: 2 })
    const afterA = (await provider.getGridPreset({ id: a.preset.id, caller: ALICE })).preset
    expect(afterA?.cells).toEqual([cell(0, 11, 2, 'Lamp')])
    expect(afterA?.version).toBe(2)
    expect((await provider.getGridPreset({ id: b.preset.id, caller: BOB })).preset).toMatchObject({
      cells: [],
      version: 2,
    })
    expect(
      (await provider.getGridPreset({ id: untouched.preset.id, caller: ALICE })).preset?.version,
    ).toBe(1)
    // Idempotent: a second pass finds nothing and bumps nothing.
    expect(
      (await hook.onDeviceRemoved({ deviceId: 12, deletedAt: 5, providerAddonId: 'x' })).counts,
    ).toEqual({ gridPresets: 0, gridPresetCells: 0 })
    expect((await provider.getGridPreset({ id: a.preset.id, caller: ALICE })).preset?.version).toBe(
      2,
    )
  })

  it('a device the user can no longer see stays in its cell', async () => {
    const { provider } = await setup()
    const made = await provider.saveGridPreset({ preset: body([cell(0, 777)]), caller: ALICE })
    if (made.status !== 'ok') throw new Error('create')
    // No removal happened: nothing touches the cell (visibility is answered by getDeviceDesigns).
    expect(
      (await provider.getGridPreset({ id: made.preset.id, caller: ALICE })).preset?.cells,
    ).toEqual([cell(0, 777)])
  })
})
