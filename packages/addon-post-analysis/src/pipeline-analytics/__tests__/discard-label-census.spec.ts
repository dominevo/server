/**
 * The retrain census of discarded-track labels (planning#1377): per camera, how many discards the
 * operator called real (a false negative of the confirmation gate), how many were correct, and how
 * far below the bar the real ones fell. A camera nobody labelled has no margin, never a zero.
 *
 * Disarm: count a `correct-discard` as a miss, or average over the unlabelled, and the cases fail.
 */
import type { DiscardedTrack } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { DiscardedTrackStore } from '../store/discarded-track-store.js'
import { makeAnalyticsRecords } from './fake-records.js'

const NOW = 5_000_000

async function seed(
  store: DiscardedTrackStore,
  deviceId: number,
  trackId: string,
  discard: Partial<DiscardedTrack['discard']> = {},
): Promise<void> {
  await store.put({
    trackId,
    deviceId,
    className: 'person',
    firstSeen: NOW - 1_000,
    lastSeen: NOW,
    positions: [],
    snapshots: [],
    zonesVisited: [],
    totalDistance: 0,
    state: 'new',
    active: false,
    discard: {
      reason: 'scored-below-threshold',
      decidedAt: NOW,
      notified: false,
      collapsedCount: 1,
      cell: '0:0',
      bestScore: 0.3,
      appliedMinConfidence: 0.4,
      ...discard,
    },
  })
}

describe('DiscardedTrackStore.labelCensus', () => {
  it('counts each label per camera and averages how far below the bar the real ones fell', async () => {
    const world = await makeAnalyticsRecords()
    const store = DiscardedTrackStore.of(world.records)
    await seed(store, 101, 'a', { bestScore: 0.3 })
    await seed(store, 101, 'b', { bestScore: 0.2 })
    await seed(store, 101, 'c', { bestScore: 0.35 })
    await seed(store, 101, 'd')
    await seed(store, 102, 'e')
    await store.setLabel(101, 'a', 'was-real', NOW)
    await store.setLabel(101, 'b', 'was-real', NOW)
    await store.setLabel(101, 'c', 'correct-discard', NOW)

    const rows = [...(await store.labelCensus())].sort((x, y) => x.deviceId - y.deviceId)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ deviceId: 101, wasReal: 2, correctDiscard: 1, unlabelled: 1 })
    // (0.4 - 0.3) and (0.4 - 0.2): a correct discard is not a miss, an unlabelled one is not counted.
    expect(rows[0]?.wasRealMeanMargin).toBeCloseTo(0.15, 5)
    expect(rows[1]).toMatchObject({ deviceId: 102, wasReal: 0, correctDiscard: 0, unlabelled: 1 })
    expect(rows[1]?.wasRealMeanMargin).toBeNull()
  })

  it('has no margin for a real discard that was never measured', async () => {
    const world = await makeAnalyticsRecords()
    const store = DiscardedTrackStore.of(world.records)
    await seed(store, 101, 'a', { reason: 'no-detection', bestScore: undefined })
    await store.setLabel(101, 'a', 'was-real', NOW)
    const [row] = await store.labelCensus()
    expect(row).toMatchObject({ wasReal: 1 })
    expect(row?.wasRealMeanMargin).toBeNull()
  })
})
