/**
 * The hub side of the Net tools terminal (planning#1139): a WebSocket on the data plane
 * (D1133, `access: 'authenticated'` + the `net-tools.use` feature) whose bytes are an SSH shell the HUB opens itself, through the
 * same pinned host key and vault sign-in as the SFTP. Wire protocol: `shared/terminal-protocol.ts`.
 *
 * Opening needs no cap call: the hub gate has authenticated the upgrade and wrote the user
 * id into `x-dominevo-user-id`, so the host id rides the query string and auth stays the hub
 * session. The host must be the caller's own (an administrator's too) and is checked before any
 * secret is read; a person holds at most {@link MAX_TERMINALS_PER_HOST} shells on one host and
 * {@link MAX_TERMINALS_PER_USER} in all (an administrator too), the hub {@link MAX_TERMINALS}.
 * A host reached from another node is served through a node stream (planning#1168): that node
 * opens the shell, the hub relays its bytes; a node that is offline is refused before any
 * keychain read.
 *
 * A socket that drops DETACHES its shell (planning#1247, D1185): the hub holds it for a grace
 * window, keeps the tail of its output, and a re-attach by session id replays that tail. Only a
 * client `close` control, the grace expiry or the owner ends a held shell. Silence never ends a shell
 * somebody is attached to (planning#1516): no clock runs while a socket is on it.
 */
import { randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import {
  type AddonDataPlane,
  type AddonDataPlaneHandle,
  type AddonNodeStreams,
  CALLER_USERNAME_HEADER,
  type CapCaller,
  NET_TOOLS_USE_FEATURE,
  type DataPlaneUpgradeHandler,
  type IScopedLogger,
  type NetShell,
  type NetShellLimits,
  type NetShellList,
} from '@dominevo/types'
import { callerOf } from './caller.js'
import { type RawData, type WebSocket, WebSocketServer } from 'ws'
import type { HostRegistry } from '../hosts/host-registry.js'
import type { IdentityVault } from '../hosts/identity-vault.js'
import { resolveRouteCredentials } from '../hosts/route-credentials.js'
import type { ReachPort } from '../reach-port.js'
import type { TrustLedger } from '../hosts/trust-ledger.js'
import { type OpenShell, openPinnedShell, type TerminalShell } from '../reach/ssh-shell.js'
import { TailRing } from './terminal-ring.js'
import { openRemoteShell } from './remote-shell.js'
import {
  parseClientControl,
  TERMINAL_DEFAULT_COLS,
  TERMINAL_DEFAULT_ROWS,
  TERMINAL_MAX_DIMENSION,
  TERMINAL_PREFIX,
  type TerminalHubFrame,
  type TerminalServerControl,
} from '../shared/terminal-protocol.js'

/** Shells open at once on this hub (held ones included). */
export const MAX_TERMINALS = 8
/** Shells one person holds at once, an administrator included. */
export const MAX_TERMINALS_PER_USER = 4
/** Shells one person holds at once on one host. */
export const MAX_TERMINALS_PER_HOST = 3
/** A shell whose socket dropped is held this long for a re-attach. */
export const TERMINAL_GRACE_MS = 60 * 60_000
/**
 * How often an attached socket is asked whether it is still there. An idle prompt writes nothing, so a
 * device that vanished (no close, no reset) is only ever noticed by asking: a ping that is still
 * unanswered at the next one cuts the socket, and the shell is then held like any other dropped one.
 */
export const TERMINAL_PING_MS = 30_000
/** The longest device name a shell carries. */
export const TERMINAL_DEVICE_NAME_MAX = 64
/** The output a held shell keeps for the re-attach. */
export const TERMINAL_TAIL_BYTES = 256 * 1024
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
/** The part of a session id a log line may carry. */
const SESSION_LOG_PREFIX = 6
/** 192 random bits: unguessable. */
const SESSION_ID_BYTES = 24

/** Run `fn` after `ms`; the result cancels it. A spec supplies a fake clock. */
export type TerminalSchedule = (fn: () => void, ms: number) => () => void

const realSchedule: TerminalSchedule = (fn, ms) => {
  const timer = setTimeout(fn, ms)
  return () => clearTimeout(timer)
}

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
  readonly graceMs?: number
  readonly pingMs?: number
  readonly tailBytes?: number
  readonly maxTerminals?: number
  readonly maxTerminalsPerUser?: number
  readonly maxTerminalsPerHost?: number
  readonly now?: () => number
  readonly schedule?: TerminalSchedule
  /** Replaceable so a spec can supply a shell without a network. */
  readonly openShell?: OpenShell
}

