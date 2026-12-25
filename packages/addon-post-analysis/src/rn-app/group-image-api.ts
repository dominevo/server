/**
 * group-image-api — a group's picture (planning#1600, D1196): bring the original to the hub (a file by a one-shot
 * upload, or an address the hub reads itself), then name the square of it that is the group's face. Every answer is a
 * value: `ok`, or the reason. The bytes go through the viewer's own upload, never through a cap.
 */
import { useMemo } from 'react'
import { z } from 'zod'
import * as kit from '@dominevo/viewer-kit'
import { useAuthHeaders, useCapClient, useHubUrl, type KitFileUpload } from '@dominevo/viewer-kit'
import type { GroupImageCrop, ImageDimensions } from './group-image-crop.js'
import { artifactReadPath, isArtifactId } from './nc-artifact-thumb.js'

const CAP = 'notificationGroups'

/** Picked in a form, not at the hub yet. */
export type PickedImage =
  | {
      readonly kind: 'file'
      readonly handle: string
      readonly name: string
      readonly mimeType: string | null
    }
  /** `centred`: nobody has to frame it, the middle is used (a template's picture). */
  | { readonly kind: 'url'; readonly url: string; readonly centred: boolean }

export interface StagedImage {
  readonly artifactId: string
  /** `null` when the hub could not say: the picture tells it once it is drawn. */
  readonly size: ImageDimensions | null
}
export type ImageOutcome<T> =
  | ({ readonly ok: true } & T)
  /** `problem`: a call that failed, in its own words; otherwise the hub's reason. */
  | { readonly ok: false; readonly reason: string; readonly error?: unknown }

const RefusalSchema = z.object({ ok: z.literal(false), reason: z.string() })
const RowSchema = z.object({
  id: z.string().refine(isArtifactId),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
})
const TicketSchema = z.union([
  z.object({ ok: z.literal(true), path: z.string().min(1) }),
  RefusalSchema,
])
const ImportSchema = z.union([
  z.object({ ok: z.literal(true), artifact: RowSchema }),
  RefusalSchema,
])
const WrittenSchema = z.union([z.object({ ok: z.literal(true) }), RefusalSchema])
const ReasonSchema = z.object({ reason: z.string() })

function stagedOf(row: z.infer<typeof RowSchema>): ImageOutcome<{ readonly image: StagedImage }> {
  const { width, height } = row
  return {
    ok: true,
    image: {
      artifactId: row.id,
      size: width === undefined || height === undefined ? null : { width, height },
    },
  }
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export interface ImageCaller {
  readonly mutate: (cap: string, method: string, input: object) => Promise<unknown>
  readonly upload: Pick<KitFileUpload, 'uploadFile'> | null
  readonly hubUrl: (path: string) => string
  readonly authHeaders: (url: string) => Readonly<Record<string, string>> | undefined
}

export interface GroupImageApi {
  readonly stage: (
    groupId: string,
    picked: PickedImage,
  ) => Promise<ImageOutcome<{ readonly image: StagedImage }>>
  readonly use: (
    groupId: string,
    /** `null` frames again the original the group already has. */
    artifactId: string | null,
    crop: GroupImageCrop,
  ) => Promise<ImageOutcome<object>>
  readonly clear: (groupId: string) => Promise<ImageOutcome<object>>
}

export function groupImageApi(caller: ImageCaller): GroupImageApi {
  const written = async (method: string, input: object): Promise<ImageOutcome<object>> => {
    try {
      return WrittenSchema.parse(await caller.mutate(CAP, method, input))
    } catch (error) {
      return { ok: false, reason: 'failed', error }
    }
  }
  const upload = async (
    groupId: string,
    file: Extract<PickedImage, { kind: 'file' }>,
  ): Promise<ImageOutcome<{ readonly image: StagedImage }>> => {
    if (caller.upload === null) return { ok: false, reason: 'failed' }
    const ticket = TicketSchema.parse(await caller.mutate(CAP, 'requestImageUpload', { groupId }))
    if (!ticket.ok) return ticket
    const url = caller.hubUrl(artifactReadPath(ticket.path))
    const sent = await caller.upload.uploadFile(file.handle, {
      url,
      method: 'PUT',
      headers: {
        ...caller.authHeaders(url),
        'content-type': file.mimeType ?? 'application/octet-stream',
      },
    })
    if (!sent.ok) {
      const said = ReasonSchema.safeParse(jsonOf(sent.body))
      return { ok: false, reason: said.success ? said.data.reason : sent.failure }
    }
    return stagedOf(RowSchema.parse(jsonOf(sent.body)))
  }
  return {
    stage: async (groupId, picked) => {
      try {
        if (picked.kind === 'file') return await upload(groupId, picked)
        const answer = ImportSchema.parse(
          await caller.mutate(CAP, 'importImageUrl', { groupId, url: picked.url }),
        )
        return answer.ok ? stagedOf(answer.artifact) : answer
      } catch (error) {
        return { ok: false, reason: 'failed', error }
      }
    },
    use: (groupId, artifactId, crop) =>
      artifactId === null
        ? written('setImageCrop', { groupId, crop })
        : written('setImage', { groupId, artifactId, crop }),
    clear: (groupId) => written('clearImage', { groupId }),
  }
}

/** What the person typed as an address: only a secure one can work, so the hub is not asked for another. */
export function addressProblem(text: string): string | null {
  const address = text.trim()
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) return 'url-not-https'
  if (!/^https:\/\//i.test(address)) return 'url-not-https'
  return /^https:\/\/[^\s/]+\.[^\s/]+/i.test(address) ? null : 'url-invalid'
}

const useNoUpload = (): KitFileUpload | null => null
/** Whether this viewer can hand over a file (host API 11); without it a picture comes from an address. */
export const CAN_PICK_FILE = typeof kit.useKitFileUpload === 'function'
export const useFileUpload: () => KitFileUpload | null = kit.useKitFileUpload ?? useNoUpload

export function useGroupImage(): GroupImageApi {
  const client = useCapClient()
  const upload = useFileUpload()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  return useMemo(
    () =>
      groupImageApi({
        mutate: (cap, method, input) => client.mutate(cap, method, input),
        upload,
        hubUrl,
        authHeaders,
      }),
    [client, upload, hubUrl, authHeaders],
  )
}
