/**
 * The pure half of the "who operated this lock" pickers (planning#1234): the
 * observed principals of the selected locks folded into pick-able candidates, and
 * the edits a pick makes to a `NcLockUserMatch[]`. Shared by the notification rule
 * editor and the automation trigger row, so both write the very same match.
 */
import type { DevicePrincipalMethod, LockPrincipalSummary, NcLockUserMatch } from '@dominevo/types'

/** One principal the lock has been seen to name, on one lock. */
export interface LockUserCandidate {
  readonly key: string
  readonly deviceId: number
  readonly name: string | null
  readonly userRef: string | null
  readonly method: DevicePrincipalMethod
  readonly lastAt: number
  /** The match a pick of this candidate stores. */
  readonly match: NcLockUserMatch
}

/** What the observed-principals read says; an unanswered read is never "empty". */
export type LockCandidatesState =
  | { readonly status: 'idle' }
  | { readonly status: 'pending' }
  | { readonly status: 'error' }
  | {
      readonly status: 'ready'
      readonly candidates: readonly LockUserCandidate[]
      /** False when the ledger scan stopped at its bound: older users may exist. */
      readonly complete: boolean
      /** Some locks answered and others failed: the candidates are partial. */
      readonly someFailed: boolean
    }

export interface LockPrincipalRead {
  readonly deviceId: number
  readonly isPending: boolean
  readonly isError: boolean
  readonly data:
    | {
        readonly principals: readonly LockPrincipalSummary[]
        readonly complete: boolean
      }
    | undefined
}

/** A user is picked by name (the key every provider shares); only a nameless slot is picked by its slot. */
export function candidateOf(
  deviceId: number,
  summary: LockPrincipalSummary,
): LockUserCandidate | null {
  const name = summary.name !== null && summary.name.trim().length > 0 ? summary.name.trim() : null
  if (name !== null) {
    return {
      key: `name:${name.toLowerCase()}`,
      deviceId,
      name,
      userRef: summary.userRef,
      method: summary.method,
      lastAt: summary.lastAt,
      match: { name },
    }
  }
  if (summary.userRef === null) return null
  return {
    key: `ref:${deviceId}:${summary.userRef}`,
    deviceId,
    name: null,
    userRef: summary.userRef,
    method: summary.method,
    lastAt: summary.lastAt,
    match: { ref: { deviceId, userRef: summary.userRef } },
  }
}

/** The reads of every selected lock as one state: one pending read keeps it pending; an error only when EVERY read failed. */
export function lockCandidatesState(reads: readonly LockPrincipalRead[]): LockCandidatesState {
  if (reads.length === 0) return { status: 'idle' }
  if (reads.some((read) => read.isPending)) return { status: 'pending' }
  const answered = reads.filter((read) => !read.isError && read.data !== undefined)
  if (answered.length === 0) return { status: 'error' }
  const someFailed = answered.length < reads.length
  const byKey = new Map<string, LockUserCandidate>()
  let complete = true
  for (const read of answered) {
    if (read.data === undefined) continue
    if (!read.data.complete) complete = false
    for (const summary of read.data.principals) {
      const candidate = candidateOf(read.deviceId, summary)
      if (candidate === null) continue
      const known = byKey.get(candidate.key)
      if (known === undefined || known.lastAt < candidate.lastAt)
        byKey.set(candidate.key, candidate)
    }
  }
  const candidates = [...byKey.values()].sort((a, b) => b.lastAt - a.lastAt)
  return { status: 'ready', candidates, complete, someFailed }
}

/** The stable identity of a stored match, to compare and to remove by. */
export function userMatchKey(match: NcLockUserMatch): string {
  if (match.name !== undefined) return `name:${match.name.trim().toLowerCase()}`
  if (match.ref !== undefined) return `ref:${match.ref.deviceId}:${match.ref.userRef}`
  return ''
}

/** Adds the match, or removes it when it is already there. */
export function toggleUserMatch(
  value: readonly NcLockUserMatch[],
  match: NcLockUserMatch,
): readonly NcLockUserMatch[] {
  const key = userMatchKey(match)
  return value.some((v) => userMatchKey(v) === key)
    ? value.filter((v) => userMatchKey(v) !== key)
    : [...value, match]
}

/** A typed name; blank adds nothing, a name already present adds nothing. */
export function addFreeUserName(
  value: readonly NcLockUserMatch[],
  raw: string,
): readonly NcLockUserMatch[] {
  const name = raw.trim()
  if (name.length === 0) return value
  const key = userMatchKey({ name })
  if (value.some((v) => userMatchKey(v) === key)) return value
  return [...value, { name }]
}

/** The method set with `method` toggled, in the catalogue's order. */
export function toggleMethod(
  order: readonly DevicePrincipalMethod[],
  value: readonly DevicePrincipalMethod[],
  method: DevicePrincipalMethod,
): readonly DevicePrincipalMethod[] {
  const next = new Set(value)
  if (next.has(method)) next.delete(method)
  else next.add(method)
  return order.filter((m) => next.has(m))
}
