/**
 * Splice two node-stream WebSockets in hub-main (planning#1168).
 *
 * Both ends are `ws` SERVER-side sockets the hub terminated; two WS clients
 * cannot be raw-piped (both mask), so binary payload is forwarded message by
 * message. Backpressure (D447) is per direction: when the receiving socket's
 * `bufferedAmount` passes the high-water mark the SENDING socket is paused, so
 * the sender's kernel buffer fills and its own writer is told to wait. Nothing
 * is queued here beyond one high-water mark per direction.
 *
 * Every exit goes through ONE idempotent teardown that closes both sockets
 * with a close code and the reason, and logs it.
 */
import type { IScopedLogger, NodeStreamEnd, NodeStreamEndReason } from '@dominevo/types'
import {
  NODE_STREAM_IDLE_MS,
  NODE_STREAM_MAX_FRAME_BYTES,
  NODE_STREAM_PING_INTERVAL_MS,
  NODE_STREAM_PONG_TIMEOUT_MS,
  NODE_STREAM_STALL_MS,
} from '@dominevo/types/addon'
import type { ClientOptions, RawData, ServerOptions, WebSocket } from 'ws'
import {
  NODE_STREAM_CONTROL_FRAME_MAX_BYTES,
  closeCodeFor,
  decodeControlFrame,
  encodeControlFrame,
} from './node-stream-control.js'

/** Options every node-stream `WebSocketServer` must be built with: the frame bound is `maxPayload`. */
export const NODE_STREAM_WS_SERVER_OPTIONS: Pick<
  ServerOptions,
  'maxPayload' | 'perMessageDeflate'
> = { maxPayload: NODE_STREAM_MAX_FRAME_BYTES, perMessageDeflate: false }

/** The same two bounds for a node-stream `WebSocket` CLIENT (an addon's dial). */
export const NODE_STREAM_WS_CLIENT_OPTIONS: Pick<
  ClientOptions,
  'maxPayload' | 'perMessageDeflate'
> = { maxPayload: NODE_STREAM_MAX_FRAME_BYTES, perMessageDeflate: false }

/** Bytes a receiving socket may hold unsent before its sender is paused. */
export const NODE_STREAM_HIGH_WATER_BYTES: number = 256 * 1024

export interface NodeStreamSpliceTimings {
  readonly stallMs: number
  readonly idleMs: number
  readonly pingIntervalMs: number
  readonly pongTimeoutMs: number
}

export const DEFAULT_SPLICE_TIMINGS: NodeStreamSpliceTimings = {
  stallMs: NODE_STREAM_STALL_MS,
  idleMs: NODE_STREAM_IDLE_MS,
  pingIntervalMs: NODE_STREAM_PING_INTERVAL_MS,
  pongTimeoutMs: NODE_STREAM_PONG_TIMEOUT_MS,
}

export interface NodeStreamSpliceOptions {
  readonly sessionId: string
  readonly purpose: string
  readonly addonId: string
  readonly openerNodeId: string
  readonly offererNodeId: string
  readonly logger: IScopedLogger
  readonly timings?: NodeStreamSpliceTimings
  readonly highWaterBytes?: number
  readonly now?: () => number
}

export interface NodeStreamSplice {
  readonly sessionId: string
  /** Ends the session; idempotent. */
  end(reason: NodeStreamEndReason): void
  readonly ended: Promise<NodeStreamEnd>
}

interface Direction {
  readonly from: WebSocket
  readonly to: WebSocket
  /** Counts payload bytes that crossed in this direction. */
  bytes: number
  paused: boolean
  /** The sender ended its writable side: no more payload may follow from it. */
  halfClosed: boolean
  stallTimer: NodeJS.Timeout | null
}

/** Time a closing socket gets to finish the close handshake before it is cut. */
const CLOSE_GRACE_MS = 2_000

/**
 * Close with a code. A socket held PAUSED (a lone end, or a backpressured
 * sender) would never read the peer's close frame, so it is resumed first; and
 * a peer that never answers is terminated after a grace, not after `ws`'s 30 s.
 */
