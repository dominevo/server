/**
 * group-image-api — a group's picture (planning#1600, D1196): bring the original to the hub (a file by a one-shot
 * upload, or an address the hub reads itself), then name the square of it that is the group's face. Every answer is a
 * value: `ok`, or the reason. The bytes go through the viewer's own upload, never through a cap.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { z } from 'zod'
import * as kit from '@dominevo/viewer-kit'
import { useAuthHeaders, useCapClient, useHubUrl, type KitFileUpload } from '@dominevo/viewer-kit'
import type { ARTIFACT_MAX_BYTES } from '@dominevo/types'
import type { GroupImageCrop, ImageDimensions } from './group-image-crop.js'
import { artifactReadPath, isArtifactId } from './nc-artifact-thumb.js'

const CAP = 'notificationGroups'

/** The largest picture the hub takes: its own bound, pinned by a spec. A bigger file is refused before it is sent. */
export const IMAGE_MAX_BYTES: typeof ARTIFACT_MAX_BYTES = 5 * 1024 * 1024
/** The size is what the device said when the file was picked; one it could not say is judged by the hub. */
export const fileTooLarge = (size: number | null): boolean =>
  size !== null && size > IMAGE_MAX_BYTES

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
  /** Stops when `signal` aborts: a transfer is cancelled, and what the hub still finishes is `cancelled` too. */
  readonly stage: (
    groupId: string,
    picked: PickedImage,
    signal: AbortSignal,
  ) => Promise<ImageOutcome<{ readonly image: StagedImage }>>
  readonly use: (
    groupId: string,
    /** `null` frames again the original the group already has. */
    artifactId: string | null,
    crop: GroupImageCrop,
  ) => Promise<ImageOutcome<object>>
  readonly clear: (groupId: string) => Promise<ImageOutcome<object>>
}

const CANCELLED = { ok: false, reason: 'cancelled' } as const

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
    signal: AbortSignal,
  ): Promise<ImageOutcome<{ readonly image: StagedImage }>> => {
    if (caller.upload === null) return { ok: false, reason: 'failed' }
    const ticket = TicketSchema.parse(await caller.mutate(CAP, 'requestImageUpload', { groupId }))
    if (!ticket.ok) return ticket
    if (signal.aborted) return CANCELLED
    const url = caller.hubUrl(artifactReadPath(ticket.path))
    const sent = await caller.upload.uploadFile(
      file.handle,
      {
        url,
        method: 'PUT',
        headers: {
          ...caller.authHeaders(url),
          'content-type': file.mimeType ?? 'application/octet-stream',
        },
      },
      { signal },
    )
    if (!sent.ok) {
      const said = ReasonSchema.safeParse(jsonOf(sent.body))
      return { ok: false, reason: said.success ? said.data.reason : sent.failure }
    }
    return stagedOf(RowSchema.parse(jsonOf(sent.body)))
  }
  return {
    stage: async (groupId, picked, signal) => {
      try {
        if (signal.aborted) return CANCELLED
        if (picked.kind === 'file') {
          const out = await upload(groupId, picked, signal)
          return signal.aborted ? CANCELLED : out
        }
        const answer = ImportSchema.parse(
          await caller.mutate(CAP, 'importImageUrl', { groupId, url: picked.url }),
        )
        // A read the hub had begun cannot be stopped: its picture is staged, and the group never wears it.
        if (signal.aborted) return CANCELLED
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

/**
 * The picked file of a page: let go when it is forgotten, when another takes its place and when the page closes. The
 * phone keeps a copy of a picked file until then.
 */
export function useHeldFile(picked: PickedImage | null): void {
  const upload = useFileUpload()
  const handle = picked?.kind === 'file' ? picked.handle : null
  useEffect(
    () => () => {
      if (handle !== null) void upload?.release(handle)
    },
    [handle, upload],
  )
}

/** Aborted when the page that asked is gone: what it had begun stops, and its answers change nothing. */
export function usePageSignal(): () => AbortSignal {
  const life = useRef(new AbortController())
  useEffect(() => {
    if (life.current.signal.aborted) life.current = new AbortController()
    return () => life.current.abort()
  }, [])
  return useCallback(() => life.current.signal, [])
}
