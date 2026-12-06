/**
 * Per-series history knobs (`rawRetentionDays`, `rollup: 'none'`): a position
 * is kept raw for a long window and is never averaged into a rollup row.
 */
import { DeviceType, HISTORY_CATALOG, HISTORY_ITEM_CATALOG } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import type { HistoryCatalog } from '../capture/capture-engine.js'
import { DEFAULT_RETENTION } from '../retention/retention.js'
import { DAY_MS, FIVE_MINUTES_MS, HOUR_MS } from '../time/bucket-time.js'
import { type Harness, makeHarness } from './support/harness.js'
import { emitState, rawOf, rollupOf } from './support/read-helpers.js'

let h: Harness
afterEach(async () => {
  await h.close()
})

const CATALOG: HistoryCatalog = {
  probe: {
    lat: {
      kind: 'gauge',
      minIntervalMs: 0,
      rollup: 'none',
      rawRetentionDays: 365,
    },
    level: { kind: 'gauge', minIntervalMs: 0 },
  },
}
const LAT = 'cap:probe.lat'
const LEVEL = 'cap:probe.level'
const DEVICES = { 1: DeviceType.Sensor }
const SUBJECT = { kind: 'device', deviceId: 1 } as const
const CLOSED_5M = FIVE_MINUTES_MS + 31_000

describe('per-series raw retention', () => {
  it('keeps a 30-day-old position raw point while a plain gauge loses its 8-day-old one', async () => {
    h = await makeHarness({ catalog: CATALOG, devices: DEVICES })
    const now = h.now()
    const lat = await h.runtime.registry.ensure(LAT, SUBJECT, '', now - 40 * DAY_MS)
    const level = await h.runtime.registry.ensure(LEVEL, SUBJECT, '', now - 40 * DAY_MS)
    await h.runtime.store.upsertRaw([
      { seriesId: lat.id, ts: now - 30 * DAY_MS, value: 45.1 },
      { seriesId: level.id, ts: now - 8 * DAY_MS, value: 1 },
      { seriesId: level.id, ts: now - 1 * DAY_MS, value: 2 },
    ])
    await h.runtime.retentionJob.run(DEFAULT_RETENTION, now)
    expect((await rawOf(h, LAT, 1)).map((p) => p.value)).toEqual([45.1])
    expect((await rawOf(h, LEVEL, 1)).map((p) => p.value)).toEqual([2])
  })

  it('still deletes a position point older than its own window', async () => {
    h = await makeHarness({ catalog: CATALOG, devices: DEVICES })
    const now = h.now()
    const lat = await h.runtime.registry.ensure(LAT, SUBJECT, '', now - 500 * DAY_MS)
    await h.runtime.store.upsertRaw([
      { seriesId: lat.id, ts: now - 400 * DAY_MS, value: 1 },
      { seriesId: lat.id, ts: now - 300 * DAY_MS, value: 2 },
    ])
    await h.runtime.retentionJob.run(DEFAULT_RETENTION, now)
    expect((await rawOf(h, LAT, 1)).map((p) => p.value)).toEqual([2])
  })
})

describe("rollup 'none'", () => {
  it('writes no 5m/1h row for the series and still writes them for a normal gauge', async () => {
    h = await makeHarness({ catalog: CATALOG, devices: DEVICES })
    emitState(h, 1, 'probe', { lat: 45.1, level: 5 })
    h.advance(CLOSED_5M + HOUR_MS)
    await h.settle()
    h.advance(HOUR_MS)
    await h.settle()
    expect((await rawOf(h, LAT, 1)).length).toBe(1)
    expect(await rollupOf(h, '5m', LAT, 1)).toEqual([])
    expect(await rollupOf(h, '1h', LAT, 1)).toEqual([])
    expect((await rollupOf(h, '5m', LEVEL, 1)).length).toBeGreaterThan(0)
    expect((await rollupOf(h, '1h', LEVEL, 1)).length).toBeGreaterThan(0)
  })

  it('answers a 1h query from raw points', async () => {
    h = await makeHarness({ catalog: CATALOG, devices: DEVICES })
    emitState(h, 1, 'probe', { lat: 45.1 })
    h.advance(10 * 60_000)
    emitState(h, 1, 'probe', { lat: 45.2 })
    h.advance(CLOSED_5M)
    await h.settle()
    const out = await h.runtime.query.query({
      key: LAT,
      subject: SUBJECT,
      from: h.now() - DAY_MS,
      to: h.now(),
      resolution: '1h',
      maxPoints: 100,
    })
    expect(out.resolution).toBe('raw')
    expect(out.series[0]?.points.map((p) => p.last)).toEqual([45.1, 45.2])
  })
})

describe('the catalog marks series whose mean is meaningless', () => {
  it("declares rollup 'none' on bearings and countdowns, not on levels or speeds", () => {
    const items = HISTORY_ITEM_CATALOG['consumables']?.fields
    expect(HISTORY_CATALOG['weather-station']?.['windBearing']?.rollup).toBe('none')
    expect(HISTORY_CATALOG['weather-station']?.['windBearingAvg']?.rollup).toBe('none')
    expect(HISTORY_CATALOG['dishwasher']?.['remaining']?.rollup).toBe('none')
    expect(items?.['remaining.value']?.rollup).toBe('none')
    expect(items?.['level']?.rollup).toBeUndefined()
    expect(HISTORY_CATALOG['location']?.['speed']?.rollup).toBeUndefined()
  })
})
