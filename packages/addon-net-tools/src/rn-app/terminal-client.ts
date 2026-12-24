/**
 * terminal-client — the client of the hub's terminal socket (`shared/terminal-protocol.ts`), pure: the
 * socket is injected, so a spec drives every frame. Binary frames are terminal bytes both ways; text
 * frames are JSON control (client: `resize`; hub: `exit` / `error`, always last). Nothing here draws.
 */
import { z } from 'zod'
import { TERMINAL_PREFIX } from '../shared/terminal-protocol.js'
import { refusalKey } from './net-model.js'
import { refusalAction } from './net-setup.js'
import { CLOSE_FRAME, dialQuery, parseWireFrame, type WireFrame } from './terminal-wire.js'

/** The slice of a `WebSocket` the client uses (the same on React Native and in a browser). */
export interface TerminalSocket {
  binaryType: string
  onopen: (() => void) | null
  onmessage: ((event: { readonly data: unknown }) => void) | null
  onclose: ((event: { readonly code: number }) => void) | null
  onerror: (() => void) | null
  send(data: string | Uint8Array): void
  close(code?: number): void
}

export type TerminalState =
  | { readonly kind: 'connecting' }
  | { readonly kind: 'open' }
  /** The shell ended (`exit`). */
  | {
      readonly kind: 'exited'
      readonly code: number | null
      readonly signal: string | null
    }
  /** The hub ended it and said why (`error`): the reason is its own word, kept for the catalog. */
  | {
      readonly kind: 'refused'
      readonly reason: string
      readonly detail: string | null
    }
  /** The socket closed with no hub frame: before it opened the hub refused the upgrade or was unreachable. */
  | { readonly kind: 'closed'; readonly opened: boolean }

/** What happened on the socket, for the shell's session machine (`terminal-session`). */
export type SocketEvent =
  | { readonly type: 'open' }
  | { readonly type: 'frame'; readonly frame: WireFrame }
  | { readonly type: 'closed'; readonly now: number }

export interface TerminalClientHandlers {
  readonly onOutput: (bytes: Uint8Array) => void
  readonly onState: (state: TerminalState) => void
  /** Every open, hub frame and close, in order; the session machine reads these. */
  readonly onEvent?: (event: SocketEvent) => void
}

export interface TerminalClient {
  /** Keystrokes, already bytes. Dropped until the socket is open. */
  send(bytes: Uint8Array): void
  /** The terminal's size; the last one asked is sent once the socket opens. */
  resize(cols: number, rows: number): void
  /** Lets go of the socket; a hub with sessions keeps the shell for its grace, so it can be re-attached. */
  close(): void
  /** Ends the shell for good (the explicit `close` control), then lets go. */
  end(): void
}

