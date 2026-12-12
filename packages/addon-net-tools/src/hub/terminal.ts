/**
 * The hub side of the Net tools terminal (planning#1139): a WebSocket on the data plane
 * (D1133, `access: 'admin'`) whose bytes are an SSH shell the HUB opens itself, through the
 * same pinned host key and vault sign-in as the SFTP. Wire protocol: `shared/terminal-protocol.ts`.
 *
 * Opening needs no cap call: the hub gate has authenticated the upgrade as an admin and
 * wrote the user into `x-dominevo-user`, so the host id rides the query string and auth
 * stays the hub session. A host not reached from the hub is refused before any connect.
 */
import type { IncomingMessage } from 'node:http'
import {
  type AddonDataPlane,
  type AddonDataPlaneHandle,
  CALLER_USERNAME_HEADER,
  type DataPlaneUpgradeHandler,
  type IScopedLogger,
} from '@dominevo/types'
import { type RawData, type WebSocket, WebSocketServer } from 'ws'
import type { HostRegistry } from '../hosts/host-registry.js'
import type { IdentityVault } from '../hosts/identity-vault.js'
import { resolveRouteCredentials } from '../hosts/route-credentials.js'
import type { TrustLedger } from '../hosts/trust-ledger.js'
import { type OpenShell, openPinnedShell, type TerminalShell } from '../reach/ssh-shell.js'
import {
  parseClientControl,
  TERMINAL_DEFAULT_COLS,
  TERMINAL_DEFAULT_ROWS,
  TERMINAL_MAX_DIMENSION,
  TERMINAL_PREFIX,
  type TerminalServerControl,
} from '../shared/terminal-protocol.js'

/** No byte either way for this long ends the shell. */
export const TERMINAL_IDLE_MS = 15 * 60_000
/** Shells open at once on this hub. */
export const MAX_TERMINALS = 8
/** A frame from the client larger than this is a protocol violation (keystrokes are small). */
const MAX_CLIENT_FRAME_BYTES = 1 << 20
/** Output waiting in the socket past this pauses the shell until it is flushed (D447). */
const SEND_HIGH_WATER_BYTES = 1 << 20
const SEND_LOW_WATER_BYTES = 1 << 18
const CLOSE_NORMAL = 1000
const CLOSE_PROTOCOL = 1003
const CLOSE_POLICY = 1008
const CLOSE_TOO_BIG = 1009
const CLOSE_INTERNAL = 1011

export interface TerminalDeps {
  readonly registry: HostRegistry
  readonly vault: IdentityVault
  readonly ledger: TrustLedger
  readonly logger: IScopedLogger
  /** The host part of this process's node id: a host reached from another node is refused. */
  readonly ownNodeId: string
  readonly idleMs?: number
  readonly maxTerminals?: number
  readonly now?: () => number
  /** Replaceable so a spec can supply a shell without a network. */
  readonly openShell?: OpenShell
}

export interface TerminalService {
  readonly upgrade: DataPlaneUpgradeHandler
  /** Shells open now. */
  active(): number
  /** End every shell (addon shutdown). */
  closeAll(): void
}

type EndReason =
  | 'exit'
  | 'socket-closed'
  | 'idle-timeout'
  | 'shell-error'
  | 'bad-control'
  | 'protocol-violation'
  | 'shutdown'
  | `refused:${string}`

interface TerminalAddress {
  readonly hostId: string
  readonly cols: number
  readonly rows: number
}

function dimension(raw: string | null, fallback: number): number {
  const n = raw === null ? Number.NaN : Number(raw)
  return Number.isInteger(n) && n >= 1 && n <= TERMINAL_MAX_DIMENSION ? n : fallback
}

function parseAddress(url: string | undefined): TerminalAddress | null {
  const query = (url ?? '').split('?')[1] ?? ''
  const params = new URLSearchParams(query)
  const hostId = params.get('hostId')
  if (hostId === null || hostId.length === 0) return null
  return {
    hostId,
    cols: dimension(params.get('cols'), TERMINAL_DEFAULT_COLS),
    rows: dimension(params.get('rows'), TERMINAL_DEFAULT_ROWS),
  }
}

