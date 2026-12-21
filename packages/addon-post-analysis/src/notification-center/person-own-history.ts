/**
 * `notification-own-history.getOwnHistory` — the notifications a PERSON was sent (planning#1344): the
 * delivered rows of the targets that reach them in the durable outbox, nothing else. No read /
 * dismissed state is kept anywhere.
 *
 * The person is the caller's identity stamped by the hub (a session, or a credential minted for
 * them), never an input, so another person's rows are unreachable by construction. What reaches a
 * person, from the data the hub already holds and never from a membership made up here:
 *  - the targets they own (their phones, their watch),
 *  - a notifier group any of whose members is one of those targets,
 *  - a bucket that reaches them (`notificationBuckets.receivedBy`),
 *  - an audience they belong to (Dominevo, Admins only, whoever sees the device).
 * An administrator is a person like any other here: their own history, not everyone's.
 */
import { createHash, createHmac } from 'node:crypto'
import { z } from 'zod'
import {
  audienceOfTarget,
  NC_OWN_HISTORY_LIMIT_DEFAULT,
  NOTIFIER_GROUP_KIND,
  resolveAudience,
  type CapCaller,
  type IScopedLogger,
  type NcHistoryEntry,
  type NcOwnHistoryEntry,
  type NcOwnHistoryResult,
} from '@dominevo/types'
import { artifactPushRef } from '@dominevo/types'
import type { NcDeliveryIndex } from './delivery-index.js'
import type { NcTargetRef } from './dispatcher.js'
import type { OwnHistoryPage, OwnHistoryQuery } from './own-history.js'

const CursorSchema = z.tuple([z.number().finite(), z.string().min(1).optional()])

/** Where the next page starts: the fire time (inclusive) and, past a held row, that row's keyed digest (never its id). */
interface Position {
  readonly until: number
  readonly untilDigest?: string
}

function encodeCursor(position: Position): string {
  const tuple =
    position.untilDigest === undefined ? [position.until] : [position.until, position.untilDigest]
  return Buffer.from(JSON.stringify(tuple)).toString('base64url')
}

/** A cursor this module did not write is refused by name, never read as "the first page". */
export function decodeOwnHistoryCursor(raw: string): Position {
  try {
    const parsed = CursorSchema.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')))
    return {
      until: parsed[0],
      ...(parsed[1] !== undefined ? { untilDigest: parsed[1] } : {}),
    }
  } catch {
    throw new Error('notification-own-history.getOwnHistory: the cursor is not one this hub issued')
  }
}

export interface OwnHistoryInput {
  readonly cursor?: string
  readonly limit?: number
  readonly locale?: string
  readonly ifChangedSince?: string
  readonly caller?: CapCaller
}

export interface PersonOwnHistoryDeps {
  /** The delivery history narrowed to the targets named (`NotificationCenter.listOwnHistory`). */
  readonly listOwnHistory: (
    ownTargetIds: () => Promise<readonly string[]>,
    query: OwnHistoryQuery,
  ) => Promise<OwnHistoryPage>
  /** The target catalog: who owns a target, and the members of a notifier group. */
  readonly listTargets: () => Promise<readonly NcTargetRef[]>
  /** The bucket target ids that reach a user (`notificationBuckets.receivedBy`). Absent: no bucket row is theirs. */
  readonly listReceivedBucketTargetIds?: (userId: string) => Promise<readonly string[]>
  /** Which of `userIds` may see the camera (`auth.usersWhoSeeDevice`). Absent: the camera audience reaches nobody. */
  readonly usersWhoSeeDevice?: (
    deviceId: number,
    userIds: readonly string[],
  ) => Promise<readonly string[]>
  readonly deliveryIndex?: Pick<NcDeliveryIndex, 'lookup' | 'refOf'>
  /** The install's secret behind the row digests (minted once, kept across restarts). */
  readonly historyIdKey: () => Promise<string>
  readonly logger: IScopedLogger
}

interface Person {
  readonly userId: string
  readonly isAdmin: boolean
}