export function createTerminalClient(
  socket: TerminalSocket,
  handlers: TerminalClientHandlers,
): TerminalClient {
  let state: TerminalState = { kind: 'connecting' }
  let size: { readonly cols: number; readonly rows: number } | null = null
  const move = (next: TerminalState): void => {
    state = next
    handlers.onState(next)
  }
  const sendSize = (): void => {
    if (size !== null) socket.send(JSON.stringify({ type: 'resize', ...size }))
  }
  socket.binaryType = 'arraybuffer'
  socket.onopen = () => {
    move({ kind: 'open' })
    handlers.onEvent?.({ type: 'open' })
    sendSize()
  }
  socket.onmessage = (event) => {
    const data = event.data
    if (typeof data === 'string') {
      const frame = parseWireFrame(data)
      if (frame === null) return
      handlers.onEvent?.({ type: 'frame', frame })
      if (frame.kind === 'exit') move({ kind: 'exited', code: frame.code, signal: frame.signal })
      else if (frame.kind === 'error')
        move({ kind: 'refused', reason: frame.reason, detail: frame.detail })
      return
    }
    if (data instanceof ArrayBuffer) handlers.onOutput(new Uint8Array(data))
    else if (ArrayBuffer.isView(data))
      handlers.onOutput(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  }
  socket.onclose = () => {
    handlers.onEvent?.({ type: 'closed', now: Date.now() })
    // An `exit` / `error` frame is the answer; a close after it adds nothing.
    if (state.kind === 'connecting') move({ kind: 'closed', opened: false })
    else if (state.kind === 'open') move({ kind: 'closed', opened: true })
  }
  socket.onerror = () => undefined
  return {
    send: (bytes) => {
      if (state.kind === 'open') socket.send(bytes)
    },
    resize: (cols, rows) => {
      size = { cols, rows }
      if (state.kind === 'open') sendSize()
    },
    close: () => {
      socket.onopen = null
      socket.onmessage = null
      socket.onclose = null
      socket.close(1000)
    },
    end: () => {
      if (state.kind === 'open') socket.send(CLOSE_FRAME)
      socket.onopen = null
      socket.onmessage = null
      socket.onclose = null
      socket.close(1000)
    },
  }
}

// ── Where the socket goes ───────────────────────────────────────────────────

export interface TerminalEndpointInput {
  readonly hubUrl: (path: string) => string
  readonly headers: (url: string) => Record<string, string> | undefined
  readonly hostId: string
  /** A re-attach: the shell's session id, which the hub resolves to the host; absent = a new shell. */
  readonly sessionId?: string | null
  readonly cols: number
  readonly rows: number
  /** The name this device gives the shell, shown on the person's other devices. */
  readonly deviceName?: string | null
  readonly web: boolean
  /** The page's own origin on the web, `null` elsewhere. */
  readonly pageOrigin: string | null
}

export type TerminalEndpoint =
  | {
      readonly kind: 'ready'
      readonly url: string
      /** The bearer headers of a native socket; the web sends its session cookie on its own. */
      readonly headers: Record<string, string> | undefined
    }
  /**
   * On the web the socket carries the session cookie, which only reaches the hub that served the page. A page
   * served elsewhere asks the hub for a one-shot ticket first (`openableEndpoint`); `url` is the socket without it.
   */
  | { readonly kind: 'ticket'; readonly url: string }
  /** The hub gave no ticket: the page cannot reach this hub's sockets. */
  | { readonly kind: 'cross-origin' }
  /** The hub was not connected, so no ticket was asked for. */
  | { readonly kind: 'unreachable' }

function originOf(url: string): string | null {
  return /^(https?:\/\/[^/?#]+)/.exec(url)?.[1]?.toLowerCase() ?? null
}

export function terminalEndpoint(input: TerminalEndpointInput): TerminalEndpoint {
  const http = input.hubUrl(
    `/addon/net-tools/${TERMINAL_PREFIX}/?${dialQuery(
      input.sessionId === undefined || input.sessionId === null
        ? { kind: 'new', hostId: input.hostId }
        : { kind: 'attach', sessionId: input.sessionId },
      input.cols,
      input.rows,
      input.deviceName ?? null,
    )}`,
  )
  if (input.web && originOf(http) !== (input.pageOrigin ?? '').toLowerCase())
    return { kind: 'ticket', url: http.replace(/^http/i, 'ws') }
  return {
    kind: 'ready',
    url: http.replace(/^http/i, 'ws'),
    headers: input.web ? undefined : input.headers(http),
  }
}

/** The slice of the cap client the ticket mint needs. */
export interface TicketCaller {
  mutate(cap: string, method: string, input: unknown): Promise<unknown>
}

const TicketAnswerSchema = z.object({ ticket: z.string().min(1) })

/** Asks the hub for a one-shot ticket for the terminal route (`auth.mintSocketTicket`). */
export async function mintTerminalTicket(client: TicketCaller): Promise<string> {
  const answer = await client.mutate('auth', 'mintSocketTicket', {
    addonId: 'net-tools',
    prefix: TERMINAL_PREFIX,
  })
  return TicketAnswerSchema.parse(answer).ticket
}

/**
 * The SDK's code for a command it never sent because the hub was not connected
 * (D1248). Spelled out here: the app that hosts this one brings its own SDK,
 * and an older one has neither the code nor the 5 s limit.
 */
const HUB_NOT_CONNECTED = 'HUB_NOT_CONNECTED'

function isHubNotConnected(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === HUB_NOT_CONNECTED
}

export type OpenableEndpoint = Exclude<TerminalEndpoint, { readonly kind: 'ticket' }>

/**
 * A `ticket` endpoint becomes a `ready` one with the ticket in its query (a browser socket cannot send a
 * header). A mint never sent because the hub is away is `unreachable`; any other failed mint is `cross-origin`,
 * the page's only error. Any other endpoint passes through.
 */
export async function openableEndpoint(
  endpoint: TerminalEndpoint,
  mint: () => Promise<string>,
): Promise<OpenableEndpoint> {
  if (endpoint.kind !== 'ticket') return endpoint
  try {
    const ticket = await mint()
    return {
      kind: 'ready',
      url: `${endpoint.url}&ticket=${encodeURIComponent(ticket)}`,
      headers: undefined,
    }
  } catch (error) {
    return { kind: isHubNotConnected(error) ? 'unreachable' : 'cross-origin' }
  }
}

export type ReadyTerminalEndpoint = Extract<TerminalEndpoint, { readonly kind: 'ready' }>

export interface TerminalConnectorHandlers {
  readonly mint: () => Promise<string>
  /** Opens the socket; called only for a connect that is still current and not disposed. */
  readonly open: (endpoint: ReadyTerminalEndpoint) => void
  /** `true` when the hub gave no ticket, `false` otherwise. */
  readonly onCrossOrigin: (crossOrigin: boolean) => void
  /** The hub is away: reported as a socket that closed, so the shell reconnects as after any drop. */
  readonly onEvent: (event: SocketEvent) => void
}

export interface TerminalConnector {
  connect(endpoint: TerminalEndpoint): Promise<void>
  /** The tab is gone: a connect still minting must not open a socket (it would leak a shell). */
  dispose(): void
}

/** Serialises connects: a newer one, or a dispose, makes an older one still minting a no-op. */
export function createTerminalConnector(handlers: TerminalConnectorHandlers): TerminalConnector {
  let attempt = 0
  return {
    async connect(endpoint) {
      const mine = ++attempt
      const openable = await openableEndpoint(endpoint, handlers.mint)
      if (mine !== attempt) return
      handlers.onCrossOrigin(openable.kind === 'cross-origin')
      if (openable.kind === 'ready') handlers.open(openable)
      else if (openable.kind === 'unreachable')
        handlers.onEvent({ type: 'closed', now: Date.now() })
    },
    dispose() {
      attempt++
    },
  }
}

// ── What a refusal says ─────────────────────────────────────────────────────

const TERMINAL_REFUSALS: Readonly<Record<string, string>> = {
  'too-many-terminals-for-user': 'net.terminal.refusal.tooManyForUser',
  'too-many-terminals-user': 'net.terminal.refusal.tooManyForUser',
  'too-many-terminals-host': 'net.terminal.refusal.tooManyOnHost',
  'too-many-terminals': 'net.terminal.refusal.tooMany',
  'session-gone': 'net.terminal.sessionEnded',
  'session-not-yours': 'net.terminal.sessionNotYours',
  'taken-over': 'net.terminal.takenOver',
  'ssh-not-enabled': 'net.terminal.refusal.sshOff',
  'terminal-not-available-from-node': 'net.terminal.refusal.otherNode',
  'shell-error': 'net.terminal.refusal.shellError',
  'protocol-violation': 'net.terminal.refusal.protocol',
  'bad-control': 'net.terminal.refusal.protocol',
}

/** The catalog key of a hub `error` reason; the file refusals (host key, sign-in, unreachable) share theirs. */
export function terminalRefusalKey(reason: string): string {
  return TERMINAL_REFUSALS[reason] ?? refusalKey(reason)
}

/**
 * The one action a refused shell offers: Confirm / Check fingerprint for a host-key refusal, Fix sign-in for a
 * sign-in one. Any other refusal (node offline, too many shells, ...) has none and is only named; the plain
 * Reconnect covers it.
 */
export function terminalRefusalButton(reason: string): TerminalRefusalButton | null {
  switch (refusalAction(reason)) {
    case 'confirm-fingerprint':
      return { labelKey: 'net.action.confirmFingerprint', icon: 'info', fixes: 'fingerprint' }
    case 'check-fingerprint':
      return { labelKey: 'net.action.checkFingerprint', icon: 'info', fixes: 'fingerprint' }
    case 'fix-sign-in':
      return { labelKey: 'net.action.fixSignIn', icon: 'lock', fixes: 'sign-in' }
    default:
      return null
  }
}

export interface TerminalRefusalButton {
  readonly labelKey: string
  readonly icon: string
  readonly fixes: 'fingerprint' | 'sign-in'
}
