/**
 * The two home-row reads are served from their indexes (D447) — proved on the real engine,
 * from the statement the store really prepares, not one this spec spells out.
 */
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { scanLibrary } from '../scanner.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const PARAMETER = /\?/g
const PlanRowSchema = z.object({ detail: z.string() })

describe('media-library read plans over the real SQLite settings store', () => {
  let real: RealDb
  let store: LibraryStore
  const logger = recordingLogger()

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
    await store.setProgress('ann', {
      itemId: 'arr-movies:m:7',
      positionMs: 1,
      durationMs: 100,
      updatedAt: 1,
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    real.close()
  })

  /** Run `read`, capture every statement prepared on `table`, and EXPLAIN each one. */
  async function plansOf(table: string, read: () => Promise<unknown>): Promise<string[]> {
    const spy = vi.spyOn(Database.prototype, 'prepare')
    await read()
    const sql = spy.mock.calls
      .map((call) => String(call[0]))
      .filter(
        (text) =>
          text.startsWith('SELECT') && text.includes(`"${table}"`) && text.includes('ORDER BY'),
      )
    spy.mockRestore()
    expect(sql.length).toBeGreaterThan(0)
    const probe = new Database(join(real.dir, 'dominevo.db'), {
      readonly: true,
    })
    try {
      return sql.map((text) =>
        probe
          .prepare(`EXPLAIN QUERY PLAN ${text}`)
          .all(...Array<number>(text.match(PARAMETER)?.length ?? 0).fill(1))
          .map((planRow) => PlanRowSchema.parse(planRow).detail)
          .join(' | '),
      )
    } finally {
      probe.close()
    }
  }

  it('listContinue reads the progress continue index and sorts without a temp b-tree', async () => {
    const plans = await plansOf('media-library:progress', () => store.listContinue('ann'))
    expect(plans.join('\n')).toContain('idx_media_progress_continue')
    expect(plans.join('\n')).not.toContain('TEMP B-TREE')
  })

  it('recently added reads the topLevel+recentAt index and sorts without a temp b-tree', async () => {
    const plans = await plansOf('media-library:items', () => store.listRecentlyAdded('ann'))
    expect(plans.join('\n')).toContain('idx_media_items_recent_at')
    expect(plans.join('\n')).not.toContain('TEMP B-TREE')
  })
})
