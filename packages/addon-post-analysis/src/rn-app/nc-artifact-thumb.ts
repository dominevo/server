/**
 * nc-artifact-thumb — the picture on a History row. `nc.getArtifact` answers the artifact's record for any
 * signed-in person; the picture is the record's own bytes when it is an image or a gif, and the poster
 * companion of a video. Pure: the hub address and the credential are added by the host's `useHubUrl` and
 * `useAuthHeaders` where the row draws.
 */
import { z } from 'zod'

/** The hub's artifact ids (`ArtifactIdSchema`; the client entry of `@dominevo/types` does not carry it). */
const ARTIFACT_ID = /^art_[A-Za-z0-9_-]{22}$/

export function isArtifactId(value: string): boolean {
  return ARTIFACT_ID.test(value)
}

/** The one read route of an artifact, relative to the hub. */
export function artifactReadPath(id: string): string {
  return `/addon/artifacts/a/${id}`
}

/** The fields of an artifact record this app reads. */
export const NcArtifactThumbRecordSchema = z.object({
  id: z.string().min(1),
  mediaType: z.string(),
  /** RELATIVE hub path for the bytes. */
  downloadPath: z.string().min(1),
  posterArtifactId: z.string().optional(),
})
export type NcArtifactThumbRecord = z.infer<typeof NcArtifactThumbRecordSchema>

/**
 * Beside a `null` record when the hub is still making the file (planning#1754). A hub that does not know the field
 * leaves it out, and one that cannot be read counts as left out: it never costs the answer.
 */
export const NcArtifactMakingSchema = z
  .object({ readyAtMs: z.number().int().positive(), giveUpAtMs: z.number().int().positive() })
  .optional()
  .catch(undefined)

/** `nc.getArtifact` answers a `null` record when the file is gone (expired, deleted), or with `making` not there yet. */
export const NcGetArtifactAnswerSchema = z.object({
  artifact: NcArtifactThumbRecordSchema.nullable(),
  making: NcArtifactMakingSchema,
})

/**
 * The read path of a sibling artifact (the poster of a video), derived from the record's own path by
 * swapping the last segment; the record is the authority on where its bytes live. A `?query` tail belongs
 * to the record, not to its poster.
 */
export function siblingArtifactPath(downloadPath: string, artifactId: string): string | null {
  if (artifactId.length === 0) return null
  const path = downloadPath.split('?')[0] ?? ''
  const cut = path.lastIndexOf('/')
  return cut < 0 ? null : `${path.slice(0, cut + 1)}${artifactId}`
}

/**
 * The path of the still a row draws, or `null` when there is none (a video without a poster draws the
 * icon, never a video element on a list row).
 */
export function artifactThumbPath(record: NcArtifactThumbRecord | null): string | null {
  if (record === null) return null
  if (record.mediaType === 'image' || record.mediaType === 'gif') return record.downloadPath
  if (record.posterArtifactId === undefined) return null
  return siblingArtifactPath(record.downloadPath, record.posterArtifactId)
}
