/**
 * EXPLAIN on the statements the real settings engine prepares for the page behind
 * `listRecentTracks` (the scan `ops_events` and the recent-tracks reads sit on, D447). Each
 * per-camera page must be an index SEARCH on `idx_tracks_device_lastSeen`, never a table scan and
 * never a temp b-tree for the ORDER BY. The SQL is captured by spying on `prepare`, not re-spelled.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SettingsStoreClient } from '@dominevo/types'
import { SqliteSettingsBackend } from '@dominevo/server/system'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../__tests__/test-helpers.js'
import { TRACKS_COLLECTION, TrackStore } from '../track-store.js'

function clientOver(backend: SqliteSettingsBackend): SettingsStoreClient {
  return {
    declareCollection: { mutate: (i: never) => backend.declareCollection(i) },
    get: { query: (i: never) => backend.get(i) },
    set: { mutate: (i: never) => backend.set(i) },
    upsert: { mutate: (i: never) => backend.upsert(i) },
    insert: { mutate: (i: never) => backend.insert(i) },
    update: { mutate: (i: never) => backend.update(i) },
    delete: { mutate: (i: never) => backend.delete(i) },
    deleteWhere: { mutate: (i: never) => backend.deleteWhere(i) },
    query: { query: (i: never) => backend.query(i) },
    count: { query: (i: never) => backend.count(i) },
    isEmpty: { query: (i: never) => backend.isEmpty(i) },
    // Documented test boundary shared with cascade-over-real-sqlite.spec.ts.
  } as unknown as SettingsStoreClient
}

describe('listRecentTracks statements over the real settings engine', () => {
  let dir: string
  let backend: SqliteSettingsBackend
  let store: TrackStore
  let prepared: string[]
  let verify: Database.Database

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dominevo-recent-plan-'))
    const path = join(dir, 'test.db')
    backend = new SqliteSettingsBackend(path)
    await backend.initialize()
    const client = clientOver(backend)
    await TrackStore.declare(client)
    store = new TrackStore({ store: client, logger: makeSilentLogger() })
    prepared = []
    const real = Database.prototype.prepare
    vi.spyOn(Database.prototype, 'prepare').mockImplementation(function (
      this: Database.Database,
      source: string,
    ) {
      prepared.push(source)
      return real.call(this, source)
    })
    verify = new Database(path, { readonly: true })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    verify.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('every per-camera page is an index search on (deviceId, lastSeen), no scan, no sort', async () => {
    await store.queryRecent({
      deviceIds: [1, 2],
      since: 0,
      until: 9_999_999_999_999,
      limit: 20,
      projection: 'slim',
      classes: ['person'],
    })
    const pages = prepared.filter((s) => s.includes(TRACKS_COLLECTION) && /ORDER BY/i.test(s))
    expect(pages.length).toBeGreaterThan(0)
    for (const sql of pages) {
      // Bind placeholders only: the plan does not depend on the values.
      const params = (sql.match(/\?/g) ?? []).map((_, i) => (i < 1 ? 1 : 0))
      const rows = verify
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...params)
        .map((r) => String((r as { detail: string }).detail))
      // The tracks table is reached by an index search; the only SCAN allowed is the class
      // prefilter's json_each over the row's own `classes` array (a per-row check, not a table read).
      expect(rows[0]).toMatch(
        /^SEARCH pipeline-analytics:tracks USING INDEX idx_tracks_device_lastSeen/,
      )
      expect(rows.filter((r) => /^SCAN/.test(r) && !r.includes('json_each'))).toEqual([])
      expect(rows.join(' | ')).not.toMatch(/TEMP B-TREE/)
    }
  })
})
