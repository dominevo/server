/**
 * The inbox as the notification centre owns it (planning#1426): the store, the writer, the boot
 * reconcile, the retention schedule and the provider, behind one small surface so the centre's own
 * files change by a few lines.
 *
 * @durable the state is the `inbox` / `inbox-tombstones` / `meta` record kinds (see `person-inbox.ts`);
 * the only thing held here is the key the row ids are digested with, read once per call from its owner.
 */
import {
  artifactPushRef,
  type INotificationOwnHistoryProvider,
  type IScopedLogger,
  type NcHistoryEntry,
  type NcHistoryAttachmentKind,
  type NcOwnHistoryMedia,
  type RecordsAccess,
} from '@dominevo/types'
import type { NcDeliveryIndex } from '../delivery-index.js'
import type { NcTargetRef, NcUnreadableHolder } from '../dispatcher.js'
import type { GroupPostReader } from '../group-post-history.js'
import type { NcHistoryQuery, NcOutboxEntry } from '../outbox.js'
import { buildInboxProvider } from './inbox-provider.js'
import { NcInboxSync } from './inbox-sync.js'
import { type InboxEntryMedia, NcInboxWriter } from './inbox-writer.js'
import { NcPersonInbox } from './person-inbox.js'

/** The retention pass runs this often; each pass is bounded per person by the store. */
const PRUNE_EVERY_MS = 6 * 3600_000
/** The reconcile with the outbox repeats this often: it writes what a failed live write missed. */
const RECONCILE_EVERY_MS = 10 * 60_000

export interface InboxCenterDeps {
  readonly records: RecordsAccess
  readonly logger: IScopedLogger
  readonly now: () => number
  /** The install's secret behind the row ids; read at every use, so it exists before the boot backfill. */
  readonly idKey: () => Promise<string>
  readonly listTargets: () => Promise<readonly NcTargetRef[]>
  /** The holders the last `listTargets` could not read; absent = the catalog is always whole. */
  readonly unreadableHolders?: () => readonly NcUnreadableHolder[]
  readonly toHistory: (entry: NcOutboxEntry) => NcHistoryEntry
  readonly queryHistory: (query: NcHistoryQuery) => Promise<readonly NcOutboxEntry[]>
  readonly deliveryIndex?: Pick<NcDeliveryIndex, 'lookup' | 'refOf' | 'deliveryIdOf'>
  readonly readGroupPosts?: GroupPostReader
  /** Every person the hub knows; absent or failing = the removed-person sweep is skipped (D49). */
  readonly listUserIds?: () => Promise<readonly string[]>
  /** Specs shrink these; production leaves them to the defaults. */
  readonly pullMinIntervalMs?: number
  readonly pullTimeoutMs?: number
  readonly scan?: { readonly page: number; readonly bound: number }
}

export class NcInboxCenter {
  private readonly inbox: NcPersonInbox
  private readonly writer: NcInboxWriter
  private readonly sync: NcInboxSync
  private pruneTimer: ReturnType<typeof setInterval> | null = null
  private reconcileTimer: ReturnType<typeof setInterval> | null = null
  private reconciling = false

  constructor(private readonly deps: InboxCenterDeps) {
    this.inbox = new NcPersonInbox({
      records: deps.records,
      logger: deps.logger,
      now: deps.now,
      idKey: deps.idKey,
      ...(deps.scan !== undefined ? { scan: deps.scan } : {}),
    })
    this.writer = new NcInboxWriter({
      inbox: this.inbox,
      listTargets: deps.listTargets,
      ...(deps.unreadableHolders !== undefined
        ? { unreadableHolders: deps.unreadableHolders }
        : {}),
      toHistory: deps.toHistory,
      mediaOf: (entry) => this.mediaOf(entry),
      refOf: (entry) => deps.deliveryIndex?.refOf(entry.id),
      logger: deps.logger,
    })
    this.sync = new NcInboxSync({
      records: deps.records,
      writer: this.writer,
      queryHistory: deps.queryHistory,
      readGroupPosts: deps.readGroupPosts,
      now: deps.now,
      logger: deps.logger,
      ...(deps.pullMinIntervalMs !== undefined
        ? { pullMinIntervalMs: deps.pullMinIntervalMs }
        : {}),
      ...(deps.pullTimeoutMs !== undefined ? { pullTimeoutMs: deps.pullTimeoutMs } : {}),
    })
  }