export interface TerminalService {
  readonly upgrade: DataPlaneUpgradeHandler
  /** Shells open now, held ones included. */
  active(): number
  /** The caller's own shells and the limits (`net-hosts.listMyShells`). */
  listShells(userId: string): NetShellList
  /** End one of the caller's own shells; `false` for an id that is not theirs or is gone. */
  closeShell(userId: string, sessionId: string): boolean
  /** End every shell (addon shutdown). */
  closeAll(): void
}

type EndReason =
  | 'exit'
  | 'socket-closed'
  | 'client-close'
  | 'owner-close'
  | 'grace-expired'
  | 'shell-error'
  | 'bad-control'
  | 'protocol-violation'
  | 'shutdown'
  | `refused:${string}`

/** Ways a shell ends that are not a fault: logged at info, no `error` frame. */
const QUIET_END: ReadonlySet<EndReason> = new Set<EndReason>([
  'exit',
  'socket-closed',
  'client-close',
  'owner-close',
  'grace-expired',
  'shutdown',
])

interface DialAddress {
  readonly kind: 'dial'
  readonly hostId: string
  readonly deviceName: string | null
  readonly cols: number
  readonly rows: number
}

interface AttachAddress {
  readonly kind: 'attach'
  readonly sessionId: string
  readonly deviceName: string | null
  readonly cols: number
  readonly rows: number
}

type TerminalAddress = DialAddress | AttachAddress

interface Attachment {
  readonly ws: WebSocket
  /** Stops the liveness ping of this socket; `null` once it is stopped. */
  cancelPing: (() => void) | null
}

interface ShellExit {
  readonly code?: number
  readonly signal?: string
}

type LogTags = { hostId: string; nodeId?: string }

/** One shell the hub holds; it outlives the socket that opened it. */
interface HeldSession {
  readonly id: string
  readonly userId: string
  readonly user: string
  readonly hostId: string
  readonly startedAt: number
  readonly ring: TailRing
  logTags: LogTags
  shell: TerminalShell | null
  attachment: Attachment | null
  lastActivityAt: number
  /** The device the shell is open on, as its last client named it. */
  deviceName: string | null
  detachedUntil: number | null
  exitFrame: TerminalServerControl | null
  exit: ShellExit | null
  /** The shell ended while nobody was attached; its tail waits for one replay. */
  exited: boolean
  paused: boolean
  cancelGrace: (() => void) | null
  ended: boolean
}

function dimension(raw: string | null, fallback: number): number {
  const n = raw === null ? Number.NaN : Number(raw)
  return Number.isInteger(n) && n >= 1 && n <= TERMINAL_MAX_DIMENSION ? n : fallback
}

/** Control (Cc), format (Cf: direction overrides, zero-width marks) and lone-surrogate (Cs) code points. */
const NOT_PLAIN_TEXT = /[\p{Cc}\p{Cf}\p{Cs}]/u

/**
 * The device a client says it is: plain text, bounded, cut between code points so the name never ends on
 * half a character. Nothing that can hide or reorder what the owner reads survives. Absent when it says
 * nothing.
 */
export function deviceNameOf(raw: string | null): string | null {
  if (raw === null) return null
  const plain = [...raw]
    .filter((ch) => !NOT_PLAIN_TEXT.test(ch))
    .join('')
    .trim()
  const cut = [...plain].slice(0, TERMINAL_DEVICE_NAME_MAX).join('').trim()
  return cut.length === 0 ? null : cut
}

