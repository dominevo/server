/**
 * An occupancy change knows how long the state it ends had lasted (planning#1627), across a restart
 * too, and never from a start nobody saw: a level read for the first time says nothing about when
 * it began.
 */
import type { CameraOccupancySnapshot } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { persistOccupancyEdge } from '../occupancy-watch.js'
import { OccupancyStore } from '../occupancy-store.js'
import { type OccupancyEdge, OccupancyWatcher } from '../occupancy-watcher.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import { occupancySubjectFromEdge } from '../rule-engine.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const T0 = 1_800_000_000_000
const MIN = 60_000

const seen = (count: number, ts: number): CameraOccupancySnapshot => ({
  ts,
  frameWidth: 1920,
  frameHeight: 1080,
  zones: [],
  frame: { totalObjects: count, byClass: { car: count } },
  unzoned: { totalObjects: 0, byClass: {} },
})

function watching(): OccupancyWatcher {
  const watcher = new OccupancyWatcher()
  watcher.setWatchedKeys([{ threshold: 1, sustainSeconds: 0 }])
  return watcher
}

const look = (watcher: OccupancyWatcher, count: number, atMs: number): OccupancyEdge | undefined =>
  watcher.observe(7, seen(count, atMs - 1_000), atMs)[0]

describe('the last changes', () => {
  /** Taken at every odd minute, freed at every even one. */
  const flips = (
    watcher: OccupancyWatcher,
    from: number,
    to: number,
  ): OccupancyEdge | undefined => {
    let last: OccupancyEdge | undefined
    for (let n = from; n <= to; n += 1) last = look(watcher, n % 2, T0 + n * MIN)
    return last
  }

  it('are the changes seen, newest first and the present one with them; a first look is none', () => {
    const watcher = watching()
    look(watcher, 0, T0)
    expect(flips(watcher, 1, 1)?.recentChanges).toEqual([
      { atMs: T0 + MIN - 1_000, occupied: true, count: 1 },
    ])
    expect(flips(watcher, 2, 3)?.recentChanges).toEqual([
      { atMs: T0 + 3 * MIN - 1_000, occupied: true, count: 1 },
      { atMs: T0 + 2 * MIN - 1_000, occupied: false, count: 0 },
      { atMs: T0 + MIN - 1_000, occupied: true, count: 1 },
    ])
  })

  it('are ten at most', () => {
    const watcher = watching()
    look(watcher, 0, T0)
    const kept = flips(watcher, 1, 25)?.recentChanges ?? []
    expect(kept).toHaveLength(10)
    expect(kept[0]?.atMs).toBe(T0 + 25 * MIN - 1_000)
    expect(kept[9]?.atMs).toBe(T0 + 16 * MIN - 1_000)
  })

  it('are kept on the row of the zone, across a restart', async () => {
    const { records } = makeNcRecords()
    const store = new OccupancyStore({ records, logger: makeSilentLogger() })
    const before = watching()
    look(before, 0, T0)
    const edge = flips(before, 1, 2)
    await persistOccupancyEdge(
      { persistOccupancyRow: (row) => store.persist(row) },
      edge!,
      T0 + 2 * MIN,
    )
    const after = watching()
    after.hydrate(await new OccupancyStore({ records, logger: makeSilentLogger() }).load())
    const next = flips(after, 3, 3)
    expect(next?.recentChanges?.map(({ atMs }) => atMs)).toEqual(
      [3, 2, 1].map((n) => T0 + n * MIN - 1_000),
    )
    expect(occupancySubjectFromEdge(next!).recentChanges).toEqual(next?.recentChanges)
  })

  it('a row whose changes cannot be read is still a level', async () => {
    const { records } = makeNcRecords()
    const store = new OccupancyStore({ records, logger: makeSilentLogger() })
    const row = {
      key: '7|@frame|@all|t1',
      deviceId: 7,
      threshold: 1,
      confirmedCount: 1,
      occupied: true,
      lastChangeAt: T0,
      updatedAt: T0,
    }
    await store.persist(row)
    await records
      .kind(ncDurableRecordKinds.occupancy)
      .put({ id: row.key, deviceId: 7, data: { ...row, recentChanges: [{ atMs: 'soon' }] } })
    const [read] = await new OccupancyStore({ records, logger: makeSilentLogger() }).load()
    expect(read).toMatchObject({ occupied: true })
    expect(read).not.toHaveProperty('recentChanges')
  })
})

