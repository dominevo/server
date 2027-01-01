/**
 * The boot load of the hour ledger, page by page, on the real engine: every
 * page is an index range scan that reads the rows it returns and no others —
 * proved with `EXPLAIN QUERY PLAN` on the statements the store prepares.
 *
 * A page is `hourStartMs <= cursor ORDER BY hourStartMs DESC LIMIT n`. Served
 * by the index on the hour it costs the page; served by anything else it costs
 * the table and a sort, once per page, on the thread every configuration read
 * waits on. A `Map` cannot tell the two apart, and a hand-spelled statement
 * would not notice the ledger spelling its own differently.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { IScopedLogger, SettingsStoreClient } from '@dominevo/types'
import { SqliteSettingsBackend } from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RECORDING_SEGMENT_HOURS_COLLECTION, SegmentHourLedger } from '../segment-hour-ledger.js'

/** Same documented test boundary as the other `*-over-real-sqlite` specs. */
function clientOver(backend: SqliteSettingsBackend): SettingsStoreClient {
  return {
    declareCollection: { mutate: (i: never) => backend.declareCollection(i) },
    insertMany: { mutate: (i: never) => backend.insertMany(i) },
    aggregate: { query: (i: never) => backend.aggregate(i) },
    query: { query: (i: never) => backend.query(i) },
    count: { query: (i: never) => backend.count(i) },
  } as unknown as SettingsStoreClient
}

function silentLogger(): IScopedLogger {
  const noop = (): void => {}
  const logger: IScopedLogger = {
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const HOUR_MS = 3_600_000
const BASE_MS = Date.UTC(2026, 0, 1)
const HOURS = 300
const CAMERAS = 12
const PROFILES = ['high', 'low'] as const
const LOCATIONS = ['loc-a', 'loc-b'] as const

/** One number per placeholder: a plan does not depend on which hour or how many rows. */
function paramsFor(sql: string): number[] {
  return Array.from({ length: sql.split('?').length - 1 }, () => BASE_MS)
}

describe('segment-hour boot load over the real SQLite settings store', () => {
  let dir: string
  let backend: SqliteSettingsBackend
  let ledger: SegmentHourLedger
  let prepared: string[]

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dominevo-segment-hours-load-plan-'))
    backend = new SqliteSettingsBackend(join(dir, 'dominevo.db'))
    await backend.initialize()
    ledger = new SegmentHourLedger({ store: clientOver(backend), logger: silentLogger() })
    await ledger.declare()
    const records: { data: Record<string, unknown> }[] = []
    for (let h = 0; h < HOURS; h += 1) {
      for (let camera = 0; camera < CAMERAS; camera += 1) {
        for (const profile of PROFILES) {
          const locationId = LOCATIONS[(h + camera) % LOCATIONS.length]
          const hour = BASE_MS + h * HOUR_MS
          records.push({
            data: {
              key: `${100 + camera}|${profile}|${locationId}|${hour}`,
              deviceId: 100 + camera,
              profile,
              locationId,
              hourStartMs: hour,
              bytes: 1_000 + h,
              segments: 3,
              minStartMs: hour + 1,
              maxStartMs: hour + 2,
              sealed: 1,
            },
          })
        }
      }
    }
    for (let at = 0; at < records.length; at += 500) {
      await backend.insertMany({
        collection: RECORDING_SEGMENT_HOURS_COLLECTION,
        records: records.slice(at, at + 500),
      })
    }
    prepared = []
    const original = Database.prototype.prepare
    vi.spyOn(Database.prototype, 'prepare').mockImplementation(function (
      this: Database.Database,
      sql: string,
    ) {
      prepared.push(sql)
      return original.call(this, sql)
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await backend.shutdown()
    rmSync(dir, { recursive: true, force: true })
  })

  it('reads every page as a range scan of the hour index, without a sort', async () => {
    const rows = await ledger.load()

    expect(rows.length).toBe(HOURS * CAMERAS * PROFILES.length)
    expect(ledger.isComplete()).toBe(true)

    const pages = prepared.filter(
      (sql) =>
        sql.includes(`FROM "${RECORDING_SEGMENT_HOURS_COLLECTION}"`) &&
        sql.includes('ORDER BY "hourStartMs" DESC'),
    )
    // A page costs a round trip to the store's process, so the load is a few
    // of them. For this table: two pages with rows, the oldest hour read again
    // whole, and the closing empty one. The first page has no range; every
    // later one is bounded by the cursor.
    expect(pages.length).toBe(4)
    expect(pages.filter((sql) => sql.includes('BETWEEN')).length).toBe(pages.length - 1)

    for (const sql of pages) {
      const plan = backend.explainQueryPlan(sql, paramsFor(sql)).join(' | ')
      expect(plan).toContain('USING INDEX idx_recorder_segment_hours_hour')
      expect(plan).not.toContain('TEMP B-TREE')
      expect(plan).not.toContain(`SCAN ${RECORDING_SEGMENT_HOURS_COLLECTION} |`)
    }
  })
})
