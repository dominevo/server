/**
 * read-model — what one hub read is, as the screens see it, pure. Three states that never fold into each
 * other: `pending` (no answer yet: a skeleton), `error` (the hub did not answer, has no such method, or
 * answered something else: an error with Retry) and `ready` (an answer, which may itself be empty).
 */
import type { Parser } from './parse.js'

/** `failed`: the call threw. `unavailable`: this hub has no such method. `malformed`: not the expected shape. */
export type ReadFailure = 'failed' | 'unavailable' | 'malformed'

export type ReadState<T> =
  | { readonly status: 'pending' }
  | { readonly status: 'error'; readonly reason: ReadFailure; readonly detail: string }
  /** `staleDetail`: a later refresh failed, and this is the last answer that arrived. */
  | { readonly status: 'ready'; readonly data: T; readonly staleDetail: string | null }

/** The slice of a query the model reads. */
export interface ReadSnapshot {
  readonly status: 'pending' | 'error' | 'success'
  readonly data: unknown
  readonly error: { readonly message: string } | null
}

export const PENDING: ReadState<never> = { status: 'pending' }

export function readStateOf<T>(snapshot: ReadSnapshot, parse: Parser<T>): ReadState<T> {
  const detail = snapshot.error?.message ?? ''
  // A refresh that fails keeps the last answer on screen, marked stale: a hiccup is not "nothing there".
  if (snapshot.data !== undefined && snapshot.data !== null) {
    const parsed = parse(snapshot.data)
    if (parsed !== null) {
      return {
        status: 'ready',
        data: parsed,
        staleDetail: snapshot.status === 'error' ? detail : null,
      }
    }
    return { status: 'error', reason: 'malformed', detail: '' }
  }
  if (snapshot.status === 'pending') return PENDING
  if (snapshot.status === 'error') return { status: 'error', reason: 'failed', detail }
  // Answered, with nothing: the kit's `null` for a cap or method this hub does not have.
  return { status: 'error', reason: 'unavailable', detail: '' }
}

/** The data of an answered read, else `null`: for a model that takes "not known" as an input. */
export function known<T>(state: ReadState<T>): T | null {
  return state.status === 'ready' ? state.data : null
}
