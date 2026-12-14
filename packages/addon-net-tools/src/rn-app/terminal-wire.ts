/**
 * terminal-wire — the ONE module that knows the hub's session frames (planning#1247 part B): the `session`
 * frame a dial opens with, the `attached` frame of a re-attach, the explicit `close` control and the query a
 * re-attach dials with. The rest of the app speaks `WireFrame`, never JSON. Until the hub answers with a
 * `session` frame (an older hub, or part B not deployed) nothing here fires and a shell behaves as it always did.
 * On a session-aware hub a dropped socket detaches (the shell lives for `graceMs`) and `{type:'close'}` ends it;
 * with no `session` frame the socket's life is the shell's, as it always was.
 * The frames are written against the part B wire notes; a change on the server is a change to this file only.
 */
import { z } from 'zod'

const Count = z.number().int().nonnegative()

const SessionFrameSchema = z.object({
  type: z.literal('session'),
  sessionId: z.string().min(1),
  /** How long a detached shell is kept, in ms. */
  graceMs: Count,
  tailBytes: Count.optional(),
  limits: z.object({ perHost: Count, perUser: Count, hub: Count.optional() }).optional(),
})
const AttachedFrameSchema = z.object({
  type: z.literal('attached'),
  sessionId: z.string().min(1),
  replayedBytes: Count,
  /** The tail ring overflowed: the replay starts mid-stream. */
  truncated: z.boolean(),
})
const ExitFrameSchema = z.object({
  type: z.literal('exit'),
  code: z.number().int().optional(),
  signal: z.string().optional(),
})
const ErrorFrameSchema = z.object({
  type: z.literal('error'),
  reason: z.string().min(1),
  detail: z.string().optional(),
})
const FrameSchema = z.discriminatedUnion('type', [
  SessionFrameSchema,
  AttachedFrameSchema,
  ExitFrameSchema,
  ErrorFrameSchema,
])

/** What the hub limits, as it said it: shells per host and per person (and on the hub, informational). */
export interface SessionLimits {
  readonly perHost: number
  readonly perUser: number
  readonly hub: number | null
}

export type WireFrame =
  | {
      readonly kind: 'session'
      readonly sessionId: string
      readonly graceMs: number
      readonly limits: SessionLimits | null
    }
  | {
      readonly kind: 'attached'
      readonly sessionId: string
      readonly replayedBytes: number
      readonly truncated: boolean
    }
  | { readonly kind: 'exit'; readonly code: number | null; readonly signal: string | null }
  | { readonly kind: 'error'; readonly reason: string; readonly detail: string | null }

/** A hub text frame as a `WireFrame`; `null` for anything this app does not know (it is ignored). */
export function parseWireFrame(text: string): WireFrame | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  const parsed = FrameSchema.safeParse(raw)
  if (!parsed.success) return null
  const frame = parsed.data
  switch (frame.type) {
    case 'session':
      return {
        kind: 'session',
        sessionId: frame.sessionId,
        graceMs: frame.graceMs,
        limits:
          frame.limits === undefined
            ? null
            : {
                perHost: frame.limits.perHost,
                perUser: frame.limits.perUser,
                hub: frame.limits.hub ?? null,
              },
      }
    case 'attached':
      return {
        kind: 'attached',
        sessionId: frame.sessionId,
        replayedBytes: frame.replayedBytes,
        truncated: frame.truncated,
      }
    case 'exit':
      return { kind: 'exit', code: frame.code ?? null, signal: frame.signal ?? null }
    case 'error':
      return { kind: 'error', reason: frame.reason, detail: frame.detail ?? null }
  }
}

/** Where a socket goes: a new shell on a host, or an existing shell by its session id. */
export type DialTarget =
  | { readonly kind: 'new'; readonly hostId: string }
  | { readonly kind: 'attach'; readonly sessionId: string }

/** The query of a terminal dial; a re-attach names the session, never the host. */
export function dialQuery(target: DialTarget, cols: number, rows: number): string {
  const who =
    target.kind === 'new'
      ? `hostId=${encodeURIComponent(target.hostId)}`
      : `sessionId=${encodeURIComponent(target.sessionId)}`
  return `${who}&cols=${String(cols)}&rows=${String(rows)}`
}

/** The explicit end of a shell: it ends at once instead of detaching for its grace. */
export const CLOSE_FRAME = JSON.stringify({ type: 'close' })
