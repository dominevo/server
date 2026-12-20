/**
 * The historical list of the Tracks tab with its "Show unconfirmed" filter (planning#1377).
 *
 * Disarm: ask `notifiedOnly: false` with the filter off, and the first case fails; merge by
 * appending instead of sorting, and the second fails.
 */
import type { DiscardedTrack, Track } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { discardedQuery, mergeHistoricalRows } from '../track-rows'

function track(trackId: string, lastSeen: number): Track {
  return {
    trackId,
    deviceId: 101,
    className: 'person',
    firstSeen: lastSeen - 1_000,
    lastSeen,
    positions: [],
    snapshots: [],
    zonesVisited: [],
    totalDistance: 0,
    state: 'left',
    active: false,
  }
}

function discarded(trackId: string, lastSeen: number): DiscardedTrack {
  return {
    ...track(trackId, lastSeen),
    discard: {
      reason: 'scored-below-threshold',
      decidedAt: lastSeen,
      notified: false,
      collapsedCount: 1,
      cell: '0:0',
    },
  }
}

describe('discardedQuery', () => {
  it('with the filter off still asks for the discards that notified, never none', () => {
    expect(discardedQuery(false)).toMatchObject({ notifiedOnly: true })
  })

  it('with the filter on asks for every kept discard', () => {
    expect(discardedQuery(true)).toMatchObject({ notifiedOnly: false })
  })
})

describe('mergeHistoricalRows', () => {
  it('interleaves tracks and discards newest first and marks each row kind', () => {
    const rows = mergeHistoricalRows(
      [track('t1', 300), track('t2', 100)],
      [discarded('d1', 200), discarded('d2', 400)],
    )
    expect(rows.map((r) => `${r.kind}:${r.track.trackId}`)).toEqual([
      'discarded:d2',
      'track:t1',
      'discarded:d1',
      'track:t2',
    ])
  })

  it('keeps the real track when an id is in both, and cuts to the limit', () => {
    const rows = mergeHistoricalRows(
      [track('same', 100)],
      [discarded('same', 100), discarded('d', 90)],
      2,
    )
    expect(rows.map((r) => `${r.kind}:${r.track.trackId}`)).toEqual(['track:same', 'discarded:d'])
  })
})
