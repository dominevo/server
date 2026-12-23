/**
 * terminal-wire — the ONE module that turns the hub's text frames (`TerminalHubFrameSchema`, shared with the hub)
 * into the app's `WireFrame`, and owns the explicit `close` control and the query a re-attach dials with. The
 * rest of the app speaks `WireFrame`, never JSON. Until the hub answers with a `session` frame (an older hub)
 * nothing here fires and a shell behaves as it always did. On a session-aware hub a dropped socket detaches
 * (the shell lives for `graceMs`) and `{type:'close'}` ends it.
 */
import { TerminalHubFrameSchema } from '../shared/terminal-protocol.js'

/** What the hub limits, as it said it: shells per host and per person (and on the hub, informational). */
export interface SessionLimits {
  readonly perHost: number
  readonly perUser: number
  readonly hub: number
}

export type WireFrame =
  | {
      readonly kind: 'session'
      readonly sessionId: string
      readonly graceMs: number
      readonly limits: SessionLimits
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
  const parsed = TerminalHubFrameSchema.safeParse(raw)
  if (!parsed.success) return null
  const frame = parsed.data
  switch (frame.type) {
    case 'session':
      return {
        kind: 'session',
        sessionId: frame.sessionId,
        graceMs: frame.graceMs,
        limits: {
          perHost: frame.limits.perHost,
          perUser: frame.limits.perUser,
          hub: frame.limits.hub,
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

/** What kind of device this is, for the name a shell carries: the hub lists it on the person's other devices. */
export type DeviceKind = 'phone' | 'tablet' | 'computer' | 'browser'

/** The host offers no device name, so the app says what it is: by platform and by the room it has. */
export function deviceKind(os: string, layout: 'phone' | 'wide'): DeviceKind {
  if (os === 'web') return layout === 'wide' ? 'computer' : 'browser'
  return layout === 'wide' ? 'tablet' : 'phone'
}

/**
 * The query of a terminal dial; a re-attach names the session, never the host. `deviceName` is the name
 * the hub shows for this shell on the person's other devices.
 */
export function dialQuery(
  target: DialTarget,
  cols: number,
  rows: number,
  deviceName: string | null = null,
): string {
  const who =
    target.kind === 'new'
      ? `hostId=${encodeURIComponent(target.hostId)}`
      : `sessionId=${encodeURIComponent(target.sessionId)}`
  const device =
    deviceName === null || deviceName.length === 0
      ? ''
      : `&device=${encodeURIComponent(deviceName)}`
  return `${who}&cols=${String(cols)}&rows=${String(rows)}${device}`
}

/** The explicit end of a shell: it ends at once instead of detaching for its grace. */
export const CLOSE_FRAME = JSON.stringify({ type: 'close' })
