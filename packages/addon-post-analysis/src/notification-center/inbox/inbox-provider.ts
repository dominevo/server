/**
 * `notification-own-history` served from the person's inbox (planning#1426).
 *
 * The caller is stamped by the hub and is never an input: every id is looked up under the caller's
 * own prefix, so another person's id is "not found" — never "forbidden", which would confirm it
 * exists. There is no subtitle: the notification carries a title and a body, and the inbox keeps
 * exactly those.
 */
import { createHash } from 'node:crypto'
import {
  NC_OWN_HISTORY_LIMIT_DEFAULT,
  NOTIFIER_GROUP_KIND,
  type CapCaller,
  type INotificationOwnHistoryProvider,
  type IScopedLogger,
  type NcOwnHistoryEntry,
  type NcOwnHistoryResult,
} from '@dominevo/types'
import type { NcDeliveryIndex } from '../delivery-index.js'
import type { NcTargetRef } from '../dispatcher.js'
import { opaqueInboxId, type InboxRow } from './inbox-row.js'
import type { NcPersonInbox } from './person-inbox.js'
import { dedupOf } from './inbox-writer.js'

export interface InboxProviderDeps {
  readonly inbox: NcPersonInbox
  /** The target catalog: the groups a person is in, and their current names. */
  readonly listTargets: () => Promise<readonly NcTargetRef[]>
  readonly idKey: () => Promise<string>
  readonly deliveryIndex?: Pick<NcDeliveryIndex, 'lookup' | 'refOf' | 'deliveryIdOf'>
  /** Pull the external group posts before a read (a failure is the puller's to log, never this read's). */
  readonly pullPosts?: () => Promise<unknown>
  readonly logger: IScopedLogger
}

function requireCaller(caller: CapCaller | undefined, method: string): CapCaller {
  if (caller === undefined) {
    throw new Error(
      `notification-own-history.${method} is read by a signed-in person: this call carries none`,
    )
  }
  return caller
}

/** The notifier groups a person is in: group targets any member of which they own. */
function groupsOf(userId: string, targets: readonly NcTargetRef[]): readonly NcTargetRef[] {
  const owned = new Set(targets.filter((t) => t.ownerUserId === userId).map((t) => t.id))
  return targets.filter(
    (t) => t.kind === NOTIFIER_GROUP_KIND && (t.memberIds ?? []).some((m) => owned.has(m)),
  )
}

function entryOf(
  row: InboxRow,
  deps: InboxProviderDeps,
  groupNames: ReadonlyMap<string, string>,
): NcOwnHistoryEntry {
  const ref =
    row.refs?.[0] ??
    row.sources
      .map((source) => deps.deliveryIndex?.refOf(source))
      .find((candidate) => candidate !== undefined)
  const still =
    row.media.find((item) => item.kind === 'still') ??
    row.media.find((item) => item.kind === 'crop')
  return {
    id: row.id,
    ...(ref !== undefined ? { ref } : {}),
    at: row.createdAt,
    title: row.title,
    body: row.body,
    ...(row.deviceId !== undefined ? { deviceId: row.deviceId } : {}),
    kind: row.kind,
    ...(still !== undefined ? { thumbnail: still.ref } : {}),
    read: !row.unread,
    ...(row.critical ? { critical: true } : {}),
    ...(row.priority !== undefined ? { priority: row.priority } : {}),
    ...(row.groupId !== undefined
      ? {
          group: {
            id: row.groupId,
            name: groupNames.get(row.groupId) ?? row.groupName ?? row.groupId,
          },
        }
      : {}),
    ...(row.ruleName !== undefined ? { ruleName: row.ruleName } : {}),
    ...(row.trackId !== undefined ? { trackId: row.trackId } : {}),
    ...(row.media.length > 0 ? { media: [...row.media] } : {}),
  }
}

function revisionOf(
  locale: string | undefined,
  entries: readonly NcOwnHistoryEntry[],
  nextCursor: string | undefined,
): string {
  return createHash('sha1')
    .update(JSON.stringify([locale ?? null, entries, nextCursor ?? null]))
    .digest('base64url')
}

