/**
 * nc-bucket-targets — the notification buckets a person may address a rule to, as the editor's `Target` rows.
 *
 * A bucket is a target of kind `dominevo-bucket` that carries no owner key, so the own-notifier listing never
 * returns one. "May post" is what `notificationBuckets.usableBy` answers (the buckets the person manages); `list`
 * supplies the name and glyph and also holds buckets the person only receives, which are not offered.
 */
import { z } from 'zod'
import { BUCKET_TARGET_KIND, bucketIdOfTarget, bucketTargetId } from '@dominevo/types/client'
import type { Target } from './form/nc-wire.js'

/** The addon that owns the `dominevo-bucket` target kind. */
export const PERSONAL_DEVICES_ADDON_ID = 'provider-personal-devices'

export const NcBucketListSchema = z.object({
  buckets: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      glyph: z.string(),
      color: z.string(),
      customName: z.string().nullable(),
    }),
  ),
})
export type NcBucketList = z.infer<typeof NcBucketListSchema>

export const NcUsableBucketsSchema = z.object({
  bucketIds: z.array(z.string()),
})

export function bucketTargetsFrom(
  buckets: NcBucketList['buckets'],
  usableBucketIds: readonly string[],
): Target[] {
  return buckets
    .filter((bucket) => usableBucketIds.includes(bucket.id))
    .map(
      (bucket): Target => ({
        id: bucketTargetId(bucket.id),
        name: bucket.customName ?? bucket.name,
        kind: BUCKET_TARGET_KIND,
        addonId: PERSONAL_DEVICES_ADDON_ID,
        enabled: true,
        config: { glyph: bucket.glyph, color: bucket.color },
      }),
    )
}

/** Bucket target id to the name the person sees for it (their own display name when set); every bucket they can see, receive-only included. */
export function bucketNameMap(buckets: NcBucketList['buckets']): ReadonlyMap<string, string> {
  return new Map(
    buckets.map((bucket) => [bucketTargetId(bucket.id), bucket.customName ?? bucket.name]),
  )
}

/** A bucket's names from `notificationBuckets.list`. A failed read rejects: the caller falls back to what it shows without names. */
export async function loadBucketNames(
  reader: NcTargetsReader,
): Promise<ReadonlyMap<string, string>> {
  return bucketNameMap(
    NcBucketListSchema.parse(await reader.query('notificationBuckets', 'list', {})).buckets,
  )
}

/**
 * The name of a target id: an own notifier, else a bucket the person can see, else `fallback`. A name that is not
 * known yet (loading, failed) is the fallback shown today, never an empty or a "removed" one.
 */
export function targetNameOf(
  id: string,
  notifiers: readonly { readonly id: string; readonly name: string }[],
  bucketNames: ReadonlyMap<string, string>,
  fallback: string,
): string {
  return notifiers.find((n) => n.id === id)?.name ?? bucketNames.get(id) ?? fallback
}

/** What the loader needs of the hub client (`useCapClient()` satisfies it). */
export interface NcTargetsReader {
  readonly query: (cap: string, method: string, input?: object) => Promise<unknown>
}

/** The buckets the person may post to, as rows. A failed read rejects: buckets missing is not "no buckets". */
export async function loadBucketTargets(reader: NcTargetsReader): Promise<Target[]> {
  const [usable, list] = await Promise.all([
    reader.query('notificationBuckets', 'usableBy', {}),
    reader.query('notificationBuckets', 'list', {}),
  ])
  return bucketTargetsFrom(
    NcBucketListSchema.parse(list).buckets,
    NcUsableBucketsSchema.parse(usable).bucketIds,
  )
}

/** What the bucket read came to: the rows, or that it failed (never "no buckets"). */
export type BucketsOutcome =
  | { readonly ok: true; readonly targets: readonly Target[] }
  | { readonly ok: false }

export interface ComposedTargets {
  readonly targets: Target[]
  /** The own notifiers loaded but the buckets did not: the bucket part of the list is unavailable. */
  readonly bucketsFailed: boolean
}

/** A failed bucket read degrades the list to the own notifiers; it never empties it (D315). */
export function composeTargetList(
  notifiers: readonly Target[],
  buckets: BucketsOutcome,
): ComposedTargets {
  return buckets.ok
    ? { targets: [...notifiers, ...buckets.targets], bucketsFailed: false }
    : { targets: [...notifiers], bucketsFailed: true }
}

/** Whether any of these target ids is a notification bucket. */
export function selectsBucketTarget(targetIds: readonly string[]): boolean {
  return targetIds.some((id) => bucketIdOfTarget(id) !== null)
}

/** A failed bucket read is named, never swallowed (a missing provider addon reads as "no buckets" otherwise). */
export function reportBucketReadFailure(what: string, error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error)
  console.warn(`[nc] ${what}: the notification-buckets read failed: ${reason}`)
}

/** `loadBucketTargets`, settled: a failure is reported and returned as an outcome instead of rejecting. */
export async function settleBucketTargets(reader: NcTargetsReader): Promise<BucketsOutcome> {
  try {
    return { ok: true, targets: await loadBucketTargets(reader) }
  } catch (error) {
    reportBucketReadFailure('rule editor targets', error)
    return { ok: false }
  }
}