/** The target ids that reach the person by what they own, the groups they are in and the buckets they receive. */
async function reachingTargetIds(
  deps: PersonOwnHistoryDeps,
  person: Person,
): Promise<readonly string[]> {
  const targets = await deps.listTargets()
  const owned = new Set(
    targets.filter((t) => t.ownerUserId === person.userId).map((target) => target.id),
  )
  const groups = targets
    .filter(
      (t) =>
        t.kind === NOTIFIER_GROUP_KIND && (t.memberIds ?? []).some((member) => owned.has(member)),
    )
    .map((group) => group.id)
  let buckets: readonly string[] = []
  if (deps.listReceivedBucketTargetIds !== undefined) {
    try {
      buckets = await deps.listReceivedBucketTargetIds(person.userId)
    } catch (err: unknown) {
      // Fail closed on what cannot be read: the person keeps what they own, the buckets are left out.
      deps.logger.warn('own history: the buckets that reach the person could not be read', {
        meta: { userId: person.userId, error: err instanceof Error ? err.message : String(err) },
      })
    }
  }
  return [...owned, ...groups, ...buckets]
}

/**
 * Whether an audience delivery was meant for the person. The history row names no category, so a
 * system event is held to what a system message is (administrators) and any other row is a regular one;
 * "whoever sees the device" is then narrowed to who may see the row's camera, as the fan-out did.
 */
function audienceRowVisible(
  deps: PersonOwnHistoryDeps,
  person: Person,
): (row: NcHistoryEntry) => Promise<boolean> {
  const seen = new Map<number, Promise<boolean>>()
  const canSee = (deviceId: number): Promise<boolean> => {
    const known = seen.get(deviceId)
    if (known !== undefined) return known
    const ask =
      deps.usersWhoSeeDevice === undefined
        ? Promise.resolve(false)
        : deps
            .usersWhoSeeDevice(deviceId, [person.userId])
            .then((ids) => ids.includes(person.userId))
            .catch((err: unknown) => {
              deps.logger.warn('own history: who sees the camera could not be read', {
                tags: { deviceId },
                meta: { error: err instanceof Error ? err.message : String(err) },
              })
              return false
            })
    seen.set(deviceId, ask)
    return ask
  }
  return async (row) => {
    const audience = audienceOfTarget(row.targetId)
    if (audience === null) return false
    const deviceId = row.deviceId > 0 ? row.deviceId : undefined
    const category = row.recordKind === 'system-event' ? undefined : 'detections'
    if (!resolveAudience({ audience }, { category, deviceId }, person)) return false
    if (audience === 'device' && deviceId !== undefined) return canSee(deviceId)
    return true
  }
}

/** A row's stable opaque id: a keyed digest of its outbox id, the same forever and resolvable to nothing without the key. */
export function opaqueHistoryId(key: string, outboxId: string): string {
  return `own_${createHmac('sha256', key).update(`own-history:${outboxId}`).digest('base64url').slice(0, 22)}`
}

/**
 * What a row shows of its delivery: the `dlv_` reference and the `artifact:<id>` reference of the
 * first still it holds for this person, both only while the index holds the delivery.
 */