export function buildInboxProvider(deps: InboxProviderDeps): INotificationOwnHistoryProvider {
  return {
    getOwnHistory: async (input): Promise<NcOwnHistoryResult> => {
      const caller = requireCaller(input.caller, 'getOwnHistory')
      try {
        await deps.pullPosts?.()
        const targets = await deps.listTargets()
        const names = new Map(groupsOf(caller.userId, targets).map((g) => [g.id, g.name]))
        const page = await deps.inbox.page(caller.userId, {
          limit: input.limit ?? NC_OWN_HISTORY_LIMIT_DEFAULT,
          ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
          ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
          ...(input.unread === true ? { unread: true as const } : {}),
          ...(input.withMedia === true ? { withMedia: true as const } : {}),
          ...(input.critical === true ? { critical: true as const } : {}),
          ...(input.search !== undefined ? { search: input.search } : {}),
          ...(input.since !== undefined ? { since: input.since } : {}),
          ...(input.until !== undefined ? { until: input.until } : {}),
          ...(input.order !== undefined ? { order: input.order } : {}),
        })
        const entries = page.rows.map((row) => entryOf(row, deps, names))
        const revision = revisionOf(input.locale, entries, page.nextCursor)
        if (input.ifChangedSince === revision) return { unchanged: true }
        return {
          unchanged: false,
          revision,
          entries,
          ...(page.nextCursor !== undefined ? { nextCursor: page.nextCursor } : {}),
        }
      } catch (err: unknown) {
        deps.logger.warn('own history read failed', {
          meta: { userId: caller.userId, error: err instanceof Error ? err.message : String(err) },
        })
        throw err
      }
    },

    getOwnUnread: async (input) => {
      const caller = requireCaller(input.caller, 'getOwnUnread')
      try {
        // The same pull the list makes, so the badge and the list agree.
        await deps.pullPosts?.()
        const groups = groupsOf(caller.userId, await deps.listTargets())
        const counted = await deps.inbox.unread(
          caller.userId,
          groups.map((g) => g.id),
        )
        return {
          total: counted.total,
          groups: counted.groups.map((g) => ({
            groupId: g.groupId,
            name: groups.find((t) => t.id === g.groupId)?.name ?? g.groupId,
            unread: g.unread,
          })),
        }
      } catch (err: unknown) {
        deps.logger.warn('own unread count failed', {
          meta: { userId: caller.userId, error: err instanceof Error ? err.message : String(err) },
        })
        throw err
      }
    },

    markOwnRead: async (input) => {
      const caller = requireCaller(input.caller, 'markOwnRead')
      if (input.ids !== undefined) return deps.inbox.markRead(caller.userId, input.ids, input.read)
      if (input.groupId !== undefined) return deps.inbox.markGroupRead(caller.userId, input.groupId)
      return deps.inbox.markAllRead(caller.userId)
    },

    deleteOwn: async (input) => {
      const caller = requireCaller(input.caller, 'deleteOwn')
      return deps.inbox.remove(caller.userId, input.ids)
    },

    getOwnTrackTexts: async (input) => {
      const caller = requireCaller(input.caller, 'getOwnTrackTexts')
      try {
        const rows = await deps.inbox.trackTexts(caller.userId, input.deviceId, input.trackIds)
        return {
          items: rows.flatMap((row) =>
            row.trackId === undefined
              ? []
              : [
                  {
                    trackId: row.trackId,
                    title: row.title,
                    body: row.body,
                    createdAt: row.createdAt,
                    id: row.id,
                  },
                ],
          ),
        }
      } catch (err: unknown) {
        deps.logger.warn('own track texts read failed', {
          tags: { deviceId: input.deviceId },
          meta: { userId: caller.userId, error: err instanceof Error ? err.message : String(err) },
        })
        throw err
      }
    },

    getOwnEntry: async (input) => {
      const caller = requireCaller(input.caller, 'getOwnEntry')
      const id = input.id ?? (await idOfRef(deps, caller.userId, input.ref))
      if (id === undefined) return { entry: null }
      const row = await deps.inbox.get(caller.userId, id)
      if (row === null) return { entry: null }
      const targets = await deps.listTargets()
      const names = new Map(groupsOf(caller.userId, targets).map((g) => [g.id, g.name]))
      return { entry: entryOf(row, deps, names) }
    },
  }
}

/**
 * The inbox id a `dlv_` reference stands for. The row's own `inbox-refs` answer for the row's whole
 * life; the delivery index is the fallback for a delivery whose row was written before the
 * reference was known. Both are keyed or checked by the CALLER, so another person's reference is nothing.
 */
async function idOfRef(
  deps: InboxProviderDeps,
  userId: string,
  ref: string | undefined,
): Promise<string | undefined> {
  if (ref === undefined) return undefined
  const held = await deps.inbox.rowIdOfRef(userId, ref)
  if (held !== undefined) return held
  if (deps.deliveryIndex === undefined) return undefined
  const found = deps.deliveryIndex.lookup(ref, userId)
  if (!found.ok) return undefined
  const resolved = deps.deliveryIndex.deliveryIdOf(ref)
  if (!resolved.ok) return undefined
  const targets = await deps.listTargets()
  const target = targets.find((t) => resolved.deliveryId.endsWith(`:${t.id}`))
  if (target === undefined) return undefined
  const dedup = dedupOf({ id: resolved.deliveryId, targetId: target.id })
  return opaqueInboxId(await deps.idKey(), dedup)
}
