/**
 * edit-wire — the two calls of the editor: open a text to edit, and save it. A save is never "failed" when that is
 * not known: a lost link, the app's own time limit and the hub's `outcome-unknown` all say that the file may have
 * been written.
 */
import { z } from 'zod'
import { bodyText, callPlane, type ByteAnswer, type ByteHttpDeps } from './byte-http.js'
import { READ_TIMEOUT_MS, SAVE_TIMEOUT_MS } from './file-limits.js'
import { planePath, reasonOfBody, type ShareFileAddress } from './net-transfer.js'

export interface NamedRefusal {
  readonly kind: 'refused'
  readonly reason: string
  /** What the machine said, or `null`. */
  readonly detail: string | null
}

const EditTextSchema = z.object({
  kind: z.literal('text'),
  name: z.string(),
  text: z.string(),
  sha256: z.string().min(1),
  size: z.number(),
  modifiedAt: z.number().nullable(),
  write: z.enum(['yes', 'read-only', 'denied', 'unknown']).catch('unknown'),
})
export type EditText = z.infer<typeof EditTextSchema>
export type EditOpened = EditText | NamedRefusal

/** Who may no longer read the file; `someone` for a value this app does not know. */
export type LostAccess = 'owner' | 'group' | 'owner-and-group' | 'someone'
export const LostAccessSchema = z
  .string()
  .nullish()
  .catch('someone')
  .transform((value): LostAccess | null => {
    if (value === undefined || value === null) return null
    return value === 'owner' || value === 'group' || value === 'owner-and-group' ? value : 'someone'
  })

const SavedSchema = z.object({
  kind: z.literal('saved'),
  path: z.string().min(1),
  name: z.string().min(1),
  sha256: z.string().min(1),
  size: z.number(),
  modifiedAt: z.number().nullable(),
  lostAccess: LostAccessSchema,
  leftover: z.string().nullable().default(null),
})
export type SavedFile = z.infer<typeof SavedSchema>

const CurrentSchema = z.object({
  /** `null`: the file is now over the edit limit. */
  sha256: z.string().nullable(),
  size: z.number(),
  modifiedAt: z.number().nullable(),
})
export type CurrentFile = z.infer<typeof CurrentSchema>

const ChangedSchema = z.object({ kind: z.literal('changed'), current: CurrentSchema.nullable() })

export type SaveAnswer =
  | SavedFile
  | z.infer<typeof ChangedSchema>
  | NamedRefusal
  /** The file may or may not have been written. */
  | { readonly kind: 'unknown'; readonly detail: string | null }

/** `replace` writes only over the content whose hash is `expect`. */
export type SaveMode =
  | { readonly mode: 'replace'; readonly expect: string }
  | { readonly mode: 'copy' }
  | { readonly mode: 'create' }

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const DetailSchema = z.object({ detail: z.string() })

function refusalOf(answer: ByteAnswer): NamedRefusal {
  const text = bodyText(answer)
  const detail = DetailSchema.safeParse(jsonOf(text))
  return {
    kind: 'refused',
    reason: reasonOfBody(answer.status, text),
    detail: detail.success ? detail.data.detail : null,
  }
}

const isOk = (status: number): boolean => status >= 200 && status < 300

/** Opens a text to edit. A broken link rejects; a refusal is an answer. */
export async function openEdit(
  deps: ByteHttpDeps,
  address: ShareFileAddress,
  signal?: AbortSignal,
): Promise<EditOpened> {
  const answer = await callPlane(deps, {
    method: 'GET',
    path: planePath('edit', address),
    timeoutMs: READ_TIMEOUT_MS,
    ...(signal === undefined ? {} : { signal }),
  })
  if (!isOk(answer.status)) return refusalOf(answer)
  const parsed = EditTextSchema.safeParse(jsonOf(bodyText(answer)))
  return parsed.success ? parsed.data : { kind: 'refused', reason: 'failed', detail: null }
}

/** What an answer to a save says. A gateway's own error names no reason: the hub may have written the file. */
export function readSaveAnswer(answer: ByteAnswer): SaveAnswer {
  const body = jsonOf(bodyText(answer))
  if (isOk(answer.status)) {
    const saved = SavedSchema.safeParse(body)
    return saved.success ? saved.data : { kind: 'unknown', detail: null }
  }
  const changed = ChangedSchema.safeParse(body)
  if (changed.success) return changed.data
  const refused = refusalOf(answer)
  const unnamed = refused.reason === `http-${String(answer.status)}`
  return refused.reason === 'outcome-unknown' || (unnamed && answer.status >= 500)
    ? { kind: 'unknown', detail: refused.detail }
    : refused
}

export function savePath(address: ShareFileAddress, mode: SaveMode): string {
  const expect = mode.mode === 'replace' ? `&expect=${encodeURIComponent(mode.expect)}` : ''
  return `${planePath('edit', address)}&mode=${mode.mode}${expect}`
}

/** Saves the whole text. Never rejects: no answer is `unknown`. */
export async function saveEdit(
  deps: ByteHttpDeps,
  address: ShareFileAddress,
  text: string,
  mode: SaveMode,
): Promise<SaveAnswer> {
  try {
    return readSaveAnswer(
      await callPlane(deps, {
        method: 'PUT',
        path: savePath(address, mode),
        // The hub hands on no body of any other type.
        headers: { 'content-type': 'application/octet-stream' },
        body: text,
        timeoutMs: SAVE_TIMEOUT_MS,
      }),
    )
  } catch {
    // Whatever went wrong, the request may have left.
    return { kind: 'unknown', detail: null }
  }
}
