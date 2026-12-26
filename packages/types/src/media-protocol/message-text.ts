/** JSON text <-> message. A reader never throws and never repeats a value the peer sent. */
import { z } from 'zod'
import type { HubMessage } from './hub-messages.js'
import { MEDIA_TEXT_MAX_CHARS } from './limits.js'
import type { PageMessage } from './page-messages.js'

/** `unknown-message` means "skip it": a later version sent it. */
export type MediaTextRefusalReason = 'too-large' | 'not-json' | 'unknown-message' | 'invalid'

export interface MediaTextRefused {
  readonly ok: false
  readonly reason: MediaTextRefusalReason
  /** The path of the first wrong field, when the message is known but wrong. */
  readonly field?: string
}
export interface MediaTextTaken<T> {
  readonly ok: true
  readonly value: T
}
export type MediaTextResult<T> = MediaTextTaken<T> | MediaTextRefused

const NamedSchema = z.object({ t: z.string() })

function parseJson(text: string): MediaTextResult<unknown> {
  try {
    const value: unknown = JSON.parse(text)
    return { ok: true, value }
  } catch {
    return { ok: false, reason: 'not-json' }
  }
}

export function decodeMediaText<T>(
  text: string,
  schema: z.ZodType<T>,
  names: ReadonlySet<string>,
): MediaTextResult<T> {
  if (text.length > MEDIA_TEXT_MAX_CHARS) return { ok: false, reason: 'too-large' }
  const json = parseJson(text)
  if (!json.ok) return json
  const named = NamedSchema.safeParse(json.value)
  if (!named.success) return { ok: false, reason: 'invalid', field: 't' }
  if (!names.has(named.data.t)) return { ok: false, reason: 'unknown-message' }
  const parsed = schema.safeParse(json.value)
  if (parsed.success) return { ok: true, value: parsed.data }
  return { ok: false, reason: 'invalid', field: parsed.error.issues[0]?.path.join('.') ?? '' }
}

export const encodeMediaText = (message: HubMessage | PageMessage): string =>
  JSON.stringify(message)
