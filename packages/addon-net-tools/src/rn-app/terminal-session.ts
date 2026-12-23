/**
 * terminal-session — the life of ONE shell against the hub's session frames, pure. A state and an event give
 * a new state and the one thing the screen must do next (an effect). The rules, from the hub's wire:
 *
 *  - the first `session` frame gives the shell its id, its grace and the limits; without it (an older hub) the
 *    shell behaves as it always did: a close is a plain close and Reconnect opens a new shell;
 *  - a close WITHOUT an `exit` frame is a drop: the shell re-attaches by its id, bounded by the grace and by a
 *    few attempts; a close WITH one is an exit, shown as "Shell exited" with "New shell";
 *  - `session-gone` / `session-not-yours` end the view ("Session ended") and the app never starts a shell by
 *    itself; `taken-over` waits for "Take back".
 */
import type { SessionLimits, WireFrame } from './terminal-wire.js'

export type ShellPhase =
  | 'connecting'
  | 'open'
  | 'ended'
  | 'gone'
  | 'taken-over'
  | 'refused'
  | 'closed'

export interface ShellState {
  readonly phase: ShellPhase
  readonly sessionId: string | null
  /** A `session` frame was seen: this hub keeps shells for a grace. */
  readonly sessionAware: boolean
  readonly graceMs: number
  readonly limits: SessionLimits | null
  /** The dial in flight is a re-attach. */
  readonly attaching: boolean
  /** When the socket first dropped in the current run of re-attaches. */
  readonly droppedAt: number | null
  readonly attempts: number
  /** The replayed tail started mid-stream. */
  readonly truncated: boolean
  readonly exit: { readonly code: number | null; readonly signal: string | null } | null
  readonly reason: string | null
  readonly detail: string | null
  /** The socket had opened when it closed (a plain close of an older hub). */
  readonly opened: boolean
}

export type ShellEvent =
  | { readonly type: 'dial'; readonly attach: boolean }
  | { readonly type: 'open' }
  | { readonly type: 'frame'; readonly frame: WireFrame }
  | { readonly type: 'closed'; readonly now: number }
  | { readonly type: 'new-shell' }
  | { readonly type: 'take-back' }
  | { readonly type: 'reconnect' }

export type ShellEffect =
  | { readonly kind: 'none' }
  | { readonly kind: 'dial-new' }
  | { readonly kind: 'dial-attach'; readonly sessionId: string; readonly delayMs: number }

export interface ShellStep {
  readonly state: ShellState
  readonly effect: ShellEffect
}

/** Failed re-attaches in a row before the app stops and offers Reconnect. */
export const MAX_REATTACH_ATTEMPTS = 6
const NONE: ShellEffect = { kind: 'none' }

export function retryDelayMs(attempt: number): number {
  return Math.min(1_000 * 2 ** Math.max(0, attempt - 1), 8_000)
}

export function initialShell(): ShellState {
  return {
    phase: 'connecting',
    sessionId: null,
    sessionAware: false,
    graceMs: 0,
    limits: null,
    attaching: false,
    droppedAt: null,
    attempts: 0,
    truncated: false,
    exit: null,
    reason: null,
    detail: null,
    opened: false,
  }
}

function fresh(state: ShellState): ShellState {
  // A new shell keeps what the hub told about limits and nothing else.
  return { ...initialShell(), limits: state.limits }
}

function attachStep(state: ShellState, sessionId: string, delayMs: number): ShellStep {
  return {
    state: { ...state, phase: 'connecting', attaching: true, reason: null, detail: null },
    effect: { kind: 'dial-attach', sessionId, delayMs },
  }
}

function onFrame(state: ShellState, frame: WireFrame): ShellStep {
  switch (frame.kind) {
    case 'session':
      return {
        state: {
          ...state,
          sessionId: frame.sessionId,
          sessionAware: true,
          graceMs: frame.graceMs,
          limits: frame.limits ?? state.limits,
          attempts: 0,
          droppedAt: null,
        },
        effect: NONE,
      }
    case 'attached':
      return {
        state: {
          ...state,
          phase: 'open',
          sessionId: frame.sessionId,
          sessionAware: true,
          attempts: 0,
          droppedAt: null,
          attaching: false,
          truncated: frame.truncated,
        },
        effect: NONE,
      }
    case 'exit':
      return {
        state: {
          ...state,
          phase: 'ended',
          sessionId: null,
          attaching: false,
          exit: { code: frame.code, signal: frame.signal },
        },
        effect: NONE,
      }
    case 'error': {
      const base = { ...state, attaching: false, reason: frame.reason, detail: frame.detail }
      if (frame.reason === 'session-gone' || frame.reason === 'session-not-yours')
        return { state: { ...base, phase: 'gone', sessionId: null }, effect: NONE }
      if (frame.reason === 'taken-over')
        return { state: { ...base, phase: 'taken-over' }, effect: NONE }
      // Any other error frame is the hub ENDING the shell (a violation, a bad control, its owner closing it): nothing to re-attach.
      return { state: { ...base, phase: 'refused', sessionId: null }, effect: NONE }
    }
  }
}