function userOf(req: IncomingMessage): string {
  const raw = req.headers[CALLER_USERNAME_HEADER]
  const value = Array.isArray(raw) ? raw[0] : raw
  if (value === undefined || value.length === 0) return 'unknown'
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** ws reports a frame over `maxPayload` as an error carrying this code. */
function isOversizedFrame(err: Error): boolean {
  return 'code' in err && err.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH'
}

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data
  if (Array.isArray(data)) return Buffer.concat(data)
  return Buffer.from(data)
}

export function createTerminalService(deps: TerminalDeps): TerminalService {
  const { logger } = deps
  const idleMs = deps.idleMs ?? TERMINAL_IDLE_MS
  const maxTerminals = deps.maxTerminals ?? MAX_TERMINALS
  const now = deps.now ?? Date.now
  const openShell = deps.openShell ?? openPinnedShell
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CLIENT_FRAME_BYTES,
  })
  const sessions = new Set<{ end(reason: EndReason): void }>()

  /** Why a host cannot be given a shell from here, or what the shell needs. */
  const prepare = async (hostId: string) => {
    const host = await deps.registry.get(hostId)
    if (host === null) return { kind: 'refused' as const, reason: 'unknown-host' }
    // Before any connect and any keychain read: the hub opens the shell itself, so a host
    // another node reaches cannot be served from here.
    if (host.reachNodeId !== deps.ownNodeId)
      return {
        kind: 'refused' as const,
        reason: 'terminal-not-available-from-node',
      }
    if (!host.terminal.ssh) return { kind: 'refused' as const, reason: 'ssh-not-enabled' }
    const credentials = await resolveRouteCredentials(
      deps,
      host.id,
      host.address,
      host.terminal.port,
      host.identityId,
    )
    if (credentials.kind !== 'credentials')
      return { kind: 'refused' as const, reason: credentials.reason }
    return { kind: 'ready' as const, credentials }
  }

  const run = async (ws: WebSocket, req: IncomingMessage): Promise<void> => {
    const startedAt = now()
    const user = userOf(req)
    const address = parseAddress(req.url)
    const hostId = address?.hostId ?? ''
    let shell: TerminalShell | null = null
    let idle: ReturnType<typeof setTimeout> | null = null
    let ended: EndReason | null = null
    let exitFrame: TerminalServerControl | null = null

    const send = (control: TerminalServerControl): void => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(control))
    }
    const session = { end: (reason: EndReason): void => end(reason) }
    // One teardown, one log line, for every way a terminal stops (D391).
    function end(reason: EndReason, detail?: string): void {
      if (ended !== null) return
      ended = reason
      if (idle !== null) clearTimeout(idle)
      idle = null
      sessions.delete(session)
      const fatal = reason !== 'exit' && reason !== 'socket-closed'
      if (fatal && reason !== 'shutdown')
        send({
          type: 'error',
          reason: reason.replace(/^refused:/, ''),
          ...(detail ? { detail } : {}),
        })
      else if (exitFrame !== null) send(exitFrame)
      shell?.stream.destroy()
      shell?.close()
      // A paused socket would never read the peer's close reply.
      ws.resume()
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING)
        ws.close(
          reason === 'bad-control'
            ? CLOSE_PROTOCOL
            : reason === 'protocol-violation'
              ? CLOSE_TOO_BIG
              : reason.startsWith('refused:') || reason === 'idle-timeout'
                ? CLOSE_POLICY
                : reason === 'shell-error'
                  ? CLOSE_INTERNAL
                  : CLOSE_NORMAL,
        )
      const log = fatal && reason !== 'shutdown' ? logger.warn : logger.info
      log.call(logger, 'net-terminal: closed', {
        meta: { hostId, user, reason, durationMs: now() - startedAt },
      })
    }
    sessions.add(session)
    const touch = (): void => {
      if (ended !== null) return
      if (idle !== null) clearTimeout(idle)
      idle = setTimeout(() => end('idle-timeout'), idleMs)
    }

    ws.once('close', () => end('socket-closed'))
    // A frame over the cap makes ws emit 'error' itself: the peer broke the protocol, which is
    // not the same as it going away.
    ws.on('error', (err: Error) =>
      end(isOversizedFrame(err) ? 'protocol-violation' : 'socket-closed'),
    )
    // Frames that arrive while the shell is still opening wait in the socket.
    ws.pause()

    if (address === null) return end('refused:bad-request')
    if (sessions.size > maxTerminals) return end('refused:too-many-terminals')
    logger.info('net-terminal: opening', { meta: { hostId, user } })
    touch()
    const prepared = await prepare(address.hostId)
    if (ended !== null) return
    if (prepared.kind !== 'ready') return end(`refused:${prepared.reason}`)
    const opened = await openShell(prepared.credentials.target, prepared.credentials.signIn, {
      cols: address.cols,
      rows: address.rows,
    })
    if (opened.kind !== 'shell') {
      if (ended === null)
        end(`refused:${opened.reason}`, 'detail' in opened ? opened.detail : undefined)
      return
    }
    if (ended !== null) {
      // The socket went away while the connection was being made.
      opened.shell.stream.destroy()
      opened.shell.close()
      return
    }
    shell = opened.shell
    const { stream } = shell
    logger.info('net-terminal: opened', { meta: { hostId, user } })

    // shell → socket: no chunk the socket has not taken (D447).
    let paused = false
    stream.on('data', (chunk: Buffer) => {
      touch()
      ws.send(chunk, { binary: true }, () => {
        if (paused && ws.bufferedAmount <= SEND_LOW_WATER_BYTES) {
          paused = false
          stream.resume()
        }
      })
      if (!paused && ws.bufferedAmount > SEND_HIGH_WATER_BYTES) {
        paused = true
        stream.pause()
      }
    })
    stream.once('exit', (code?: number, signal?: string) => {
      exitFrame = {
        type: 'exit',
        ...(typeof code === 'number' ? { code } : {}),
        ...(typeof signal === 'string' ? { signal } : {}),
      }
    })
    stream.once('close', () => end('exit'))
    stream.once('error', () => end('shell-error'))

    // socket → shell
    ws.on('message', (data: RawData, isBinary: boolean) => {
      touch()
      if (isBinary) {
        if (stream.write(toBuffer(data))) return
        ws.pause()
        stream.once('drain', () => ws.resume())
        return
      }
      const control = parseClientControl(toBuffer(data).toString('utf8'))
      if (control === null) return end('bad-control')
      shell?.resize({ cols: control.cols, rows: control.rows })
    })
    ws.resume()
  }

  return {
    upgrade: (req, socket, head) => {
      wss.handleUpgrade(req, socket, head, (ws) => {
        run(ws, req).catch((err: unknown) => {
          logger.error('net-terminal: session failed', {
            meta: { detail: err instanceof Error ? err.message : String(err) },
          })
          ws.close(CLOSE_INTERNAL)
        })
      })
    },
    active: () => sessions.size,
    closeAll: () => {
      for (const s of [...sessions]) s.end('shutdown')
    },
  }
}

export interface TerminalPlane {
  readonly service: TerminalService
  readonly handle: AddonDataPlaneHandle
}

/** Admin only: a shell is a root-equivalent door, and the hub gate says who may knock. */
export async function serveTerminalPlane(
  dataPlane: AddonDataPlane,
  deps: TerminalDeps,
): Promise<TerminalPlane> {
  const service = createTerminalService(deps)
  const handle = await dataPlane.serve({
    prefix: TERMINAL_PREFIX,
    access: 'admin',
    handler: (_req, res) => {
      res.writeHead(426, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      })
      res.end(JSON.stringify({ reason: 'websocket-required' }))
    },
    websocket: true,
    upgrade: service.upgrade,
  })
  return { service, handle }
}
