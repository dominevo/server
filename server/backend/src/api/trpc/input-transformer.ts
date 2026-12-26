/**
 * How the hub reads the input of a tRPC call, on the socket and over HTTP alike.
 *
 * superjson notes in `meta.referentialEqualities` which places of an input held the same object, and
 * its own reader puts the sharing back. Nothing here needs that identity, so it is never put
 * back. The default serializer of our clients writes every copy in full: the values are all there. A
 * sender that left a copy out (a `null` where the object should be) is refused, never read as a `null`.
 *
 * The types noted in `meta.values` are applied, once `input-type-notes.ts` has found that each one
 * fits what the message holds.
 *
 * Refused means MARKED here and answered with a BAD_REQUEST by {@link readableInputOf}. A throw
 * would not do: the socket adapter answers it without an id, so no caller would know it was theirs.
 *
 * The output side is superjson's own.
 */
import superjson, { type SuperJSONResult } from 'superjson'
import { childOf, isPlainRecord, keysOf } from './input-note-paths.js'
import { typeNotesAreReadable } from './input-type-notes.js'
import { trpcUserError } from './user-error.js'

/** Copies one input may note. */
export const MAX_SHARED_PATHS = 20_000

type RefusalReason = 'unreadable' | 'copy-left-out'

/** A symbol: no message can write one, and the spread the adapter does for `lastEventId` keeps it. */
const REFUSED: unique symbol = Symbol('refused-input')

interface RefusedInput {
  readonly [REFUSED]: RefusalReason
}

function isRefused(input: unknown): input is RefusedInput {
  return typeof input === 'object' && input !== null && REFUSED in input
}

/** What is wrong with one noted path. Own keys only: `constructor` is on every object. */
function pathProblem(json: unknown, path: unknown, legacy: boolean): RefusalReason | null {
  const keys = typeof path === 'string' ? keysOf(path, legacy) : null
  if (keys === null) return 'unreadable'
  let at: unknown = json
  for (const key of keys) {
    if (at === null) return 'copy-left-out'
    at = childOf(at, key)
    if (at === undefined) return 'unreadable'
  }
  return at === null ? 'copy-left-out' : null
}

/**
 * Every path the note holds, or `null` when it does not have superjson's shape:
 * `{ first: copies }`, `[copies of the root]`, or both as `[copies of the root, { first: copies }]`.
 */
function* notedPaths(note: unknown): Generator<unknown, boolean> {
  const [ofRoot, ofOthers] = Array.isArray(note) ? note : [[], note]
  if (!Array.isArray(ofRoot)) return false
  yield* ofRoot
  if (Array.isArray(note) && ofOthers === undefined) return true
  if (!isPlainRecord(ofOthers)) return false
  for (const first of Object.keys(ofOthers)) {
    yield first
    const copies = ofOthers[first]
    if (!Array.isArray(copies)) return false
    yield* copies
  }
  return true
}

function sharedProblem(json: unknown, note: unknown, legacy: boolean): RefusalReason | null {
  const paths = notedPaths(note)
  for (let seen = 0; seen <= MAX_SHARED_PATHS; seen += 1) {
    const next = paths.next()
    if (next.done === true) return next.value ? null : 'unreadable'
    const problem = pathProblem(json, next.value, legacy)
    if (problem !== null) return problem
  }
  return 'unreadable'
}

function decode({ json, meta }: SuperJSONResult): unknown {
  if (!meta) return superjson.deserialize({ json })
  const { v, values } = meta
  const legacy = (v ?? 0) < 1
  const shared: unknown = meta.referentialEqualities
  const problem = shared === undefined ? null : sharedProblem(json, shared, legacy)
  if (problem !== null) return { [REFUSED]: problem }
  if (values === undefined) return superjson.deserialize({ json })
  if (!typeNotesAreReadable(json, values, legacy)) return { [REFUSED]: 'unreadable' }
  return superjson.deserialize({ json, meta: { v, values } })
}

export const inputTransformer = {
  input: {
    serialize: superjson.serialize,
    deserialize: (raw: SuperJSONResult): unknown => {
      try {
        return decode(raw)
      } catch {
        // Not lost: the call is answered, and logged, as a BAD_REQUEST.
        return { [REFUSED]: 'unreadable' }
      }
    },
  },
  output: { serialize: superjson.serialize, deserialize: superjson.deserialize },
}

/** The input a procedure may look at; throws the BAD_REQUEST of one that was refused. */
export function readableInputOf(input: unknown): unknown {
  if (!isRefused(input)) return input
  if (input[REFUSED] === 'copy-left-out') {
    throw trpcUserError(
      'BAD_REQUEST',
      'request.copy-left-out',
      undefined,
      'The request refers to a value it does not write in full. Send every copy.',
    )
  }
  throw trpcUserError(
    'BAD_REQUEST',
    'request.unreadable',
    undefined,
    'The request could not be read',
  )
}
