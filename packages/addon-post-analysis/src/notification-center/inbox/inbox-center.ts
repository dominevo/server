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
  type NcOwnHistoryMedia,
  type RecordsAccess,
} from '@dominevo/types'
import type { NcDeliveryIndex } from '../delivery-index.js'
import type { NcTargetRef } from '../dispatcher.js'
import type { GroupPostReader } from '../group-post-history.js'
import type { NcHistoryQuery, NcOutboxEntry } from '../outbox.js'
import { buildInboxProvider } from './inbox-provider.js'
import { NcInboxSync } from './inbox-sync.js'
import { NcInboxWriter } from './inbox-writer.js'
import { NcPersonInbox } from './person-inbox.js'

/** The retention pass runs this often; each pass is bounded per person by the store. */
const PRUNE_EVERY_MS = 6 * 3600_000

export interface InboxCenterDeps {
  readonly records: RecordsAccess
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly listTargets: () => Promise<readonly NcTargetRef[]>
  readonly toHistory: (entry: NcOutboxEntry) => NcHistoryEntry
  readonly queryHistory: (query: NcHistoryQuery) => Promise<readonly NcOutboxEntry[]>
  readonly deliveryIndex?: Pick<NcDeliveryIndex, 'lookup' | 'refOf' | 'deliveryIdOf'>
  readonly readGroupPosts?: GroupPostReader
  /** Every person the hub knows; absent or failing = the removed-person sweep is skipped (D49). */
  readonly listUserIds?: () => Promise<readonly string[]>
}

export class NcInboxCenter {
  private idKey: (() => Promise<string>) | undefined
  private readonly inbox: NcPersonInbox
  private readonly writer: NcInboxWriter
  private readonly sync: NcInboxSync
  private pruneTimer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: InboxCenterDeps) {
    this.inbox = new NcPersonInbox({
      records: deps.records,
      logger: deps.logger,
      now: deps.now,
      idKey: () => this.requireKey(),
    })
    this.writer = new NcInboxWriter({
      inbox: this.inbox,
      listTargets: deps.listTargets,
      toHistory: deps.toHistory,
      mediaOf: (entry, userId) => this.mediaOf(entry, userId),
      logger: deps.logger,
    })
    this.sync = new NcInboxSync({
      records: deps.records,
      writer: this.writer,
      queryHistory: deps.queryHistory,
      readGroupPosts: deps.readGroupPosts,
      now: deps.now,
      logger: deps.logger,
    })
  }

  private requireKey(): Promise<string> {
    if (this.idKey === undefined) {
      return Promise.reject(new Error('inbox: the id key is not attached yet'))
    }
    return this.idKey()
  }

  private mediaOf(entry: NcOutboxEntry, userId: string): readonly NcOwnHistoryMedia[] {
    const index = this.deps.deliveryIndex
    const ref = index?.refOf(entry.id)
    if (index === undefined || ref === undefined) return []
    const found = index.lookup(ref, userId)
    if (!found.ok) return []
    return found.record.media.map((item) => ({
      kind: item.kind,
      ref: artifactPushRef(item.artifactId),
    }))
  }

  /** The live write: a send is never failed by it, and what it misses the boot reconcile writes. */
  async onSent(entry: NcOutboxEntry): Promise<void> {
    if (this.idKey === undefined) return
    try {
      await this.writer.onSent(entry)
    } catch (err) {
      this.deps.logger.warn('inbox: the live write failed, the reconcile will write it', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id, error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  /** Boot: reconcile with the outbox, then keep the retention running. A failure is logged and thrown. */
  async start(): Promise<void> {
    if (this.idKey === undefined) {
      this.deps.logger.warn('inbox: no id key attached, the reconcile is skipped')
      return
    }
    const result = await this.sync.reconcile()
    this.deps.logger.info('inbox reconciled with the outbox', { meta: result })
    await this.prune()
    this.pruneTimer ??= setInterval(() => void this.prune(), PRUNE_EVERY_MS)
    this.pruneTimer.unref?.()
  }

  private async prune(): Promise<void> {
    try {
      let knownUsers: ReadonlySet<string> | undefined
      try {
        const ids = await this.deps.listUserIds?.()
        knownUsers = ids !== undefined && ids.length > 0 ? new Set(ids) : undefined
      } catch {
        knownUsers = undefined
      }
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
    this.pruneTimer = null
  }

  /** Attach the key and answer the capability: the reads pull the group posts first. */
  provider(idKey: () => Promise<string>): INotificationOwnHistoryProvider {
    this.idKey = idKey
    return buildInboxProvider({
      inbox: this.inbox,
      listTargets: this.deps.listTargets,
      idKey,
      ...(this.deps.deliveryIndex !== undefined ? { deliveryIndex: this.deps.deliveryIndex } : {}),
      pullPosts: () => this.sync.pullPosts(),
      logger: this.deps.logger,
    })
  }
}
