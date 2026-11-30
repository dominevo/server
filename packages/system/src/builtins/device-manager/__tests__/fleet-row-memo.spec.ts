/**
 * A fleet listing is answered from the owner's copy of its own rows.
 *
 * Measured on the live hub (settings door census, 2026-11-30): 156–185 whole
 * `device-manager:devices` reads a minute, ~550 rows and ~0.7 MB each. Every
 * assertion here is on what the store ASKED the backend for — the rows a
 * listing returns are the same with or without the copy, which is exactly why
 * asserting only on them would prove nothing.
 */
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { DeviceRowBackend } from '../device-row-store.js'
import { DEVICE_ROWS_COLLECTION, DeviceRowStore, deviceRowBackendOf } from '../device-row-store.js'
import type { PersistedDeviceMeta } from '../device-meta-types.js'
import {
  createFleetRowMemo,
  FLEET_ROWS_REVALIDATE_MS,
  type FleetRowRecord,
} from '../fleet-row-memo.js'
import { makeSettingsStoreApi } from './settings-store-api.js'

interface QueryCall {
  readonly whereIn?: Record<string, unknown>
  readonly rows: number
}

interface Harness {
  readonly store: DeviceRowStore
  readonly backend: DeviceRowBackend
  readonly queries: QueryCall[]
  /** Advance the memo's clock. */
  readonly advance: (ms: number) => void
  /** Make the next `query` reject. */
  readonly failNextQuery: () => void
}

