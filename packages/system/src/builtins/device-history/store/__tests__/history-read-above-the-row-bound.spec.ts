/**
 * A read that asks for more rows than the door answers in one query is read
 * whole, in pages, on the real engine. The door cuts a larger ask to its
 * ceiling without an error, so one query would hand back the newest rows only
 * — and a reader that asked for `maxPoints + 1` to learn whether it was cut
 * would be told it was not.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type RealDoor, openRealDoor } from '../../__tests__/support/real-door.js'
import { SETTINGS_QUERY_HARD_ROW_CAP } from '../../../sqlite-storage/query-bounds.js'
import { HistoryStore } from '../history-store.js'

const ROWS = SETTINGS_QUERY_HARD_ROW_CAP + 1_234

let rd: RealDoor
let store: HistoryStore
let seriesId: number
beforeEach(async () => {
  rd = await openRealDoor()
  store = new HistoryStore(rd.door)
  await store.declare()
  const series = await store.insertSeries({
    key: 'addon:load.rss',
    subject: 'n:hub',
    deviceId: null,
    scope: '',
    ts: 1_000,
  })
  seriesId = series.id
  await store.upsertRaw(
    Array.from({ length: ROWS }, (_, i) => ({ seriesId, ts: 1_000 + i * 10, value: i })),
  )
  const other = await store.insertSeries({
    key: 'addon:load.rss',
    subject: 'n:other',
    deviceId: null,
    scope: '',
    ts: 1_000,
  })
  await store.upsertRaw([{ seriesId: other.id, ts: 1_005, value: -1 }])
  await store.upsertRollups(
    '5m',
    Array.from({ length: ROWS }, (_, i) => ({
      seriesId,
      bucketStart: i * 300_000,
      samples: 1,
      sum: i,
      min: i,
      max: i,
      last: i,
      lastTs: i * 300_000,
      twSum: null,
      twMs: null,
      states: null,
    })),
  )
})
afterEach(async () => {
  await rd.close()
})

describe('a history read above the row bound of one query', () => {
  for (const direction of ['desc', 'asc'] as const) {
    it(`reads every raw point of the series, in order (${direction})`, async () => {
      const rows = await store.readRaw(seriesId, 0, Number.MAX_SAFE_INTEGER, 500_000, direction)

      expect(rows.length).toBe(ROWS)
      const ts = rows.map((row) => row.ts)
      expect(ts).toEqual(ts.toSorted((a, b) => (direction === 'desc' ? b - a : a - b)))
      expect(new Set(ts).size).toBe(ROWS)
    })
  }

  it('keeps to the window and to the limit it was given', async () => {
    const limit = SETTINGS_QUERY_HARD_ROW_CAP + 100
    const rows = await store.readRaw(
      seriesId,
      1_000 + 50 * 10,
      Number.MAX_SAFE_INTEGER,
      limit,
      'desc',
    )

    expect(rows.length).toBe(limit)
    expect(rows[0]?.ts).toBe(1_000 + (ROWS - 1) * 10)
    expect(rows.at(-1)?.ts).toBe(1_000 + (ROWS - limit) * 10)
  })

  it('reads every rollup row of the series', async () => {
    const rows = await store.readRollups(
      '5m',
      seriesId,
      0,
      Number.MAX_SAFE_INTEGER,
      500_000,
      'desc',
    )

    expect(rows.length).toBe(ROWS)
    expect(rows[0]?.bucketStart).toBe((ROWS - 1) * 300_000)
    expect(rows.at(-1)?.bucketStart).toBe(0)
  })
})
