/**
 * The Net tools terminal wire protocol (planning#1139), one WebSocket per shell:
 *
 *   wss://<hub>/addon/net-tools/terminal/?hostId=<id>[&cols=<n>&rows=<n>]       a new shell
 *   wss://<hub>/addon/net-tools/terminal/?sessionId=<id>[&cols=<n>&rows=<n>]    re-attach
 *
 * - BINARY frames are terminal bytes, both ways (keystrokes up, output down).
 * - TEXT frames are JSON control messages:
 *     client → hub  `{ "type": "resize", "cols": n, "rows": n }`
 *                   `{ "type": "close" }` end the shell at once (any other close DETACHES it)
 *     hub → client  `{ "type": "session", sessionId, graceMs, tailBytes, limits }` first frame of a new shell
 *                   `{ "type": "attached", sessionId, replayedBytes, truncated }` after the tail of a re-attach
 *     hub → client  `{ "type": "exit", "code"?: n, "signal"?: s }` the shell ended
 *                   `{ "type": "error", "reason": s, "detail"?: s }` the hub ended it
 * - A text frame the hub does not know is answered `error: bad-control` and the
 *   socket is closed. An `error` frame is always the last frame.
 * - A socket that closes WITHOUT a `close` control detaches the shell: the hub holds it for
 *   `graceMs`, keeps its last `tailBytes` of output, and a re-attach replays them as binary frames
 *   before `attached`. A refusal is `error` then close: `session-gone`, `session-not-yours`,
 *   `too-many-terminals-host`, `too-many-terminals-user`, `too-many-terminals`, `taken-over` (to the socket a new attach replaced).
 * - The shell ending closes the socket; one that ended while detached is held until its tail was
 *   replayed once, then `exit` follows the tail.
 *
 * Who may open one is the hub gate (`access: 'admin'`), not this protocol.
 */
import { z } from 'zod'

export const TERMINAL_PREFIX = 'terminal'
export const TERMINAL_DEFAULT_COLS = 80
export const TERMINAL_DEFAULT_ROWS = 24
export const TERMINAL_MAX_DIMENSION = 1000

const Dimension = z.number().int().min(1).max(TERMINAL_MAX_DIMENSION)

export const TerminalClientControlSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('resize'), cols: Dimension, rows: Dimension }),
  z.object({ type: z.literal('close') }),
])
export type TerminalClientControl = z.infer<typeof TerminalClientControlSchema>

export const TerminalLimitsSchema = z.object({
  perHost: z.number().int().positive(),
  perUser: z.number().int().positive(),
  hub: z.number().int().positive(),
})

export const TerminalSessionFrameSchema = z.object({
  type: z.literal('session'),
  sessionId: z.string().min(1),
  graceMs: z.number().int().positive(),
  tailBytes: z.number().int().positive(),
  limits: TerminalLimitsSchema,
})
export type TerminalSessionFrame = z.infer<typeof TerminalSessionFrameSchema>

export const TerminalAttachedFrameSchema = z.object({
  type: z.literal('attached'),
  sessionId: z.string().min(1),
  replayedBytes: z.number().int().nonnegative(),
  truncated: z.boolean(),
})
export type TerminalAttachedFrame = z.infer<typeof TerminalAttachedFrameSchema>

export const TerminalServerControlSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('exit'),
    code: z.number().int().optional(),
    signal: z.string().optional(),
  }),
  z.object({
    type: z.literal('error'),
    reason: z.string().min(1),
    detail: z.string().optional(),
  }),
])
export type TerminalServerControl = z.infer<typeof TerminalServerControlSchema>

/** Every text frame the hub sends: the shell's own (exit, error) and the session ones. */
export const TerminalHubFrameSchema = z.discriminatedUnion('type', [
  TerminalSessionFrameSchema,
  TerminalAttachedFrameSchema,
  ...TerminalServerControlSchema.options,
])
export type TerminalHubFrame = z.infer<typeof TerminalHubFrameSchema>

/** Parse a text frame from the client; `null` for anything that is not a known control. */
export function parseClientControl(text: string): TerminalClientControl | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  const parsed = TerminalClientControlSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}