function makeLogger(): IScopedLogger {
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

function metaOf(id: number, name = `dev-${id}`): PersistedDeviceMeta {
  return {
    id,
    addonId: id % 2 === 0 ? 'addon-even' : 'addon-odd',
    stableId: `s-${id}`,
    type: 'camera',
    name,
    location: null,
    disabled: false,
    parentDeviceId: null,
  }
}

async function makeHarness(ids: readonly number[] = [1, 2, 3, 4, 5]): Promise<Harness> {
  const api = await makeSettingsStoreApi()
  const inner = deviceRowBackendOf(api.api)
  const queries: QueryCall[] = []
  let failNext = false
  const backend: DeviceRowBackend = {
    ...inner,
    query: async (input) => {
      if (failNext) {
        failNext = false
        throw new Error('store did not answer')
      }
      const rows = await inner.query(input)
      queries.push({
        ...(input.filter?.whereIn !== undefined ? { whereIn: input.filter.whereIn } : {}),
        rows: rows.length,
      })
      return rows
    },
  }
  let nowMs = 1_000_000
  const store = new DeviceRowStore(
    backend,
    makeLogger(),
    undefined,
    undefined,
    createFleetRowMemo(() => nowMs),
  )
  for (const id of ids) {
    await store.upsert(metaOf(id), {
      registered: true,
      metadata: { serial: `sn-${id}` },
    })
  }
  queries.length = 0
  return {
    store,
    backend,
    queries,
    advance: (ms) => {
      nowMs += ms
    },
    failNextQuery: () => {
      failNext = true
    },
  }
}

describe('fleet listing — the owner answers from its own copy', () => {
  it('fifty whole-fleet listings cost ONE store read', async () => {
    const h = await makeHarness()

    for (let i = 0; i < 50; i += 1) {
      const rows = i % 2 === 0 ? await h.store.listAll() : await h.store.listFleet({ slim: true })
      expect(rows.map((r) => r.meta.id)).toEqual([1, 2, 3, 4, 5])
    }

    expect(h.queries).toHaveLength(1)
    expect(h.queries[0]?.whereIn).toBeUndefined()
  })

  it('a slim listing drops the hardware metadata, a full one keeps it — from the same copy', async () => {
    const h = await makeHarness()

    const full = await h.store.listFleet({})
    const slim = await h.store.listFleet({ slim: true })

    expect(full[0]?.metadata).toEqual({ serial: 'sn-1' })
    expect(slim[0]?.metadata).toBeNull()
    expect(slim.map((r) => r.meta.name)).toEqual(full.map((r) => r.meta.name))
    expect(h.queries).toHaveLength(1)
  })

  it('a named id set is served from a held fleet without a statement', async () => {
    const h = await makeHarness()
    await h.store.listAll()
    h.queries.length = 0

    const rows = await h.store.listFleet({ deviceIds: [4, 2, 4242] })
    const many = await h.store.getMany([5])

    expect(rows.map((r) => r.meta.id)).toEqual([2, 4])
    expect(many.get(5)?.meta.id).toBe(5)
    expect(h.queries).toHaveLength(0)
  })

  it('a write re-reads ONLY the row it touched, and the next listing shows it', async () => {
    const h = await makeHarness()
    await h.store.listAll()
    h.queries.length = 0

    await h.store.patch(3, { name: 'renamed' })
    const afterPatch = await h.store.listAll()

    expect(afterPatch.find((r) => r.meta.id === 3)?.meta.name).toBe('renamed')
    expect(h.queries).toEqual([{ whereIn: { deviceId: [3] }, rows: 1 }])

    await h.store.listAll()
    expect(h.queries).toHaveLength(1)
  })

  it('a new device and a removed one both reach the next listing, by id', async () => {
    const h = await makeHarness()
    await h.store.listAll()
    h.queries.length = 0

    await h.store.upsert(metaOf(9), { registered: true })
    await h.store.remove(2)
    const rows = await h.store.listAll()

    expect(rows.map((r) => r.meta.id)).toEqual([1, 3, 4, 5, 9])
    expect(h.queries).toEqual([{ whereIn: { deviceId: [9, 2] }, rows: 1 }])
  })

  it('a registration upsert is read back from the store, not replayed over the copy', async () => {
    const h = await makeHarness()
    await h.store.patch(1, { alias: 'front-door' })
    await h.store.listAll()

    await h.store.upsertRegistration({
      deviceId: 1,
      addonId: 'addon-odd',
      stableId: 's-1',
      type: 'camera',
      name: 'registered-again',
      userNamed: false,
      locationId: null,
      disabled: false,
      parentDeviceId: null,
      registered: true,
      features: [],
      exportFingerprint: 'fp-1',
    })
    const listed = (await h.store.listAll()).find((r) => r.meta.id === 1)
    const stored = await h.store.get(1)

    expect(listed).toEqual(stored)
    expect(listed?.meta.name).toBe('registered-again')
  })

  it('a failed re-read rejects and is not remembered: the next listing asks again', async () => {
    const h = await makeHarness()
    await h.store.listAll()
    await h.store.patch(3, { name: 'renamed' })
    h.queries.length = 0

    h.failNextQuery()
    await expect(h.store.listAll()).rejects.toThrow('store did not answer')
    const rows = await h.store.listAll()

    expect(rows.find((r) => r.meta.id === 3)?.meta.name).toBe('renamed')
    expect(h.queries).toEqual([{ whereIn: { deviceId: [3] }, rows: 1 }])
  })

  it('a row written behind the store is picked up when the window closes', async () => {
    const h = await makeHarness()
    await h.store.listAll()
    await h.backend.updateWhere({
      collection: DEVICE_ROWS_COLLECTION,
      filter: { where: { id: '4' } },
      data: { name: 'edited-in-the-engine' },
    })

    h.advance(FLEET_ROWS_REVALIDATE_MS - 1)
    expect((await h.store.listAll()).find((r) => r.meta.id === 4)?.meta.name).toBe('dev-4')

    h.advance(1)
    expect((await h.store.listAll()).find((r) => r.meta.id === 4)?.meta.name).toBe(
      'edited-in-the-engine',
    )
  })

  it("an answer is the caller's own: mutating it never reaches the copy", async () => {
    const h = await makeHarness()
    await h.store.patch(1, { display: { label: 'porch' } })
    const first = (await h.store.listAll()).find((r) => r.meta.id === 1)
    const firstSlim = (await h.store.listFleet({ slim: true })).find((r) => r.meta.id === 1)
    h.queries.length = 0
    expect(first?.metadata).toEqual({ serial: 'sn-1' })
    expect(first?.meta.display).toEqual({ label: 'porch' })

    Reflect.set(first?.metadata ?? {}, 'serial', 'tampered')
    Reflect.set(first?.meta.display ?? {}, 'label', 'tampered')
    Reflect.set(firstSlim?.meta.display ?? {}, 'label', 'tampered')

    const again = (await h.store.listAll()).find((r) => r.meta.id === 1)
    const againSlim = (await h.store.listFleet({ slim: true })).find((r) => r.meta.id === 1)
    expect(again?.metadata).toEqual({ serial: 'sn-1' })
    expect(again?.meta.display).toEqual({ label: 'porch' })
    expect(againSlim?.meta.display).toEqual({ label: 'porch' })
    // Answered from the copy, not re-read: it is the copy that was left alone.
    expect(h.queries).toHaveLength(0)
  })

  it('invalidateFleet drops the copy at once', async () => {
    const h = await makeHarness()
    await h.store.listAll()
    await h.backend.updateWhere({
      collection: DEVICE_ROWS_COLLECTION,
      filter: { where: { id: '4' } },
      data: { name: 'edited-in-the-engine' },
    })

    h.store.invalidateFleet()

    expect((await h.store.listAll()).find((r) => r.meta.id === 4)?.meta.name).toBe(
      'edited-in-the-engine',
    )
  })
})

describe('fleet row memo — a read that started before a write does not hide it', () => {
  it('a full read in flight is not joined after a touch, and its stale row is re-read', async () => {
    const memo = createFleetRowMemo(() => 0)
    const record = (name: string): FleetRowRecord => ({
      id: '1',
      data: { deviceId: 1, name },
    })
    let releaseFirst: () => void = () => {}
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let allCalls = 0
    const reader = {
      all: async (): Promise<readonly FleetRowRecord[]> => {
        allCalls += 1
        if (allCalls === 1) {
          await firstGate
          return [record('old')]
        }
        return [record('new')]
      },
      byIds: async (): Promise<readonly FleetRowRecord[]> => [record('new')],
    }

    const early = memo.read(reader)
    memo.touched(1)
    const late = memo.read(reader)
    releaseFirst()

    expect((await late)[0]?.data['name']).toBe('new')
    expect((await early)[0]?.data['name']).toBe('old')
    // Whichever full read was kept, the touch outlived the one that started
    // before it: a reader that comes now never sees the old row.
    expect((await memo.read(reader))[0]?.data['name']).toBe('new')
  })

  it('a slower re-read of a row never undoes a later one', async () => {
    const memo = createFleetRowMemo(() => 0)
    const record = (name: string): FleetRowRecord => ({
      id: '1',
      data: { deviceId: 1, name },
    })
    let releaseSlow: () => void = () => {}
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve
    })
    let byIdsCalls = 0
    const reader = {
      all: async (): Promise<readonly FleetRowRecord[]> => [record('first')],
      byIds: async (): Promise<readonly FleetRowRecord[]> => {
        byIdsCalls += 1
        if (byIdsCalls === 1) {
          await slowGate
          return [record('second')]
        }
        return [record('third')]
      },
    }
    await memo.read(reader)

    memo.touched(1)
    const slow = memo.read(reader)
    memo.touched(1)
    const fast = memo.read(reader)

    expect((await fast)[0]?.data['name']).toBe('third')
    releaseSlow()
    await slow
    expect((await memo.read(reader))[0]?.data['name']).toBe('third')
    expect(byIdsCalls).toBe(2)
  })
})
