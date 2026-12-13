/**
 * nc-bucket-targets — the notification buckets a person may address a rule to, as the editor's `Target` rows.
 *
 * A bucket is a target of kind `dominevo-bucket` that carries no owner key, so the own-notifier listing never
 * returns one. "May post" is what `notificationBuckets.usableBy` answers (the buckets the person manages); `list`
 * supplies the name and glyph and also holds buckets the person only receives, which are not offered.
 */
import { z } from 'zod'
import { BUCKET_TARGET_KIND, bucketTargetId } from '@dominevo/types/client'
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
