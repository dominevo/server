/**
 * Who a notification reached, and the writes that put it in their inbox (planning#1426).
 *
 * Written when an outbox row is really SENT, for each person its target reaches: the owner of an
 * app target, or every owner of a member of a notifier group. Not for folded (`groupedInto`),
 * replaced (`replacedBy`), pending, dead or suppressed rows: those were never a notification of
 * their own. The live hook and the boot reconcile use the SAME predicate, so they cannot disagree.
 */
import {
  NOTIFIER_GROUP_KIND,
  type GroupPost,
  type IScopedLogger,
  type NcHistoryEntry,
  type NcOwnHistoryMedia,
} from '@dominevo/types'
import type { NcTargetRef } from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'
import { GROUP_POST_RULE_ID, type GroupPostReader } from '../group-post-history.js'
import type { NcPersonInbox } from './person-inbox.js'

export interface InboxPerson {
  readonly userId: string
  readonly groupId?: string
  readonly groupName?: string
}

/** A row that REALLY went out to somebody: sent, spoken for itself, and carrying words the dispatcher rendered. */
export function isReallySent(entry: NcOutboxEntry): boolean {
  return (
    entry.status === 'sent' &&
    entry.payload.groupedInto === undefined &&
    entry.payload.replacedBy === undefined &&
    (entry.payload.renderedBody !== undefined || entry.payload.renderedTitle !== undefined)
  )
}

/** The people one target reaches, from the catalog the hub already holds (never a membership made up here). */
export function personsOfTarget(
  targetId: string,
  targets: readonly NcTargetRef[],
): readonly InboxPerson[] {
  const target = targets.find((t) => t.id === targetId)
  if (target === undefined) return []
  if (target.kind !== NOTIFIER_GROUP_KIND) {
    return target.ownerUserId === undefined ? [] : [{ userId: target.ownerUserId }]
  }
  const owners = new Set<string>()
  for (const memberId of target.memberIds ?? []) {
    const owner = targets.find((t) => t.id === memberId)?.ownerUserId
    if (owner !== undefined) owners.add(owner)
  }
  return [...owners].map((userId) => ({ userId, groupId: target.id, groupName: target.name }))
}

/** The dedup reference of an outbox row: its id without the target segment. */
export function dedupOf(entry: Pick<NcOutboxEntry, 'id' | 'targetId'>): string {
  const suffix = `:${entry.targetId}`
  return entry.id.endsWith(suffix) ? entry.id.slice(0, -suffix.length) : entry.id
}

export interface InboxWriterDeps {
  readonly inbox: NcPersonInbox
  readonly listTargets: () => Promise<readonly NcTargetRef[]>
  /** The row as the History shows it: the rendered words, the kind. */
  readonly toHistory: (entry: NcOutboxEntry) => NcHistoryEntry
  /** The media of one delivery, while the delivery index still holds it. */
  readonly mediaOf: (entry: NcOutboxEntry, userId: string) => readonly NcOwnHistoryMedia[]
  readonly logger: IScopedLogger
}

export class NcInboxWriter {
  constructor(private readonly deps: InboxWriterDeps) {}

  /** Credit one sent outbox row to every person it reached. A failure is logged; the boot reconcile writes it later. */
  async onSent(entry: NcOutboxEntry, options?: { readonly asRead?: boolean }): Promise<number> {
    if (!isReallySent(entry)) return 0
    const persons = personsOfTarget(entry.targetId, await this.deps.listTargets())
    if (persons.length === 0) return 0
    const history = this.deps.toHistory(entry)
    const sys = history.subject.systemEvent
    const title = history.title ?? sys?.title ?? history.ruleName
    const body = history.body ?? sys?.body ?? history.subject.label ?? history.subject.className
    for (const person of persons) {
      await this.deps.inbox.record({
        userId: person.userId,
        dedup: dedupOf(entry),
        createdAt: entry.createdAt,
        title,
        body,
        kind: history.recordKind,
        media: this.deps.mediaOf(entry, person.userId),
        source: entry.id,
        ...(person.groupId !== undefined ? { groupId: person.groupId } : {}),
        ...(person.groupName !== undefined ? { groupName: person.groupName } : {}),
        ...(entry.deviceId > 0 ? { deviceId: entry.deviceId } : {}),
        priority: entry.payload.priority,
        ruleName: entry.payload.ruleName,
        ...(entry.trackId !== undefined ? { trackId: entry.trackId } : {}),
        ...(options?.asRead === true ? { asRead: true } : {}),
      })
    }
    return persons.length
  }

  /** One external post to a notifier group, for the owners of the members that took it. Idempotent by post id. */
  async onGroupPost(post: GroupPost, asRead: boolean): Promise<number> {
    const targets = await this.deps.listTargets()
    const took = new Set(post.members.filter((m) => m.status === 'sent').map((m) => m.targetId))
    const owners = new Set<string>()
    for (const targetId of took) {
      const owner = targets.find((t) => t.id === targetId)?.ownerUserId
      if (owner !== undefined) owners.add(owner)
    }
    for (const userId of owners) {
      await this.deps.inbox.record({
        userId,
        dedup: `${GROUP_POST_RULE_ID}:${post.id}`,
        createdAt: post.createdAt,
        title: post.title ?? post.groupName,
        body: post.body,
        kind: 'system-event',
        media: [],
        source: `${GROUP_POST_RULE_ID}:${post.id}`,
        groupId: post.groupId,
        groupName: post.groupName,
        priority: post.priority,
        ruleName: post.groupName,
        ...(asRead ? { asRead: true } : {}),
      })
    }
    return owners.size
  }

  /**
   * The posts since `since`, pulled through the reader. A failed pull logs a warning and answers
   * `false`: the inbox is served without them and the next pull retries (idempotent by post id).
   */
  async pullGroupPosts(
    read: GroupPostReader | undefined,
    since: number | undefined,
    asRead: boolean,
  ): Promise<boolean> {
    if (read === undefined) return true
    try {
      const posts = await read({ ...(since !== undefined ? { since } : {}), limit: 200 })
      for (const post of posts) await this.onGroupPost(post, asRead)
      return true
    } catch (err) {
      this.deps.logger.warn('inbox: the group posts could not be pulled, serving without them', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return false
    }
  }
}
