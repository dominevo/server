/**
 * The sources of a media player (planning#460, planning#1354): ONE set of
 * named entries the operator declares — a channel, an app, an input. `kind` is
 * what the source IS to a consumer (a picker's icon, an exporter's input type);
 * HOW it is reached is the provider's own business and never leaves it:
 *
 *  - `binding`: the SAME cap action a base key carries (`RemoteBinding`): the
 *    provider's own select on the native device, or an infrared send.
 *  - `number`: a channel's number, typed through the base digit roles, each of
 *    which already resolves to the API or to an infrared code.
 *
 * One of the two is required. The name and the number resolve to the SAME
 * declared source; a number no channel declares is refused, never guessed.
 */
import { z } from 'zod'
import { RemoteBindingSchema } from './remote-binding.js'

export const MEDIA_SOURCE_KINDS = ['channel', 'app', 'input'] as const
export const MediaSourceKindSchema = z.enum(MEDIA_SOURCE_KINDS)
export type MediaSourceKind = z.infer<typeof MediaSourceKindSchema>

export const MAX_REMOTE_SOURCES = 200
export const MAX_REMOTE_CHANNEL_DIGITS = 6

const REMOTE_SOURCE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/
const CHANNEL_NUMBER_RE = new RegExp(`^[0-9]{1,${MAX_REMOTE_CHANNEL_DIGITS}}$`)

export const RemoteSourceSchema = z
  .object({
    /** A lowercase slug, stable across renames. */
    id: z.string().regex(REMOTE_SOURCE_ID_RE, { message: 'a lowercase slug' }),
    /** What the operator calls it, and what a voice command or a picker names. */
    name: z.string().trim().min(1).max(60),
    kind: MediaSourceKindSchema,
    /** A channel's number: up to 6 digits, typed through the base digit roles. */
    number: z.string().regex(CHANNEL_NUMBER_RE, { message: 'up to 6 digits' }).optional(),
    /** The cap action that reaches this source; absent = the channel `number` is typed. */
    binding: RemoteBindingSchema.optional(),
  })
  .superRefine((source, ctx) => {
    if (source.number !== undefined && source.kind !== 'channel') {
      ctx.addIssue({
        code: 'custom',
        message: 'only a channel has a number',
        path: ['number'],
      })
    }
    if (source.number === undefined && source.binding === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'a source needs a binding or a channel number',
        path: ['binding'],
      })
    }
  })
export type RemoteSource = z.infer<typeof RemoteSourceSchema>

/** The `stepDelayMs` bounds: a property of the television's receiver, not a repeat count. */
export const REMOTE_STEP_DELAY_DEFAULT_MS = 500
export const REMOTE_STEP_DELAY_MIN_MS = 100
export const REMOTE_STEP_DELAY_MAX_MS = 3000

/**
 * The roles typed to reach a source with no binding: its channel number's
 * `digit_N` roles. A source with a binding presses no role.
 */
export function remoteSourceDigitRoles(source: RemoteSource): readonly string[] {
  if (source.binding !== undefined || source.number === undefined) return []
  return Array.from(source.number, (digit) => `digit_${digit}`)
}

function same(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

/** The `channel` source that declares this number, or null. */
export function findChannelSource(
  sources: readonly RemoteSource[],
  number: string,
): RemoteSource | null {
  const wanted = number.trim()
  for (const source of sources) {
    if (source.kind === 'channel' && source.number === wanted) return source
  }
  return null
}

/**
 * The declared source a name, an id or a channel number points at. The name and
 * the number reach the same source; nothing else is guessed.
 */
export function resolveRemoteSource(
  sources: readonly RemoteSource[],
  query: string,
): RemoteSource | null {
  const byName = sources.find((source) => same(source.name, query))
  if (byName !== undefined) return byName
  const byId = sources.find((source) => source.id === query.trim())
  if (byId !== undefined) return byId
  return findChannelSource(sources, query)
}

/**
 * A player's OWN source names as published sources: a driver that knows no
 * better reports each as an `input`.
 */
export function nativeInputSources(
  names: readonly string[],
): { name: string; kind: MediaSourceKind }[] {
  return names.map((name) => ({ name, kind: 'input' }))
}
