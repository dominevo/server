/**
 * Boot reconcile and first-start backfill of the inbox (planning#1426), plus the group posts.
 *
 * The live write (`NcInboxWriter.onSent`) is best effort: a restart between the send and the write
 * loses it. This pass reads the SENT outbox rows newer than a persisted watermark and credits them,
 * idempotently (a row already there merges to nothing; a tombstoned one is never written). The very
 * first run has no watermark: it backfills what the outbox kept, and marks it READ — the person
 * did not just receive it.
 */
import type { IScopedLogger, RecordsAccess } from '@dominevo/types'
import type { GroupPostReader } from '../group-post-history.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import type { NcHistoryQuery, NcOutboxEntry } from '../outbox.js'
import { INBOX_RETENTION_MS } from './inbox-row.js'
import type { NcInboxWriter } from './inbox-writer.js'

const WATERMARK_KEY = 'inbox-watermark'
const POSTS_WATERMARK_KEY = 'inbox-posts-watermark'
/** Re-read this much before a watermark: the writes are idempotent, a late row is not lost. */
const OVERLAP_MS = 10 * 60_000
const RECONCILE_ROW_LIMIT = 20_000

export interface InboxSyncDeps {
  readonly records: RecordsAccess
  readonly writer: NcInboxWriter
  readonly queryHistory: (query: NcHistoryQuery) => Promise<readonly NcOutboxEntry[]>
  readonly readGroupPosts: GroupPostReader | undefined
  readonly now: () => number
  readonly logger: IScopedLogger
}

export class NcInboxSync {
  constructor(private readonly deps: InboxSyncDeps) {}

  private get meta() {
    return this.deps.records.kind(ncDurableRecordKinds.meta)
  }

  private async watermark(key: string): Promise<number | null> {
    const row = await this.meta.get(key)
    const value = row?.data['value']
    if (typeof value !== 'object' || value === null || !('ts' in value)) return null
    return typeof value.ts === 'number' && Number.isFinite(value.ts) ? value.ts : null
  }

  private async setWatermark(key: string, ts: number): Promise<void> {
    await this.meta.put({ id: key, data: { value: { ts } } })
  }

  /** Credit the sent rows since the watermark. A read that fails throws: the watermark stays, the next boot retries. */
  async reconcile(): Promise<{ readonly credited: number; readonly firstRun: boolean }> {
    const startedAt = this.deps.now()
    const mark = await this.watermark(WATERMARK_KEY)
    const firstRun = mark === null
    const since = firstRun ? startedAt - INBOX_RETENTION_MS : mark - OVERLAP_MS
    const rows = await this.deps.queryHistory({
      status: 'sent',
      since,
      limit: RECONCILE_ROW_LIMIT,
    })
    if (rows.length >= RECONCILE_ROW_LIMIT) {
      this.deps.logger.warn('inbox reconcile: the read reached its bound, older rows are left', {
        meta: { rows: rows.length },
      })
    }
    let credited = 0
    // Oldest first: a row's group beats a direct delivery whichever came first, and the order is stable.
    for (const row of [...rows].reverse()) {
      credited += await this.deps.writer.onSent(row, { asRead: firstRun })
    }
    await this.setWatermark(WATERMARK_KEY, startedAt)
    await this.pullPosts(firstRun)
    return { credited, firstRun }
  }

  /** The external group posts since their own watermark. A failed pull is logged and retried by the next one. */
  async pullPosts(asRead = false): Promise<boolean> {
    if (this.deps.readGroupPosts === undefined) return true
    const startedAt = this.deps.now()
    let mark: number | null
    try {
      mark = await this.watermark(POSTS_WATERMARK_KEY)
    } catch (err) {
      this.deps.logger.warn('inbox: the group posts watermark could not be read', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return false
    }
    const since = mark === null ? startedAt - INBOX_RETENTION_MS : mark - OVERLAP_MS
    const ok = await this.deps.writer.pullGroupPosts(this.deps.readGroupPosts, since, asRead)
    if (ok) await this.setWatermark(POSTS_WATERMARK_KEY, startedAt)
    return ok
  }
}