function onClosed(state: ShellState, now: number): ShellStep {
  // An exit / error frame was the answer; the close that follows it adds nothing.
  if (state.phase !== 'connecting' && state.phase !== 'open') return { state, effect: NONE }
  if (state.sessionId === null) {
    // No session frame (an older hub), or the dial never got one: today's plain close.
    return {
      state: { ...state, phase: 'closed', opened: state.phase === 'open', attaching: false },
      effect: NONE,
    }
  }
  const droppedAt = state.droppedAt ?? now
  if (now >= droppedAt + state.graceMs)
    return { state: { ...state, phase: 'gone', sessionId: null, attaching: false }, effect: NONE }
  const attempts = state.attempts + 1
  if (attempts > MAX_REATTACH_ATTEMPTS)
    return {
      state: { ...state, phase: 'closed', opened: true, attaching: false, droppedAt, attempts },
      effect: NONE,
    }
  return attachStep({ ...state, droppedAt, attempts }, state.sessionId, retryDelayMs(attempts))
}

export function stepShell(state: ShellState, event: ShellEvent): ShellStep {
  switch (event.type) {
    case 'dial':
      return {
        state: { ...state, phase: 'connecting', attaching: event.attach, truncated: false },
        effect: NONE,
      }
    case 'open':
      return { state: { ...state, phase: 'open', opened: true }, effect: NONE }
    case 'frame':
      return onFrame(state, event.frame)
    case 'closed':
      return onClosed(state, event.now)
    case 'new-shell':
      return {
        state: fresh(state),
        effect: { kind: 'dial-new' },
      }
    case 'take-back':
      return state.sessionId === null
        ? { state, effect: NONE }
        : attachStep(state, state.sessionId, 0)
    case 'reconnect':
      return state.sessionId === null
        ? { state: fresh(state), effect: { kind: 'dial-new' } }
        : attachStep({ ...state, attempts: 0, droppedAt: null }, state.sessionId, 0)
  }
}

/** What the device kept about one shell between launches. */
export interface SavedShell {
  readonly sessionId: string | null
  readonly graceMs: number | null
  readonly lastSeenAt: number | null
  /** How the shell last ended, until the person pressed New shell. */
  readonly end: 'exited' | 'gone' | null
}

/** The first step of a shell that was open before: re-attach within the grace, else say it ended. Never a silent new shell. */
export function restoreShell(saved: SavedShell | null, now: number): ShellStep {
  if (saved === null) return { state: initialShell(), effect: { kind: 'dial-new' } }
  if (saved.end !== null)
    return {
      state: {
        ...initialShell(),
        phase: saved.end === 'exited' ? 'ended' : 'gone',
        sessionAware: true,
      },
      effect: NONE,
    }
  if (saved.sessionId === null) return { state: initialShell(), effect: { kind: 'dial-new' } }
  const grace = saved.graceMs ?? 0
  const seen = saved.lastSeenAt ?? 0
  const base: ShellState = {
    ...initialShell(),
    sessionId: saved.sessionId,
    sessionAware: true,
    graceMs: grace,
  }
  if (now - seen > grace)
    return { state: { ...base, phase: 'gone', sessionId: null }, effect: NONE }
  return attachStep(base, saved.sessionId, 0)
}

/** What leaving a shell's view does to the hub's shell: `end` kills it, `detach` leaves it for a re-attach. */
export type ReleaseAction = 'end' | 'detach'

/**
 * Decide what an unmounting terminal view does. A shell the person closed on purpose (`endRequests`) is ended;
 * a view that owns no re-attach (`endsOnUnmount`, the single-host page, which has no shell strip to return to)
 * also ends it, or a session-aware hub would keep an orphan counted against its limits. Everything else detaches.
 * Consumes the request.
 */
export function releaseAction(
  endRequests: Set<string>,
  shellId: string,
  endsOnUnmount: boolean,
): ReleaseAction {
  const requested = endRequests.delete(shellId)
  return requested || endsOnUnmount ? 'end' : 'detach'
}

/** The socket events the terminal client reports, as the machine's events: the one wiring `onEvent` → `dispatch`. */
export function shellEventOf(
  event:
    | { readonly type: 'open' }
    | { readonly type: 'frame'; readonly frame: WireFrame }
    | { readonly type: 'closed'; readonly now: number },
): ShellEvent {
  if (event.type === 'open') return { type: 'open' }
  if (event.type === 'frame') return { type: 'frame', frame: event.frame }
  return { type: 'closed', now: event.now }
}
