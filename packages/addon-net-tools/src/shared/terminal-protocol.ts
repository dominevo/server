/**
 * The Net tools terminal wire protocol (planning#1139), one WebSocket per shell:
 *
 *   wss://<hub>/addon/net-tools/terminal/?hostId=<id>[&cols=<n>&rows=<n>]
 *
 * - BINARY frames are terminal bytes, both ways (keystrokes up, output down).
 * - TEXT frames are JSON control messages:
 *     client → hub  `{ "type": "resize", "cols": n, "rows": n }`
 *     hub → client  `{ "type": "exit", "code"?: n, "signal"?: s }` the shell ended
 *                   `{ "type": "error", "reason": s, "detail"?: s }` the hub ended it
 * - A text frame the hub does not know is answered `error: bad-control` and the
 *   socket is closed. An `error` frame is always the last frame.
 * - Closing the socket ends the shell; the shell ending closes the socket.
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
])
export type TerminalClientControl = z.infer<typeof TerminalClientControlSchema>

export const TerminalServerControlSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('exit'),
    code: z.number().int().optional(),
    signal: z.string().optional(),
  }),
  z.object({ type: z.literal('error'), reason: z.string().min(1), detail: z.string().optional() }),
])
export type TerminalServerControl = z.infer<typeof TerminalServerControlSchema>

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
