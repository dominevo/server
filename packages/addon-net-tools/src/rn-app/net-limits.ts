/**
 * net-limits — how many shells a person may have. The numbers belong to the hub: its `session` frame names them
 * and the hub refuses past them. The app shows what the hub said and, before the first answer (or on an older hub),
 * the static defaults; it never decides a limit on its own, only avoids a dial the hub would certainly refuse.
 */
import type { SessionLimits } from './terminal-wire.js'

/** The hub's defaults, used until a `session` frame says otherwise. */
export const STATIC_LIMITS: SessionLimits = { perHost: 3, perUser: 4, hub: null }

export interface ShellLimits extends SessionLimits {
  /** Where the numbers came from: the hub's own frame, or the static defaults. */
  readonly source: 'hub' | 'static'
}

export function limitsFrom(frame: SessionLimits | null | undefined): ShellLimits {
  return frame === null || frame === undefined
    ? { ...STATIC_LIMITS, source: 'static' }
    : { ...frame, source: 'hub' }
}

export type ShellAllowance =
  | { readonly ok: true }
  | { readonly ok: false; readonly scope: 'host' | 'user' }

/** May one more shell be opened? `onHost` and `ofUser` count the shells already open. */
export function shellAllowance(
  limits: ShellLimits,
  counts: { readonly onHost: number; readonly ofUser: number },
): ShellAllowance {
  if (counts.onHost >= limits.perHost) return { ok: false, scope: 'host' }
  if (counts.ofUser >= limits.perUser) return { ok: false, scope: 'user' }
  return { ok: true }
}