  /**
   * The files of one sent row. The delivery's own record of what it attached (`payload.attachments`)
   * is the source: it outlives the delivery index and says what a file was. A file recorded without
   * an artefact id was never stored and cannot open: it is dropped, and the writer logs the drop once
   * for the row. A row with no record (sent before it existed) falls back to the delivery index.
   * While the index still holds the delivery, a person it was not registered for gets no reference:
   * the hub store opens a file only for the readers named at the send (the owners of the target).
   * Past the life of the delivery the index no longer answers and the record alone is listed.
   */
  private mediaOf(entry: NcOutboxEntry): InboxEntryMedia {
    const index = this.deps.deliveryIndex
    const ref = index?.refOf(entry.id)
    const mayOpen = (userId: string): boolean => {
      if (index === undefined || ref === undefined) return true
      const found = index.lookup(ref, userId)
      // Refused only while the index HOLDS the delivery for somebody else. `refOf` answers nothing
      // for a delivery past its life (or after a restart that did not read it back), so such a row
      // lists its files for every person it reached, the same before and after a restart: listing
      // opens nothing, the hub store serves a file only to the readers named at the send.
      return found.ok || found.reason !== 'not-owner'
    }
    const recorded = entry.payload.attachments
    if (recorded === undefined || recorded.length === 0) {
      return {
        dropped: [],
        of: (userId) => {
          if (index === undefined || ref === undefined) return []
          const found = index.lookup(ref, userId)
          if (!found.ok) return []
          return found.record.media.map((item) => ({
            kind: item.kind,
            ref: artifactPushRef(item.artifactId),
          }))
        },
      }
    }
    const stored: NcOwnHistoryMedia[] = []
    const dropped: NcHistoryAttachmentKind[] = []
    for (const file of recorded) {
      if (file.artifactId === undefined) {
        dropped.push(file.kind)
        continue
      }
      stored.push({
        kind: file.kind,
        ...(file.cropOf !== undefined ? { cropOf: file.cropOf } : {}),
        ref: artifactPushRef(file.artifactId),
      })
    }
    return { dropped, of: (userId) => (mayOpen(userId) ? stored : []) }
  }

  /** The live write: a send is never failed by it, and what it misses the periodic reconcile writes. */
  async onSent(entry: NcOutboxEntry): Promise<void> {
    try {
      await this.writer.onSent(entry)
    } catch (err) {
      this.deps.logger.warn('inbox: the live write failed, the reconcile will write it', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id, error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  /**
   * Boot: reconcile with the outbox, then keep the reconcile and the retention running. The first
   * pass failing is logged and thrown (the boot phase logs it); the timers are armed first, so the
   * next pass retries without waiting for a restart.
   */
  async start(): Promise<void> {
    this.reconcileTimer ??= setInterval(() => void this.reconcileQuietly(), RECONCILE_EVERY_MS)
    this.reconcileTimer.unref?.()
    this.pruneTimer ??= setInterval(() => void this.prune(), PRUNE_EVERY_MS)
    this.pruneTimer.unref?.()
    const result = await this.runReconcile()
    this.deps.logger.info('inbox reconciled with the outbox', { meta: { ...result } })
    await this.prune()
  }

  private async runReconcile() {
    this.reconciling = true
    try {
      return await this.sync.reconcile()
    } finally {
      this.reconciling = false
    }
  }

  /** The periodic pass: never overlaps itself, and a failure is a log line the next pass retries. */
  private async reconcileQuietly(): Promise<void> {
    if (this.reconciling) return
    try {
      const result = await this.runReconcile()
      if (result.credited > 0 || !result.complete) {
        this.deps.logger.info('inbox reconciled with the outbox', { meta: { ...result } })
      }
    } catch (err) {
      this.deps.logger.warn('inbox: the periodic reconcile failed, the next pass retries', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  /**
   * The people still known, only when TWO separate reads agree it is a list at all (D49): a read
   * that fails, or answers empty, leaves everyone's inbox alone. A person is removed only when
   * absent from BOTH reads.
   */
  private async confirmedUsers(): Promise<ReadonlySet<string> | undefined> {
    const read = this.deps.listUserIds
    if (read === undefined) return undefined
    try {
      const first = await read()
      if (first.length === 0) return undefined
      const second = await read()
      if (second.length === 0) return undefined
      return new Set([...first, ...second])
    } catch (err) {
      this.deps.logger.warn('inbox: the user list could not be read, no removed-person sweep', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return undefined
    }
  }

  private async prune(): Promise<void> {
    try {
      const knownUsers = await this.confirmedUsers()
      const { removed } = await this.inbox.prune(
        knownUsers !== undefined ? { knownUsers } : undefined,
      )
      if (removed > 0) this.deps.logger.info('inbox pruned', { meta: { removed } })
    } catch (err) {
      this.deps.logger.warn('inbox prune failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  stop(): void {
    if (this.pruneTimer !== null) clearInterval(this.pruneTimer)
    if (this.reconcileTimer !== null) clearInterval(this.reconcileTimer)
    this.pruneTimer = null
    this.reconcileTimer = null
  }

  /** The capability's answer: the reads pull the group posts first (coalesced, bounded). */
  provider(): INotificationOwnHistoryProvider {
    return buildInboxProvider({
      inbox: this.inbox,
      listTargets: this.deps.listTargets,
      idKey: this.deps.idKey,
      ...(this.deps.deliveryIndex !== undefined ? { deliveryIndex: this.deps.deliveryIndex } : {}),
      pullPosts: () => this.sync.refreshPosts(),
      logger: this.deps.logger,
    })
  }
}
