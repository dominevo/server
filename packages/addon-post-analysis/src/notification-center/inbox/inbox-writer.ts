/**
 * Who a notification reached, and the writes that put it in their inbox (planning#1426).
 *
 * Written when an outbox row is really SENT (or was sent to the part of its group that does not wait
 * for the footage, for the owners of that part), for each person its target reaches: the owner of an
 * app target, or every owner of a member of a notifier group. Not for folded (`groupedInto`),
 * replaced (`replacedBy`), pending, dead or suppressed rows: those were never a notification of
 * their own. The live hook and the boot reconcile use the SAME predicate, so they cannot disagree.
 */
import {
  artifactPushRef,
  NOTIFIER_GROUP_KIND,
  type GroupPost,
  type IScopedLogger,
  type NcHistoryEntry,
  type NcHistoryAttachmentKind,
  type NcOwnHistoryMedia,
} from '@dominevo/types'
import type { NcTargetRef, NcUnreadableHolder } from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'
import { mayReadRow } from '../audience/concerns.js'
import { GROUP_POST_RULE_ID, type GroupPostReader } from '../group-post-history.js'
import type { NcPersonInbox } from './person-inbox.js'

export interface InboxPerson {
  readonly userId: string
  readonly groupId?: string
  readonly groupName?: string
}

/**
 * A row that REALLY went out to somebody: sent, and speaking for itself (not folded into a group
 * summary, not replaced by another rule). Rendered words are NOT required: a row without them
 * reads as the History always read it (the system event, the label, the class), see `textOf`.
 */
export function isReallySent(entry: NcOutboxEntry): boolean {
  return (
    entry.status === 'sent' &&
    entry.payload.groupedInto === undefined &&
    entry.payload.replacedBy === undefined &&
    entry.payload.stoppedByRecipient === undefined &&
    // A raised row a snooze or a muted target silenced ended `sent` with nothing leaving.
    entry.payload.suppressed === undefined
  )
}

/** The words of a sent row: the rendered ones, else the system event, the label, the class. */
export function textOf(history: NcHistoryEntry): { readonly title: string; readonly body: string } {
  const sys = history.subject.systemEvent
  return {
    title: history.title ?? sys?.title ?? history.ruleName,
    body: history.body ?? sys?.body ?? history.subject.label ?? history.subject.className,
  }
}

/** What one sent row shows as media: per person, and the files recorded without a stored copy. */
export interface InboxEntryMedia {
  readonly dropped: readonly NcHistoryAttachmentKind[]
  readonly of: (userId: string) => readonly NcOwnHistoryMedia[]
}

/** The target catalog as one read saw it: whole, or partial because a holder could not be read. */
export interface InboxCatalog {
  readonly targets: readonly NcTargetRef[]
  /** The holders the read could not answer: a target missing from `targets` may live there. */
  readonly unreadable: readonly NcUnreadableHolder[]
  /** True when a missing target proves nothing (a holder unreadable, or the catalog came back empty). */
  readonly partial: boolean
}

/** True when a notification was created at or before the install's first start: it arrives read. */
function isBefore(createdAt: number, readBefore: number | undefined): boolean {
  return readBefore !== undefined && createdAt <= readBefore
}

/**
 * A row that reached somebody: really sent, or part of its group was told while the others still wait
 * for its footage (D1334).
 */
function hasReached(entry: NcOutboxEntry): boolean {
  if (isReallySent(entry)) return true
  return entry.status === 'pending' && (entry.payload.toldMembers?.length ?? 0) > 0
}

/**
 * The people one target reaches, from the catalog the hub already holds (never a membership made up
 * here); `told`: of a group, only the owners of these members.
 */
