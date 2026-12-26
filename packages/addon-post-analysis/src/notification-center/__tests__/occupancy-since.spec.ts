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
    const freed = look(await reload(), 0, T0 + 52 * MIN)
    expect(freed?.previousSinceMs).toBe(T0 + 5 * MIN - 1_000)
  })
})
