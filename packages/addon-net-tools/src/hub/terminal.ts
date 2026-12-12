/**
 * The hub side of the Net tools terminal (planning#1139): a WebSocket on the data plane
 * (D1133, `access: 'authenticated'` + the `net-tools.use` feature) whose bytes are an SSH shell the HUB opens itself, through the
 * same pinned host key and vault sign-in as the SFTP. Wire protocol: `shared/terminal-protocol.ts`.
 *
 * Opening needs no cap call: the hub gate has authenticated the upgrade and wrote the user
 * id into `x-dominevo-user-id`, so the host id rides the query string and auth stays the hub
 * session. The host must be the caller's own (an administrator's too) and is checked before any
 * secret is read; a person holds at most {@link MAX_TERMINALS_PER_USER} shells, an administrator
 * only the hub total. A host reached from another node is served through a node stream
 * (planning#1168): that node opens the shell, the hub relays its bytes; a node that is offline is
 * refused before any keychain read.
 */
import type { IncomingMessage } from 'node:http'
import {
  type AddonDataPlane,
  type AddonDataPlaneHandle,
  type AddonNodeStreams,
  CALLER_USERNAME_HEADER,
  NET_TOOLS_USE_FEATURE,
  type DataPlaneUpgradeHandler,
  type IScopedLogger,
} from '@dominevo/types'
import { callerOf } from './caller.js'
import { type RawData, type WebSocket, WebSocketServer } from 'ws'
import type { HostRegistry } from '../hosts/host-registry.js'
import type { IdentityVault } from '../hosts/identity-vault.js'
import { resolveRouteCredentials } from '../hosts/route-credentials.js'
import type { ReachPort } from '../reach-port.js'
import type { TrustLedger } from '../hosts/trust-ledger.js'
import { type OpenShell, openPinnedShell, type TerminalShell } from '../reach/ssh-shell.js'
import { openRemoteShell } from './remote-shell.js'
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
/** Shells one person (not an administrator) holds open at once. */
export const MAX_TERMINALS_PER_USER = 2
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
  /** The door to the node that reaches a remote host; absent in a spec that serves only the hub. */
  readonly reach?: ReachPort
  readonly nodeStreams?: AddonNodeStreams
  readonly idleMs?: number
  readonly maxTerminals?: number
  readonly maxTerminalsPerUser?: number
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
  const maxPerUser = deps.maxTerminalsPerUser ?? MAX_TERMINALS_PER_USER
  const now = deps.now ?? Date.now
  const openShell = deps.openShell ?? openPinnedShell
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CLIENT_FRAME_BYTES,
  })
  const sessions = new Set<{
    readonly userId: string
    end(reason: EndReason): void
  }>()

  /** Why a host cannot be given a shell from here, or what the shell needs. */
  const prepare = async (owner: string, hostId: string) => {
    // The owner check comes first: a host that is not the caller's is `unknown-host`, and
    // nothing of it — no pin, no identity, no keychain entry — is read.
    const host = await deps.registry.get(owner, hostId)
    if (host === null) return { kind: 'refused' as const, reason: 'unknown-host' }
    const remoteNodeId = host.reachNodeId === deps.ownNodeId ? null : host.reachNodeId
    if (remoteNodeId !== null) {
      // Before any keychain read: a node that is not there is named, not tried.
      if (deps.reach === undefined || deps.nodeStreams === undefined)
        return { kind: 'refused' as const, reason: 'node-streams-unavailable' }
      if (await deps.reach.nodeOffline(remoteNodeId))
        return { kind: 'refused' as const, reason: 'node-offline' }
    }
    if (!host.terminal.ssh) return { kind: 'refused' as const, reason: 'ssh-not-enabled' }
    const credentials = await resolveRouteCredentials(
      deps,
      owner,
      host.id,
      host.address,
      host.terminal.port,
      host.identityId,
    )
    if (credentials.kind !== 'credentials')
      return { kind: 'refused' as const, reason: credentials.reason }
    return { kind: 'ready' as const, credentials, remoteNodeId }
  }

  const run = async (ws: WebSocket, req: IncomingMessage): Promise<void> => {
    const startedAt = now()
    const user = userOf(req)
    const caller = callerOf(req)
    const address = parseAddress(req.url)
    const hostId = address?.hostId ?? ''
    // Every line names the host; the node joins once the host is resolved.
    let logTags: { hostId: string; nodeId?: string } = { hostId }
    let shell: TerminalShell | null = null
    let idle: ReturnType<typeof setTimeout> | null = null
    let ended: EndReason | null = null
    let exitFrame: TerminalServerControl | null = null

    const send = (control: TerminalServerControl): void => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(control))
    }
    const session = {
      userId: caller?.userId ?? '',
      end: (reason: EndReason): void => end(reason),
    }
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
        tags: logTags,
        meta: { user, reason, durationMs: now() - startedAt },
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

    if (caller === null) return end('refused:no-caller')
    if (address === null) return end('refused:bad-request')
    if (sessions.size > maxTerminals) return end('refused:too-many-terminals')
    // A person is bounded per user; an administrator only by the hub total.
    if (
      !caller.isAdmin &&
      [...sessions].filter((s) => s.userId === caller.userId).length > maxPerUser
    )
      return end('refused:too-many-terminals-for-user')
    logger.info('net-terminal: opening', { tags: logTags, meta: { user } })
    touch()
    const prepared = await prepare(caller.userId, address.hostId)
    if (ended !== null) return
    if (prepared.kind !== 'ready') return end(`refused:${prepared.reason}`)
    logTags = { hostId, nodeId: prepared.remoteNodeId ?? deps.ownNodeId }
    const open: OpenShell =
      prepared.remoteNodeId !== null && deps.reach !== undefined && deps.nodeStreams !== undefined
        ? openRemoteShell(
            { reach: deps.reach, nodeStreams: deps.nodeStreams, logger },
            prepared.remoteNodeId,
            address.hostId,
          )
        : openShell
    const opened = await open(prepared.credentials.target, prepared.credentials.signIn, {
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
    logger.info('net-terminal: opened', { tags: logTags, meta: { user } })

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

/**
 * A shell is a root-equivalent door: the hub gate admits a person only with `net-tools.use`,
 * and the owner check inside refuses every host that is not theirs.
 */
export async function serveTerminalPlane(
  dataPlane: AddonDataPlane,
  deps: TerminalDeps,
): Promise<TerminalPlane> {
  const service = createTerminalService(deps)
  const handle = await dataPlane.serve({
    prefix: TERMINAL_PREFIX,
    access: 'authenticated',
    feature: NET_TOOLS_USE_FEATURE,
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
