/**
 * Boot reconcile and first-start backfill of the inbox (planning#1426), plus the group posts.
 *
 * The live write (`NcInboxWriter.onSent`) is best effort: a restart between the send and the write
 * loses it. This pass reads the SENT outbox rows newer than a persisted watermark and credits them,
 * idempotently (a row already there merges to nothing; a tombstoned one is never written). The very
 * first run has no watermark: it backfills what the outbox kept. What was created before the
 * persisted first start arrives READ — the person did not just receive it; later rows never do.
 */
import type { IScopedLogger, RecordsAccess } from '@dominevo/types'
import type { GroupPostReader } from '../group-post-history.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import type { NcHistoryQuery, NcOutboxEntry } from '../outbox.js'
import { INBOX_RETENTION_MS } from './inbox-row.js'
import type { InboxCatalog, NcInboxWriter } from './inbox-writer.js'

const WATERMARK_KEY = 'inbox-watermark'
const POSTS_WATERMARK_KEY = 'inbox-posts-watermark'
const FIRST_START_KEY = 'inbox-first-start'
/**
 * Re-read this much before a watermark: the writes are idempotent, a late row is not lost. The
 * outbox retries a failed delivery with a 5 s base doubling to a 300 s cap over 8 attempts, so it
 * waits 5+10+20+40+80+160+300 = 615 s (outbox.ts), plus the attempts' own duration and the first
 * hold. A row fires, then lands up to that much later: 30 minutes covers it with room.
 */
const OVERLAP_MS = 30 * 60_000
const RECONCILE_ROW_LIMIT = 20_000
/** A read pulls the group posts at most this often, and waits for the pull at most this long. */
const PULL_MIN_INTERVAL_MS = 15_000
const PULL_TIMEOUT_MS = 3_000

export interface InboxSyncDeps {
  readonly records: RecordsAccess
  readonly writer: NcInboxWriter
  readonly queryHistory: (query: NcHistoryQuery) => Promise<readonly NcOutboxEntry[]>
  readonly readGroupPosts: GroupPostReader | undefined
  readonly now: () => number
  readonly logger: IScopedLogger
  readonly pullMinIntervalMs?: number
  readonly pullTimeoutMs?: number
}

export interface InboxReconcileResult {
  readonly credited: number
  readonly firstRun: boolean
  /** False when the target catalog was partial: the watermark did not move and the next pass reads the same window. */
  readonly complete: boolean
}

export class NcInboxSync {
  private postsPull: Promise<boolean> | undefined
  private postsPulledAt: number | undefined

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

  /**
   * The time of the very first start, persisted once before the first pass. Whatever pulls rows or
   * posts marks as READ only what was created at or before it: the person did not just receive
   * those, and nothing newer arrives read however long the catalog stays partial.
   */
  private firstStartPending: Promise<number> | undefined
  private firstStart(): Promise<number> {
    this.firstStartPending ??= this.loadFirstStart().catch((err: unknown) => {
      this.firstStartPending = undefined
      throw err
    })
    return this.firstStartPending
  }

  private async loadFirstStart(): Promise<number> {
    const kept = await this.watermark(FIRST_START_KEY)
    if (kept !== null) return kept
    const at = this.deps.now()
    await this.setWatermark(FIRST_START_KEY, at)
    return at
  }

  private async setWatermark(key: string, ts: number): Promise<void> {
    await this.meta.put({ id: key, data: { value: { ts } } })
  }

  /**
   * Credit the sent rows since the watermark. A read that fails throws: the watermark stays, the next
   * pass retries. The target catalog is read ONCE for the pass; when it is partial (a holder could
   * not be read, D49) what resolves is credited but the watermark does NOT move, so the rows whose
   * target was missing are read again once the holder answers.
   */
  async reconcile(): Promise<InboxReconcileResult> {
    const readBefore = await this.firstStart()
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
    // Nothing to credit asks nothing of the catalog (a quiet install never reads it for this).
    const catalog: InboxCatalog =
      rows.length === 0
        ? { targets: [], unreadable: [], partial: false }
        : await this.deps.writer.catalog()
    // An empty catalog next to rows to credit is as unreadable as a holder that failed.
    const complete =
      catalog.unreadable.length === 0 && !(catalog.targets.length === 0 && rows.length > 0)
    if (!complete) {
      this.deps.logger.warn(
        'inbox reconcile: the target catalog is partial, the watermark stays and the pass is retried',
        {
          meta: {
            unreadableHolders: catalog.unreadable.map((holder) => ({
              addonId: holder.addonId,
              error: holder.error,
            })),
            targets: catalog.targets.length,
            rows: rows.length,
          },
        },
      )
    }
    let credited = 0
    // Oldest first: a row's group beats a direct delivery whichever came first, and the order is stable.
    for (const row of [...rows].reverse()) {
      credited += await this.deps.writer.onSent(row, { readBefore, catalog })
    }
    if (complete) await this.setWatermark(WATERMARK_KEY, startedAt)
    await this.pullPosts()
    return { credited, firstRun, complete }
  }

  /**
   * The pull a read starts: coalesced (one in flight, shared by every caller), at most once per
   * interval, and waited for no longer than a short timeout. Never throws: a slow or failed pull
   * is logged and the list answers without the posts; the next read retries.
   */
  async refreshPosts(): Promise<void> {
    if (this.deps.readGroupPosts === undefined) return
    if (this.postsPull === undefined) {
      const interval = this.deps.pullMinIntervalMs ?? PULL_MIN_INTERVAL_MS
      if (this.postsPulledAt !== undefined && this.deps.now() - this.postsPulledAt < interval)
        return
      this.postsPull = this.pullPosts()
        .then((ok) => {
          if (ok) this.postsPulledAt = this.deps.now()
          return ok
        })
        .finally(() => {
          this.postsPull = undefined
        })
    }
    const timeoutMs = this.deps.pullTimeoutMs ?? PULL_TIMEOUT_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const slow = new Promise<'slow'>((resolve) => {
      timer = setTimeout(() => resolve('slow'), timeoutMs)
    })
    try {
      const outcome = await Promise.race([this.postsPull, slow])
      if (outcome === 'slow') {
        this.deps.logger.warn('inbox: the group posts pull is slow, answering without waiting', {
          meta: { timeoutMs },
        })
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  /** The external group posts since their own watermark. A failed pull is logged and retried by the next one. */
  async pullPosts(): Promise<boolean> {
    if (this.deps.readGroupPosts === undefined) return true
    let mark: number | null
    let readBefore: number
    try {
      readBefore = await this.firstStart()
      mark = await this.watermark(POSTS_WATERMARK_KEY)
    } catch (err) {
      this.deps.logger.warn('inbox: the group posts watermark could not be read', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return false
    }
    const startedAt = this.deps.now()
    const since = mark === null ? startedAt - INBOX_RETENTION_MS : mark - OVERLAP_MS
    const ok = await this.deps.writer.pullGroupPosts(this.deps.readGroupPosts, since, readBefore)
    if (!ok) return false
    try {
      await this.setWatermark(POSTS_WATERMARK_KEY, startedAt)
    } catch (err) {
      this.deps.logger.warn('inbox: the group posts watermark could not be written', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return false
    }
    return true
  }
}