describe('since when the state that ended had lasted', () => {
  it('is not known for a level that was there when the watch began', () => {
    const watcher = watching()
    look(watcher, 0, T0)
    expect(look(watcher, 1, T0 + 5 * MIN)).not.toHaveProperty('previousSinceMs')
  })

  it('is the moment the change before HAPPENED, not when it was concluded', () => {
    const watcher = watching()
    look(watcher, 0, T0)
    look(watcher, 1, T0 + 5 * MIN)
    const freed = look(watcher, 0, T0 + 52 * MIN)
    expect(freed?.previousSinceMs).toBe(T0 + 5 * MIN - 1_000)
    expect(occupancySubjectFromEdge(freed!).previousSinceMs).toBe(T0 + 5 * MIN - 1_000)
  })

  it('survives a restart, and a level kept without it stays unknown', async () => {
    const { records } = makeNcRecords()
    const store = new OccupancyStore({ records, logger: makeSilentLogger() })
    const before = watching()
    look(before, 0, T0)
    const [seeded] = before.takeSeededRows()
    await store.persist(seeded!)
    const reload = async (): Promise<OccupancyWatcher> => {
      const after = watching()
      after.hydrate(await new OccupancyStore({ records, logger: makeSilentLogger() }).load())
      return after
    }
    expect(look(await reload(), 1, T0 + MIN)).not.toHaveProperty('previousSinceMs')

    const taken = look(before, 1, T0 + 5 * MIN)
    await persistOccupancyEdge(
      { persistOccupancyRow: (row) => store.persist(row) },
      taken!,
      T0 + 5 * MIN,
    )
    const after = await reload()
    look(after, 1, T0 + 10 * MIN)
    const freed = look(after, 0, T0 + 52 * MIN)
    expect(freed?.previousSinceMs).toBe(T0 + 5 * MIN - 1_000)
  })

  it('is not known for a change that may have come while the hub was off, nor for the one after it', async () => {
    const { records } = makeNcRecords()
    const store = new OccupancyStore({ records, logger: makeSilentLogger() })
    const persist = (edge: OccupancyEdge, atMs: number): Promise<void> =>
      persistOccupancyEdge({ persistOccupancyRow: (row) => store.persist(row) }, edge, atMs)
    const reload = async (): Promise<OccupancyWatcher> => {
      const after = watching()
      after.hydrate(await new OccupancyStore({ records, logger: makeSilentLogger() }).load())
      return after
    }
    const before = watching()
    look(before, 0, T0)
    await persist(look(before, 1, T0 + 5 * MIN)!, T0 + 5 * MIN)

    const after = await reload()
    const freed = look(after, 0, T0 + 52 * MIN)
    expect(freed).toMatchObject({ occupied: false })
    expect(freed).not.toHaveProperty('previousSinceMs')
    await persist(freed!, T0 + 52 * MIN)

    expect(look(after, 1, T0 + 60 * MIN)).not.toHaveProperty('previousSinceMs')
    const later = await reload()
    look(later, 0, T0 + 55 * MIN)
    expect(look(later, 1, T0 + 60 * MIN)).not.toHaveProperty('previousSinceMs')
  })
})

describe('how many there were before', () => {
  it('is what was there last, not what was there at the change before', () => {
    const watcher = watching()
    let last: OccupancyEdge | undefined
    for (const [n, count] of [0, 1, 2, 3, 0].entries()) last = look(watcher, count, T0 + n * MIN)
    expect(last).toMatchObject({ occupied: false, count: 0, previousCount: 3 })
    expect(occupancySubjectFromEdge(last!).previousCount).toBe(3)
  })

  it('is not what a change still being confirmed counted', () => {
    const watcher = new OccupancyWatcher()
    watcher.setWatchedKeys([{ threshold: 3, sustainSeconds: 60 }])
    look(watcher, 1, T0)
    look(watcher, 2, T0 + MIN)
    look(watcher, 4, T0 + 2 * MIN)
    expect(look(watcher, 5, T0 + 4 * MIN)).toMatchObject({ count: 5, previousCount: 2 })
  })

  it('is absent after a restart, until a look agrees with the level kept', () => {
    const restarted = (): OccupancyWatcher => {
      const before = watching()
      look(before, 2, T0)
      const after = watching()
      after.hydrate(before.snapshotState())
      return after
    }
    const unseen = look(restarted(), 0, T0 + MIN)
    expect(unseen).toMatchObject({ occupied: false, count: 0 })
    expect(unseen).not.toHaveProperty('previousCount')
    expect(unseen?.witness).not.toHaveProperty('changed')
    expect(occupancySubjectFromEdge(unseen!)).not.toHaveProperty('previousCount')

    const watcher = restarted()
    look(watcher, 3, T0 + MIN)
    expect(look(watcher, 0, T0 + 2 * MIN)?.previousCount).toBe(3)
  })
})