function parseAddress(url: string | undefined): TerminalAddress | null {
  const query = (url ?? '').split('?')[1] ?? ''
  const params = new URLSearchParams(query)
  const cols = dimension(params.get('cols'), TERMINAL_DEFAULT_COLS)
  const rows = dimension(params.get('rows'), TERMINAL_DEFAULT_ROWS)
  const deviceName = deviceNameOf(params.get('device'))
  const sessionId = params.get('sessionId')
  if (sessionId !== null && sessionId.length > 0)
    return { kind: 'attach', sessionId, deviceName, cols, rows }
  const hostId = params.get('hostId')
  if (hostId === null || hostId.length === 0) return null
  return { kind: 'dial', hostId, deviceName, cols, rows }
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

function closeCodeOf(reason: EndReason): number {
  if (reason === 'bad-control') return CLOSE_PROTOCOL
  if (reason === 'protocol-violation') return CLOSE_TOO_BIG
  if (reason.startsWith('refused:')) return CLOSE_POLICY
  if (reason === 'shell-error') return CLOSE_INTERNAL
  return CLOSE_NORMAL
}

function sendTo(ws: WebSocket, control: TerminalHubFrame): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(control))
}

export function createTerminalService(deps: TerminalDeps): TerminalService {
  const { logger } = deps
  const graceMs = deps.graceMs ?? TERMINAL_GRACE_MS
  const pingMs = deps.pingMs ?? TERMINAL_PING_MS
  const tailBytes = deps.tailBytes ?? TERMINAL_TAIL_BYTES
  const limits: NetShellLimits = {
    perHost: deps.maxTerminalsPerHost ?? MAX_TERMINALS_PER_HOST,
    perUser: deps.maxTerminalsPerUser ?? MAX_TERMINALS_PER_USER,
    hub: deps.maxTerminals ?? MAX_TERMINALS,
  }
  const now = deps.now ?? Date.now
  const schedule = deps.schedule ?? realSchedule
  const openShell = deps.openShell ?? openPinnedShell
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CLIENT_FRAME_BYTES,
  })
  /** Every shell that counts against a limit: opening, attached, detached, exited and held. */
  const sessions = new Map<string, HeldSession>()

  const sid = (s: HeldSession): string => s.id.slice(0, SESSION_LOG_PREFIX)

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

  // ---- one shell's lifecycle -------------------------------------------------------------

  const stopPing = (attachment: Attachment): void => {
    attachment.cancelPing?.()
    attachment.cancelPing = null
  }

  const touch = (s: HeldSession): void => {
    if (s.ended) return
    s.lastActivityAt = now()
  }

  /** One teardown, one log line, for every way a terminal stops (D391). */
  function end(s: HeldSession, reason: EndReason, detail?: string): void {
    if (s.ended) return
    s.ended = true
    s.cancelGrace?.()
    s.cancelGrace = null
    sessions.delete(s.id)
    const attachment = s.attachment
    s.attachment = null
    if (attachment !== null) stopPing(attachment)
    const fatal = !QUIET_END.has(reason)
    if (attachment !== null) {
      if (fatal || reason === 'owner-close')
        sendTo(attachment.ws, {
          type: 'error',
          reason: reason === 'owner-close' ? 'closed' : reason.replace(/^refused:/, ''),
          ...(detail ? { detail } : {}),
        })
      else if (s.exitFrame !== null) sendTo(attachment.ws, s.exitFrame)
    }
    s.shell?.stream.destroy()
    s.shell?.close()
    if (attachment !== null) {
      // A paused socket would never read the peer's close reply.
      attachment.ws.resume()
      if (
        attachment.ws.readyState === attachment.ws.OPEN ||
        attachment.ws.readyState === attachment.ws.CONNECTING
      )
        attachment.ws.close(closeCodeOf(reason))
    }
    const log = fatal ? logger.warn : logger.info
    log.call(logger, 'net-terminal: closed', {
      tags: s.logTags,
      meta: {
        user: s.user,
        reason,
        session: sid(s),
        durationMs: now() - s.startedAt,
      },
    })
  }

  /** A refusal that needs no session: the error, the close, the line. */
  const refuse = (
    ws: WebSocket,
    user: string,
    reason: string,
    tags: { hostId?: string },
    startedAt: number,
    session?: string,
  ): void => {
    sendTo(ws, { type: 'error', reason })
    ws.resume()
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(CLOSE_POLICY)
    logger.warn('net-terminal: closed', {
      tags,
      meta: {
        user,
        reason: `refused:${reason}`,
        ...(session !== undefined ? { session } : {}),
        durationMs: now() - startedAt,
      },
    })
  }

  /** The socket went away without a `close`: hold the shell for a re-attach. */
  const detach = (s: HeldSession): void => {
    if (s.ended || s.attachment === null) return
    stopPing(s.attachment)
    s.attachment = null
    // A held shell gives no backpressure to the pty: the ring just overwrites.
    if (s.paused) {
      s.paused = false
      s.shell?.stream.resume()
    }
    s.detachedUntil = now() + graceMs
    s.cancelGrace?.()
    s.cancelGrace = schedule(() => end(s, 'grace-expired'), graceMs)
    logger.info('net-terminal: detached', {
      tags: s.logTags,
      meta: { user: s.user, session: sid(s), graceMs },
    })
  }

  /** The shell ended while nobody was attached: keep its tail for one replay. */
  const markExited = (s: HeldSession): void => {
    if (s.ended || s.exited) return
    s.exited = true
    s.exitFrame ??= { type: 'exit' }
    s.shell?.stream.destroy()
    s.shell?.close()
    logger.info('net-terminal: exited while detached', {
      tags: s.logTags,
      meta: { user: s.user, session: sid(s) },
    })
  }

  const onData = (s: HeldSession, chunk: Buffer): void => {
    touch(s)
    const attachment = s.attachment
    const stream = s.shell?.stream
    if (attachment === null || stream === undefined) {
      s.ring.push(chunk)
      return
    }
    const { ws } = attachment
    // shell → socket: no chunk the socket has not taken (D447).
    ws.send(chunk, { binary: true }, () => {
      if (s.paused && s.attachment === attachment && ws.bufferedAmount <= SEND_LOW_WATER_BYTES) {
        s.paused = false
        stream.resume()
      }
    })
    if (!s.paused && ws.bufferedAmount > SEND_HIGH_WATER_BYTES) {
      s.paused = true
      stream.pause()
    }
  }

  const wireStream = (s: HeldSession, shell: TerminalShell): void => {
    const { stream } = shell
    stream.on('data', (chunk: Buffer) => onData(s, chunk))
    stream.once('exit', (code?: number, signal?: string) => {
      const exit: ShellExit = {
        ...(typeof code === 'number' ? { code } : {}),
        ...(typeof signal === 'string' ? { signal } : {}),
      }
      s.exit = exit
      s.exitFrame = { type: 'exit', ...exit }
    })
    stream.once('close', () => (s.attachment !== null ? end(s, 'exit') : markExited(s)))
    stream.once('error', () => end(s, 'shell-error'))
  }

  /** Listen to one socket for as long as it is the shell's attachment. */
  const wireSocket = (s: HeldSession, attachment: Attachment): void => {
    const { ws } = attachment
    const current = (): boolean => s.attachment === attachment && !s.ended
    const gone = (): void => {
      if (!current()) return
      // The shell is not open yet: nobody holds a session id, so the dial is simply abandoned.
      if (s.shell === null) end(s, 'socket-closed')
      else detach(s)
    }
    ws.once('close', gone)
    // Is the device still there? A socket that is paused reads no pong, so its silence proves nothing.
    let unanswered = false
    ws.on('pong', () => {
      unanswered = false
    })
    const ask = (): void => {
      attachment.cancelPing = null
      if (!current()) return
      if (ws.isPaused || ws.readyState !== ws.OPEN) unanswered = false
      else if (unanswered) {
        logger.info('net-terminal: socket silent', {
          tags: s.logTags,
          meta: { user: s.user, session: sid(s), pingMs },
        })
        ws.terminate()
        gone()
        return
      } else {
        unanswered = true
        ws.ping()
      }
      attachment.cancelPing = schedule(ask, pingMs)
    }
    attachment.cancelPing = schedule(ask, pingMs)
    // A frame over the cap makes ws emit 'error' itself: the peer broke the protocol, which is
    // not the same as it going away.
    ws.on('error', (err: Error) => {
      if (!current()) return
      if (isOversizedFrame(err)) end(s, 'protocol-violation')
      else gone()
    })
    // socket → shell
    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (!current()) return
      touch(s)
      const stream = s.shell?.stream
      if (isBinary) {
        if (stream === undefined || stream.write(toBuffer(data))) return
        ws.pause()
        stream.once('drain', () => ws.resume())
        return
      }
      const control = parseClientControl(toBuffer(data).toString('utf8'))
      if (control === null) return end(s, 'bad-control')
      if (control.type === 'close') return end(s, 'client-close')
      s.shell?.resize({ cols: control.cols, rows: control.rows })
    })
  }

  const newSession = (
    user: string,
    userId: string,
    hostId: string,
    deviceName: string | null,
  ): HeldSession => ({
    id: randomBytes(SESSION_ID_BYTES).toString('base64url'),
    userId,
    user,
    hostId,
    startedAt: now(),
    ring: new TailRing(tailBytes),
    logTags: { hostId },
    shell: null,
    attachment: null,
    lastActivityAt: now(),
    deviceName,
    detachedUntil: null,
    exitFrame: null,
    exit: null,
    exited: false,
    paused: false,
    cancelGrace: null,
    ended: false,
  })

  // ---- the two ways in -------------------------------------------------------------------

  const dial = async (
    ws: WebSocket,
    req: IncomingMessage,
    caller: CapCaller,
    address: DialAddress,
    startedAt: number,
  ): Promise<void> => {
    const user = userOf(req)
    const mine = [...sessions.values()].filter((s) => s.userId === caller.userId)
    const tags = { hostId: address.hostId }
    // The owner's own count is checked before anything of the host is read.
    if (mine.filter((s) => s.hostId === address.hostId).length >= limits.perHost)
      return refuse(ws, user, 'too-many-terminals-host', tags, startedAt)
    if (mine.length >= limits.perUser)
      return refuse(ws, user, 'too-many-terminals-user', tags, startedAt)
    if (sessions.size >= limits.hub) return refuse(ws, user, 'too-many-terminals', tags, startedAt)
    // Reserved now, so two dials racing through `prepare` cannot both take the last slot.
    const s = newSession(user, caller.userId, address.hostId, address.deviceName)
    const attachment: Attachment = { ws, cancelPing: null }
    s.attachment = attachment
    sessions.set(s.id, s)
    wireSocket(s, attachment)
    logger.info('net-terminal: opening', {
      tags: s.logTags,
      meta: { user, session: sid(s) },
    })
    touch(s)
    const prepared = await prepare(caller.userId, address.hostId)
    if (s.ended) return
    if (prepared.kind !== 'ready') return end(s, `refused:${prepared.reason}`)
    s.logTags = {
      hostId: address.hostId,
      nodeId: prepared.remoteNodeId ?? deps.ownNodeId,
    }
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
      if (!s.ended)
        end(s, `refused:${opened.reason}`, 'detail' in opened ? opened.detail : undefined)
      return
    }
    if (s.ended) {
      // The socket went away while the connection was being made.
      opened.shell.stream.destroy()
      opened.shell.close()
      return
    }
    s.shell = opened.shell
    sendTo(ws, {
      type: 'session',
      sessionId: s.id,
      graceMs,
      tailBytes,
      limits,
    })
    wireStream(s, opened.shell)
    logger.info('net-terminal: opened', {
      tags: s.logTags,
      meta: { user, session: sid(s) },
    })
    ws.resume()
  }

  const attach = (
    ws: WebSocket,
    req: IncomingMessage,
    caller: CapCaller,
    address: AttachAddress,
    startedAt: number,
  ): void => {
    const user = userOf(req)
    const s = sessions.get(address.sessionId)
    // A session still being opened has no id any client holds, so only a shell is found here.
    if (s === undefined || s.ended || s.shell === null)
      return refuse(
        ws,
        user,
        'session-gone',
        {},
        startedAt,
        address.sessionId.slice(0, SESSION_LOG_PREFIX),
      )
    // An administrator gets no exception: a shell is its owner's, whoever asks.
    if (s.userId !== caller.userId) {
      // A security event: someone holds an id that is not theirs.
      logger.warn('net-terminal: session not yours', {
        tags: s.logTags,
        meta: { user, session: sid(s) },
      })
      return refuse(ws, user, 'session-not-yours', s.logTags, startedAt, sid(s))
    }
    const previous = s.attachment
    if (previous !== null) {
      s.attachment = null
      stopPing(previous)
      sendTo(previous.ws, { type: 'error', reason: 'taken-over' })
      previous.ws.resume()
      if (previous.ws.readyState === previous.ws.OPEN) previous.ws.close(CLOSE_POLICY)
      if (s.paused) {
        s.paused = false
        s.shell.stream.resume()
      }
      logger.info('net-terminal: taken over', {
        tags: s.logTags,
        meta: { user, session: sid(s) },
      })
    }
    s.cancelGrace?.()
    s.cancelGrace = null
    s.detachedUntil = null
    // The shell is on this device now: the one it was open on no longer has it.
    s.deviceName = address.deviceName
    const attachment: Attachment = { ws, cancelPing: null }
    s.attachment = attachment
    wireSocket(s, attachment)
    const tail = s.ring.take()
    for (const frame of tail.frames) ws.send(frame, { binary: true })
    sendTo(ws, {
      type: 'attached',
      sessionId: s.id,
      replayedBytes: tail.bytes,
      truncated: tail.truncated,
    })
    logger.info('net-terminal: re-attached', {
      tags: s.logTags,
      meta: {
        user,
        session: sid(s),
        replayedBytes: tail.bytes,
        truncated: tail.truncated,
        exited: s.exited,
      },
    })
    if (s.exited) {
      // Its tail has been replayed once: the exit follows it, and the session is gone.
      end(s, 'exit')
      return
    }
    s.shell.resize({ cols: address.cols, rows: address.rows })
    touch(s)
    ws.resume()
  }

  const run = async (ws: WebSocket, req: IncomingMessage): Promise<void> => {
    const startedAt = now()
    const user = userOf(req)
    const caller = callerOf(req)
    const address = parseAddress(req.url)
    // Frames that arrive while the shell is still opening wait in the socket.
    ws.pause()
    if (caller === null) return refuse(ws, user, 'no-caller', {}, startedAt)
    if (address === null) return refuse(ws, user, 'bad-request', {}, startedAt)
    if (address.kind === 'attach') return attach(ws, req, caller, address, startedAt)
    await dial(ws, req, caller, address, startedAt)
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
    listShells: (userId) => {
      const own = [...sessions.values()].filter((s) => s.userId === userId)
      const shells: NetShell[] = own
        .filter((s) => s.shell !== null)
        .map((s) => ({
          sessionId: s.id,
          hostId: s.hostId,
          startedAt: s.startedAt,
          lastActivityAt: s.lastActivityAt,
          attached: s.attachment !== null,
          ...(s.deviceName !== null ? { deviceName: s.deviceName } : {}),
          ...(s.detachedUntil !== null ? { detachedUntil: s.detachedUntil } : {}),
          ...(s.exited ? { exited: { ...s.exit } } : {}),
        }))
      return {
        shells,
        limits,
        inUse: { user: own.length, hub: sessions.size },
      }
    },
    closeShell: (userId, sessionId) => {
      const s = sessions.get(sessionId)
      if (s === undefined || s.userId !== userId || s.shell === null) return false
      end(s, 'owner-close')
      return true
    },
    closeAll: () => {
      for (const s of [...sessions.values()]) end(s, 'shutdown')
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