function deliveryFaceOf(
  index: PersonOwnHistoryDeps['deliveryIndex'],
  deliveryId: string,
  userId: string,
): { readonly ref?: string; readonly thumbnail?: string } {
  const ref = index?.refOf(deliveryId)
  if (index === undefined || ref === undefined) return {}
  const found = index.lookup(ref, userId)
  if (!found.ok) return { ref }
  const still = found.record.media.find((item) => item.kind === 'still')
  return still === undefined ? { ref } : { ref, thumbnail: artifactPushRef(still.artifactId) }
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

/**
 * The outbox id a cursor's digest names: the rows of the cursor's millisecond are read again and
 * the one whose digest matches is the position. A row that is gone (swept between two pages)
 * resumes from the millisecond alone and says so: the client keys on `id`, so a repeat is harmless,
 * a gap would not be.
 */
async function resolveCursorRow(
  deps: PersonOwnHistoryDeps,
  person: Person,
  key: string,
  until: number,
  digest: string,
): Promise<string | undefined> {
  const probe = await deps.listOwnHistory(() => reachingTargetIds(deps, person), {
    statuses: ['sent'],
    rowReaches: audienceRowVisible(deps, person),
    until,
    limit: SAME_MILLISECOND_PROBE,
  })
  const hit = probe.entries.find((row) => row.createdAt === until && opaqueHistoryId(key, row.id) === digest)
  if (hit === undefined) {
    deps.logger.warn('own history: the cursor row is gone, resuming from its millisecond', {
      meta: { userId: person.userId, until },
    })
  }
  return hit?.id
}

/** How many rows of one millisecond (and the newer ones before them) a cursor probe reads. */
const SAME_MILLISECOND_PROBE = 200

export async function readPersonOwnHistory(
  deps: PersonOwnHistoryDeps,
  input: OwnHistoryInput,
): Promise<NcOwnHistoryResult> {
  const caller = input.caller
  if (caller === undefined) {
    throw new Error(
      'notification-own-history.getOwnHistory is read by a signed-in person: this call carries none',
    )
  }
  const person: Person = { userId: caller.userId, isAdmin: caller.isAdmin }
  const from = input.cursor === undefined ? undefined : decodeOwnHistoryCursor(input.cursor)
  const limit = input.limit ?? NC_OWN_HISTORY_LIMIT_DEFAULT
  const key = await deps.historyIdKey()
  let page: OwnHistoryPage
  try {
    const untilId =
      from?.untilDigest === undefined
        ? undefined
        : await resolveCursorRow(deps, person, key, from.until, from.untilDigest)
    // One more than asked: its presence is how a next page is known to exist.
    page = await deps.listOwnHistory(() => reachingTargetIds(deps, person), {
      statuses: ['sent'],
      rowReaches: audienceRowVisible(deps, person),
      ...(from !== undefined ? { until: from.until } : {}),
      ...(untilId !== undefined ? { untilId } : {}),
      limit: limit + 1,
    })
  } catch (err: unknown) {
    deps.logger.warn('own history read failed', {
      meta: { userId: person.userId, error: err instanceof Error ? err.message : String(err) },
    })
    throw err
  }
  // A row folded into a group summary was never a notification of its own.
  const rows = page.entries.filter((row) => row.groupedInto === undefined)
  const held = rows.slice(0, limit)
  const entries: NcOwnHistoryEntry[] = held.map((row) => {
    const sys = row.subject.systemEvent
    const { ref, thumbnail } = deliveryFaceOf(deps.deliveryIndex, row.id, caller.userId)
    return {
      id: opaqueHistoryId(key, row.id),
      ...(ref !== undefined ? { ref } : {}),
      at: row.createdAt,
      title: row.title ?? sys?.title ?? row.ruleName,
      body: row.body ?? sys?.body ?? row.subject.label ?? row.subject.className,
      ...(row.deviceId > 0 ? { deviceId: row.deviceId } : {}),
      kind: row.recordKind,
      ...(thumbnail !== undefined ? { thumbnail } : {}),
    }
  })
  const last = held[held.length - 1]
  let nextCursor: string | undefined
  if (rows.length > limit && last !== undefined) {
    nextCursor = encodeCursor({ until: last.createdAt, untilDigest: opaqueHistoryId(key, last.id) })
  } else if (page.resumeUntil !== undefined) {
    nextCursor = encodeCursor({ until: page.resumeUntil })
  } else if (page.truncated) {
    deps.logger.warn('own history: the scan stopped inside one millisecond of rows', {
      meta: { userId: person.userId },
    })
  }
  const revision = revisionOf(input.locale, entries, nextCursor)
  if (input.ifChangedSince === revision) return { unchanged: true }
  return {
    unchanged: false,
    revision,
    entries,
    ...(nextCursor !== undefined ? { nextCursor } : {}),
  }
}
