/**
 * artifact-files — a file of the artifact library as the notification detail reads it: the wire shape of
 * `nc.getArtifact`, the per-id confirmation (found, absent, or failed — never thrown) and where a thumbnail of the
 * file is fetched from. Pure; the hooks are `use-artifact-checks`.
 */
import { z } from 'zod'
import { siblingArtifactPath } from './nc-artifact-thumb.js'

export const NcActivityFileSchema = z.object({
  id: z.string().min(1),
  kind: z.string(),
  mediaType: z.enum(['image', 'gif', 'video', 'audio']),
  mime: z.string(),
  sizeBytes: z.number(),
  createdAt: z.number(),
  capturedAt: z.number(),
  deviceId: z.number().nullable(),
  ruleId: z.string().optional(),
  ruleName: z.string().optional(),
  title: z.string().optional(),
  posterArtifactId: z.string().optional(),
  /** RELATIVE hub path of the authenticated bytes route. */
  downloadPath: z.string().min(1),
})
export type ActivityFile = z.infer<typeof NcActivityFileSchema>

/**
 * What a per-id read said about a file. Until it answered the file is neither shown nor gone; a failed read is
 * unverified, never gone.
 */
export type ArtifactCheck =
  | { readonly state: 'found'; readonly file: ActivityFile }
  | { readonly state: 'absent' }
  | { readonly state: 'failed' }

export type ArtifactChecks = ReadonlyMap<string, ArtifactCheck>

export const NcActivityArtifactAnswerSchema = z.object({
  artifact: NcActivityFileSchema.nullable(),
})

export type ActionCall = (input: Readonly<Record<string, unknown>>) => Promise<unknown>

/** One per-id read: found, absent, or failed (never thrown). */
export async function confirmArtifact(
  call: ActionCall,
  artifactId: string,
): Promise<ArtifactCheck> {
  try {
    const answer = NcActivityArtifactAnswerSchema.parse(await call({ artifactId }))
    return answer.artifact === null
      ? { state: 'absent' }
      : { state: 'found', file: answer.artifact }
  } catch {
    return { state: 'failed' }
  }
}

/** Where a still, a gif or a clip's poster is fetched from; `null` for a file with no picture. */
export function fileThumbPath(file: ActivityFile): string | null {
  if (file.mediaType === 'image' || file.mediaType === 'gif') return file.downloadPath
  if (file.mediaType === 'video' && file.posterArtifactId !== undefined) {
    return siblingArtifactPath(file.downloadPath, file.posterArtifactId)
  }
  return null
}