export function personsOfTarget(
  targetId: string,
  targets: readonly NcTargetRef[],
  told?: readonly string[],
): readonly InboxPerson[] {
  const target = targets.find((t) => t.id === targetId)
  if (target === undefined) return []
  if (target.kind !== NOTIFIER_GROUP_KIND) {
    return target.ownerUserId === undefined ? [] : [{ userId: target.ownerUserId }]
  }
  const owners = new Set<string>()
  for (const memberId of target.memberIds ?? []) {
    if (told !== undefined && !told.includes(memberId)) continue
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
  /** The holders the LAST `listTargets` could not read (the dispatcher's own); absent = the catalog is always whole. */
  readonly unreadableHolders?: () => readonly NcUnreadableHolder[]
  /** The row as the History shows it: the rendered words, the kind. */
  readonly toHistory: (entry: NcOutboxEntry) => NcHistoryEntry
  /** The media of one delivery, while the delivery index still holds it. */
  readonly mediaOf: (entry: NcOutboxEntry) => InboxEntryMedia
  /** The `dlv_` reference of one delivery, while the delivery index holds it. */
  readonly refOf?: (entry: NcOutboxEntry) => string | undefined
  readonly logger: IScopedLogger
}

/** The most pages (of 200) one group-post pull walks; reaching it is logged and the pull is retried. */
const POST_PAGES_MAX = 50
const POST_PAGE = 200

export class NcInboxWriter {
  constructor(private readonly deps: InboxWriterDeps) {}

  /** One read of the catalog and of which holders it could not read: read once per pass, never once per row. */
  async catalog(): Promise<InboxCatalog> {
    const targets = await this.deps.listTargets()
    const unreadable = this.deps.unreadableHolders?.() ?? []
    return { targets, unreadable, partial: unreadable.length > 0 || targets.length === 0 }
  }

  /**
   * Credit one sent outbox row to every person it reached. A failure is logged; the reconcile writes
   * it later. `catalog` is the pass's single read; absent, the row reads its own.
   */
  async onSent(
    entry: NcOutboxEntry,
    options?: { readonly readBefore?: number; readonly catalog?: InboxCatalog },
  ): Promise<number> {
    if (!hasReached(entry)) return 0
    const catalog = options?.catalog ?? (await this.catalog())
    // A group member left out for its person's own stop got nothing (planning#1504).
    const leftOut = new Set((entry.payload.stoppedMembers ?? []).map(({ userId }) => userId))
    const { toldMembers } = entry.payload
    const persons = personsOfTarget(entry.targetId, catalog.targets, toldMembers).filter(
      (person) => !leftOut.has(person.userId) && mayReadRow(entry, person.userId),
    )
    if (persons.length === 0) {
      // An unowned target (a webhook, a channel) is normal; a partial catalog is not: that one is a warning.
      const extras = {
        tags: { deviceId: entry.deviceId },
        meta: {
          id: entry.id,
          targetId: entry.targetId,
          catalogPartial: catalog.partial,
          unreadableHolders: catalog.unreadable.map((holder) => holder.addonId),
        },
      }
      if (catalog.partial) this.deps.logger.warn('inbox: a sent row reached no person', extras)
      else this.deps.logger.debug('inbox: a sent row reached no person', extras)
      return 0
    }
    const history = this.deps.toHistory(entry)
    const { title, body } = textOf(history)
    if (title === '' && body === '') {
      this.deps.logger.warn('inbox: a sent row carries no words at all, left out', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id },
      })
      return 0
    }
    const media = this.deps.mediaOf(entry)
    const withdrawn = entry.payload.withdrawnArtifactId
    if (media.dropped.length > 0) {
      this.deps.logger.info('inbox: attached files that were not stored are left out of the row', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id, count: media.dropped.length, kinds: media.dropped },
      })
    }
    const ref = this.deps.refOf?.(entry)
    for (const person of persons) {
      await this.deps.inbox.record({
        userId: person.userId,
        dedup: dedupOf(entry),
        createdAt: entry.createdAt,
        title,
        body,
        kind: history.recordKind,
        media: media.of(person.userId),
        ...(withdrawn === undefined ? {} : { withdrawn: artifactPushRef(withdrawn) }),
        source: entry.id,
        ...(ref !== undefined ? { refs: [ref] } : {}),
        ...(person.groupId !== undefined ? { groupId: person.groupId } : {}),
        ...(person.groupName !== undefined ? { groupName: person.groupName } : {}),
        ...(entry.deviceId > 0 ? { deviceId: entry.deviceId } : {}),
        priority: entry.payload.priority,
        ruleName: entry.payload.ruleName,
        ...(entry.trackId !== undefined ? { trackId: entry.trackId } : {}),
        ...(isBefore(entry.createdAt, options?.readBefore) ? { asRead: true } : {}),
      })
    }
    return persons.length
  }

  /** One external post to a notifier group, for the owners of the members that took it. Idempotent by post id. */
  async onGroupPost(
    post: GroupPost,
    readBefore: number | undefined,
    catalog: InboxCatalog,
  ): Promise<number> {
    // A member whose push may have reached the person: it took the post, or a reference was handed
    // out for it and its outcome is unknown (pending, or failed after the hand-off). One refused
    // before the hand-off has no reference and is not credited.
    const reached = (m: GroupPost['members'][number]): boolean =>
      m.status === 'sent' || (m.ref !== undefined && m.status !== 'skipped')
    const took = new Set(post.members.filter(reached).map((m) => m.targetId))
    const owners = new Set<string>()
    // The references the owner's pushes carried: each resolves to the owner's own row, for its whole life.
    const refsOf = new Map<string, string[]>()
    for (const member of post.members) {
      if (!reached(member)) continue
      const owner = catalog.targets.find((t) => t.id === member.targetId)?.ownerUserId
      if (owner === undefined) continue
      owners.add(owner)
      if (member.ref !== undefined) refsOf.set(owner, [...(refsOf.get(owner) ?? []), member.ref])
    }
    if (owners.size === 0 && took.size > 0) {
      this.deps.logger.debug('inbox: a group post reached no person', {
        meta: { postId: post.id, catalogPartial: catalog.partial },
      })
    }
    for (const userId of owners) {
      const refs = refsOf.get(userId)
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
        ...(refs !== undefined ? { refs } : {}),
        ...(isBefore(post.createdAt, readBefore) ? { asRead: true } : {}),
      })
    }
    return owners.size
  }

  /**
   * The posts since `since`, newest first in pages of 200 until the window is covered, then
   * credited. `true` only when EVERY post was read and the catalog was whole: a failed or partial
   * pull answers `false` (logged), the inbox is served without the rest and the next pull retries
   * (idempotent by post id), so the caller never moves its watermark past an unread post.
   */
  async pullGroupPosts(
    read: GroupPostReader | undefined,
    since: number | undefined,
    readBefore: number | undefined,
  ): Promise<boolean> {
    if (read === undefined) return true
    try {
      const catalog = await this.catalog()
      let until: number | undefined
      for (let page = 0; page < POST_PAGES_MAX; page += 1) {
        const posts = await read({
          ...(since !== undefined ? { since } : {}),
          ...(until !== undefined ? { until } : {}),
          limit: POST_PAGE,
        })
        for (const post of posts) await this.onGroupPost(post, readBefore, catalog)
        const oldest = posts.reduce<number | undefined>(
          (min, post) => (min === undefined || post.createdAt < min ? post.createdAt : min),
          undefined,
        )
        if (posts.length < POST_PAGE || oldest === undefined) {
          if (catalog.partial) {
            this.deps.logger.warn(
              'inbox: group posts were credited from a partial target catalog, the pull is retried',
              { meta: { unreadableHolders: catalog.unreadable.map((holder) => holder.addonId) } },
            )
          }
          return !catalog.partial
        }
        if (oldest === until) {
          // A whole page inside one millisecond: nothing older can be reached by time.
          this.deps.logger.warn('inbox: a group post page did not move, the pull stops there', {
            meta: { at: oldest },
          })
          return !catalog.partial
        }
        // Inclusive: the oldest millisecond is read again, a repeated post merges to nothing.
        until = oldest
      }
      this.deps.logger.warn('inbox: the group posts reached the pull bound, retried next time', {
        meta: { pages: POST_PAGES_MAX },
      })
      return false
    } catch (err) {
      this.deps.logger.warn('inbox: the group posts could not be pulled, serving without them', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return false
    }
  }
}
