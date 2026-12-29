/**
 * JSON text <-> message. A reader never throws; of what the peer sent, a refusal repeats only the
 * name of the message and the stream, so that it can be answered.
 */
import { z } from 'zod'
import { wrapMediaRun } from './header.js'
import type { HubMessage } from './hub-messages.js'
import { MEDIA_TEXT_MAX_CHARS } from './limits.js'
import { droppable, MediaCommandIdSchema, MediaStreamIdSchema } from './message-fields.js'
import type { PageMessage } from './page-messages.js'

/** `unknown-message` means "skip it": a later version sent it. */
export type MediaTextRefusalReason = 'too-large' | 'not-json' | 'unknown-message' | 'invalid'

export interface MediaTextRefused {
  readonly ok: false
  readonly reason: MediaTextRefusalReason
  /** The path of the first wrong field, when the message is known but wrong. */
  readonly field?: string
  /** The `t` that was sent, cut to what `refused.command` takes. */
  readonly command?: string
  /** Only a valid stream id. */
  readonly stream?: number
  /** The number the page gave it, when there is a valid one. */
  readonly cmd?: number
}
export interface MediaTextTaken<T> {
  readonly ok: true
  readonly value: T
}
export type MediaTextResult<T> = MediaTextTaken<T> | MediaTextRefused

const COMMAND_MAX_CHARS = 64
const NamedSchema = z.object({
  t: z.string().min(1),
  stream: droppable(MediaStreamIdSchema),
  cmd: MediaCommandIdSchema,
})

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
  const { t, stream, cmd } = named.data
  const sent = {
    command: t.slice(0, COMMAND_MAX_CHARS),
    ...(stream === undefined ? {} : { stream }),
    ...(cmd === undefined ? {} : { cmd }),
  }
  if (!names.has(t)) return { ok: false, reason: 'unknown-message', ...sent }
  const parsed = schema.safeParse(json.value)
  if (parsed.success) return { ok: true, value: parsed.data }
  const field = parsed.error.issues[0]?.path.join('.') ?? ''
  return { ok: false, reason: 'invalid', field, ...sent }
}

export const encodeMediaText = (message: HubMessage | PageMessage): string =>
  JSON.stringify(message.t === 'run' ? { ...message, run: wrapMediaRun(message.run) } : message)