export function closeNodeStreamSocket(ws: WebSocket, code: number, reason: string): void {
  if (ws.readyState === ws.CLOSED) return
  if (ws.readyState === ws.CONNECTING) {
    ws.terminate()
    return
  }
  ws.resume()
  ws.close(code, reason)
  setTimeout(() => ws.terminate(), CLOSE_GRACE_MS).unref()
}

const FRAME_TOO_LARGE_CODE = 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH'

function payloadLength(data: RawData): number {
  if (Array.isArray(data)) return data.reduce((n, b) => n + b.length, 0)
  return data.byteLength
}

function rawText(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  return Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data).toString('utf8')
}

function errorCode(err: Error): string | undefined {
  return 'code' in err && typeof err.code === 'string' ? err.code : undefined
}

export function spliceNodeStreams(
  opener: WebSocket,
  offerer: WebSocket,
  options: NodeStreamSpliceOptions,
): NodeStreamSplice {
  const timings = options.timings ?? DEFAULT_SPLICE_TIMINGS
  const highWater = options.highWaterBytes ?? NODE_STREAM_HIGH_WATER_BYTES
  const now = options.now ?? Date.now
  const startedAt = now()
  const tags = { nodeId: options.openerNodeId }
  const baseMeta = {
    sessionId: options.sessionId,
    purpose: options.purpose,
    addonId: options.addonId,
    openerNodeId: options.openerNodeId,
    offererNodeId: options.offererNodeId,
  }

  const up: Direction = {
    from: opener,
    to: offerer,
    bytes: 0,
    paused: false,
    halfClosed: false,
    stallTimer: null,
  }
  const down: Direction = {
    from: offerer,
    to: opener,
    bytes: 0,
    paused: false,
    halfClosed: false,
    stallTimer: null,
  }
  let finished = false
  let lastActivity = startedAt
  let idleTimer: NodeJS.Timeout | null = null
  let pingTimer: NodeJS.Timeout | null = null
  let pongTimer: NodeJS.Timeout | null = null
  const awaitingPong = new Set<WebSocket>()
  /** Ends that carried data since they last answered a ping: their pong queues behind it. */
  const owedBytes = new Set<WebSocket>()
  let resolveEnded: (end: NodeStreamEnd) => void = () => undefined
  const ended = new Promise<NodeStreamEnd>((resolve) => {
    resolveEnded = resolve
  })

  const finish = (reason: NodeStreamEndReason): void => {
    if (finished) return
    finished = true
    for (const t of [idleTimer, pongTimer, up.stallTimer, down.stallTimer]) {
      if (t) clearTimeout(t)
    }
    if (pingTimer) clearInterval(pingTimer)
    const end: NodeStreamEnd = {
      reason,
      bytesIn: down.bytes,
      bytesOut: up.bytes,
      durationMs: now() - startedAt,
    }
    const code = closeCodeFor(reason)
    for (const ws of [opener, offerer]) {
      if (ws.readyState === ws.OPEN) ws.send(encodeControlFrame({ type: 'end', reason }))
      closeNodeStreamSocket(ws, code, reason)
    }
    const level = reason === 'closed-local' || reason === 'closed-remote' ? 'info' : 'warn'
    options.logger[level]('node stream ended', {
      tags,
      meta: { ...baseMeta, ...end },
    })
    if (end.bytesIn + end.bytesOut === 0) {
      options.logger.warn('node stream spliced and carried zero bytes', {
        tags,
        meta: { ...baseMeta, reason },
      })
    }
    resolveEnded(end)
  }

  const touch = (): void => {
    lastActivity = now()
  }

  const armIdle = (): void => {
    idleTimer = setTimeout(
      () => {
        const quiet = now() - lastActivity
        if (quiet >= timings.idleMs) finish('idle-timeout')
        else {
          idleTimer = null
          armIdle()
        }
      },
      Math.max(1, timings.idleMs - (now() - lastActivity)),
    )
  }

  const pauseFor = (dir: Direction): void => {
    if (dir.paused || finished) return
    dir.paused = true
    dir.from.pause()
    dir.stallTimer = setTimeout(() => finish('stalled'), timings.stallMs)
  }

  const resumeIfDrained = (dir: Direction): void => {
    if (!dir.paused || finished) return
    if (dir.to.bufferedAmount > highWater / 2) return
    dir.paused = false
    if (dir.stallTimer) clearTimeout(dir.stallTimer)
    dir.stallTimer = null
    dir.from.resume()
  }

  const wire = (dir: Direction): void => {
    dir.from.on('message', (data, isBinary) => {
      if (finished) return
      if (!isBinary) {
        // Refuse before decoding: an oversized text frame is never turned into a string.
        const decoded =
          payloadLength(data) > NODE_STREAM_CONTROL_FRAME_MAX_BYTES
            ? ({ kind: 'invalid', detail: 'control frame too large' } as const)
            : decodeControlFrame(rawText(data))
        if (decoded.kind === 'frame' && decoded.frame.type === 'half-close' && !dir.halfClosed) {
          touch()
          dir.halfClosed = true
          // Same socket, same order: the peer sees it behind every byte already forwarded.
          dir.to.send(encodeControlFrame({ type: 'half-close' }), (err) => {
            if (err) finish('error')
          })
          // Both directions finished cleanly: nothing more can flow.
          if (up.halfClosed && down.halfClosed) finish('closed-local')
          return
        }
        options.logger.warn('node stream endpoint sent a text frame', { tags, meta: baseMeta })
        finish('error')
        return
      }
      if (dir.halfClosed) {
        options.logger.warn('node stream endpoint wrote after half-close', { tags, meta: baseMeta })
        finish('error')
        return
      }
      touch()
      dir.bytes += payloadLength(data)
      dir.to.send(data, { binary: true }, (err) => {
        if (err) finish('error')
        else resumeIfDrained(dir)
      })
      // Both ends: the receiver's pong queues behind what was sent to it, the sender's behind
      // what it sent that the hub has not read (it may be paused).
      owedBytes.add(dir.to)
      owedBytes.add(dir.from)
      if (dir.to.bufferedAmount > highWater) pauseFor(dir)
    })
    dir.from.on('error', (err) => {
      options.logger.warn('node stream socket error', {
        tags,
        meta: { ...baseMeta, err: err.message },
      })
      finish(errorCode(err) === FRAME_TOO_LARGE_CODE ? 'frame-too-large' : 'error')
    })
    dir.from.on('close', () => finish('closed-remote'))
    dir.from.on('pong', () => {
      awaitingPong.delete(dir.from)
      owedBytes.delete(dir.from)
      if (awaitingPong.size === 0 && pongTimer) {
        clearTimeout(pongTimer)
        pongTimer = null
      }
    })
  }

  wire(up)
  wire(down)

  // A direction paused for backpressure has TWO ends that cannot read their sockets for a
  // while: the sender (the hub paused it) and the slow receiver (its own buffer is full, so its
  // socket is paused too). Neither can answer a ping, so while a direction is paused liveness
  // is the stall bound (`pauseFor`, 30 s), not the pong deadline: the deadline is held back.
  // A consumer that is draining without being paused at this instant is the same case: its
  // pong queues behind the bytes it carried since its last pong, so while such an end is
  // still owed those bytes the deadline is held back, bounded by the stall time since the ping.
  const armPongDeadline = (pingedAt: number = now()): void => {
    const hold = (): boolean => {
      if (up.paused || down.paused) return true
      if (now() - pingedAt >= timings.stallMs) return false
      return [...awaitingPong].some((ws) => owedBytes.has(ws))
    }
    pongTimer = setTimeout(() => {
      pongTimer = null
      if (finished) return
      if (hold()) armPongDeadline(pingedAt)
      else finish('peer-lost')
    }, timings.pongTimeoutMs)
  }

  // Ping both ends; the deadline clears only when BOTH answered.
  pingTimer = setInterval(() => {
    if (finished || awaitingPong.size > 0) return
    awaitingPong.add(opener)
    awaitingPong.add(offerer)
    opener.ping()
    offerer.ping()
    armPongDeadline()
  }, timings.pingIntervalMs)

  armIdle()
  opener.send(encodeControlFrame({ type: 'spliced' }))
  offerer.send(encodeControlFrame({ type: 'spliced' }))
  opener.resume()
  offerer.resume()
  options.logger.info('node stream spliced', { tags, meta: baseMeta })

  return {
    sessionId: options.sessionId,
    end: finish,
    ended,
  }
}
