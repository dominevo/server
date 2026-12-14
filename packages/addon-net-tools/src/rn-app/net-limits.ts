/**
 * net-limits — how many shells a person may have. The numbers belong to the hub: its `session` frame names
 * them and the hub refuses past them. Until a frame has said so (a hub without sessions never does) the limits are
 * UNKNOWN, and unknown is never a number: the app gates nothing and lets the hub's own refusal speak.
 */
import type { SessionLimits } from './terminal-wire.js'

export type ShellLimits =
  | { readonly known: false }
  | ({ readonly known: true } & SessionLimits)

export const UNKNOWN_LIMITS: ShellLimits = { known: false }

export function limitsFrom(frame: SessionLimits | null | undefined): ShellLimits {
  return frame === null || frame === undefined ? UNKNOWN_LIMITS : { known: true, ...frame }
}

export type ShellAllowance =
  | { readonly ok: true }
  | { readonly ok: false; readonly scope: 'host' | 'user'; readonly max: number }

/** May one more shell be opened? `onHost` and `ofUser` count the shells already open. Unknown limits allow it. */
export function shellAllowance(
  limits: ShellLimits,
  counts: { readonly onHost: number; readonly ofUser: number },
): ShellAllowance {
  if (!limits.known) return { ok: true }
  if (counts.onHost >= limits.perHost) return { ok: false, scope: 'host', max: limits.perHost }
  if (counts.ofUser >= limits.perUser) return { ok: false, scope: 'user', max: limits.perUser }
  return { ok: true }
}
