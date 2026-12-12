/**
 * One end of a node stream, as the addon sees it (planning#1168): a binary
 * `Duplex` over the WebSocket the end dialled to hub-main.
 *
 * Binary frames are payload, text frames are kernel control (`spliced`, `half-close`, `end`)
 * and never reach the consumer. Backpressure (D447) both ways: the readable
 * pauses the socket when its buffer is full and resumes it on `_read`; a write
 * completes only when the socket took the bytes, and a write not taken within
 * the stall window ends the session `stalled`.
 *
 * The stream is created with NO reader attached (D597). It is never put into
 * flowing mode here: bytes the peer already sent wait in the readable buffer
 * (bounded, then the socket pauses) until the consumer reads.
 */
import { Duplex } from 'node:stream'
import type {
  IScopedLogger,
  NodeStreamEnd,
  NodeStreamEndReason,
  NodeStreamSession,
} from '@dominevo/types'
import { NODE_STREAM_STALL_MS, NODE_STREAM_WRITE_CHUNK_BYTES } from '@dominevo/types/addon'
import type { RawData, WebSocket } from 'ws'
import { closeCodeFor, decodeControlFrame, encodeControlFrame } from './node-stream-control.js'
import { closeNodeStreamSocket } from './node-stream-splice.js'

const STREAM_HIGH_WATER_BYTES = NODE_STREAM_WRITE_CHUNK_BYTES * 4
const FRAME_TOO_LARGE_CODE = 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH'

export type SplicedOutcome =
  | { readonly kind: 'spliced' }
  | { readonly kind: 'ended'; readonly end: NodeStreamEnd }

export interface NodeStreamEndpoint {
  readonly session: NodeStreamSession
  /** Resolves when the hub reported `spliced`, or with the end when the session ended first. */
  readonly spliced: Promise<SplicedOutcome>
  /** Ends the session with any reason (the facility's `shutdown`); idempotent. */
  endWith(reason: NodeStreamEndReason): void
}

export interface NodeStreamEndpointOptions {
  readonly sessionId: string
  readonly logger: IScopedLogger
  readonly nodeId: string
  readonly stallMs?: number
  readonly now?: () => number
}

function bufferOf(data: RawData): Buffer {
  if (Array.isArray(data)) return Buffer.concat(data)
  return Buffer.isBuffer(data) ? data : Buffer.from(data)
}

function errorCodeOf(err: Error): string | undefined {
  return 'code' in err && typeof err.code === 'string' ? err.code : undefined
}

export function createNodeStreamEndpoint(
  ws: WebSocket,
  options: NodeStreamEndpointOptions,
): NodeStreamEndpoint {
  const now = options.now ?? Date.now
  const stallMs = options.stallMs ?? NODE_STREAM_STALL_MS
  const startedAt = now()
  const tags = { nodeId: options.nodeId }
  let bytesIn = 0
  let bytesOut = 0
  let finished = false
  let remoteReason: NodeStreamEndReason | null = null
  let resolveEnded: (end: NodeStreamEnd) => void = () => undefined
  let resolveSpliced: (outcome: SplicedOutcome) => void = () => undefined
  const ended = new Promise<NodeStreamEnd>((resolve) => {
    resolveEnded = resolve
  })
  const spliced = new Promise<SplicedOutcome>((resolve) => {
    resolveSpliced = resolve
  })

  const finish = (reason: NodeStreamEndReason): void => {
    if (finished) return
    finished = true
    const end: NodeStreamEnd = { reason, bytesIn, bytesOut, durationMs: now() - startedAt }
    closeNodeStreamSocket(ws, closeCodeFor(reason), reason)
    options.logger.info('node stream end ended', {
      tags,
      meta: { sessionId: options.sessionId, ...end },
    })
    resolveEnded(end)
    resolveSpliced({ kind: 'ended', end })
  }

  const duplex = new Duplex({
    highWaterMark: STREAM_HIGH_WATER_BYTES,
    read: () => {
      ws.resume()
    },
    write: (chunk: Buffer, _encoding, callback) => {
      if (finished) {
        callback(new Error('the node stream has ended'))
        return
      }
      const stall = setTimeout(() => finish('stalled'), stallMs)
      const sendFrom = (offset: number): void => {
        if (offset >= chunk.length) {
          clearTimeout(stall)
          bytesOut += chunk.length
          callback()
          return
        }
        ws.send(
          chunk.subarray(offset, offset + NODE_STREAM_WRITE_CHUNK_BYTES),
          { binary: true },
          (err) => {
            if (err) {
              clearTimeout(stall)
              finish('error')
              callback(err)
              return
            }
            sendFrom(offset + NODE_STREAM_WRITE_CHUNK_BYTES)
          },
        )
      }
      sendFrom(0)
    },
    // `end()` is a HALF close: every byte written before it is delivered, and the other
    // direction keeps working. The hub closes both sockets once both ends have half-closed.
    final: (callback) => {
      if (finished) {
        callback()
        return
      }
      ws.send(encodeControlFrame({ type: 'half-close' }), (err) => {
        if (err) finish('error')
        callback(err ?? undefined)
      })
    },
    destroy: (error, callback) => {
      finish(error === null ? 'closed-local' : 'error')
      callback(error)
    },
  })

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      const payload = bufferOf(data)
      bytesIn += payload.length
      if (!duplex.push(payload)) ws.pause()
      return
    }
    const decoded = decodeControlFrame(bufferOf(data).toString('utf8'))
    if (decoded.kind === 'invalid') {
      options.logger.warn('node stream: unreadable control frame', {
        tags,
        meta: { sessionId: options.sessionId, detail: decoded.detail },
      })
      return
    }
    if (decoded.frame.type === 'spliced') resolveSpliced({ kind: 'spliced' })
    else if (decoded.frame.type === 'half-close') duplex.push(null)
    else remoteReason = decoded.frame.reason
  })
  ws.on('error', (err) => {
    options.logger.warn('node stream socket error', {
      tags,
      meta: { sessionId: options.sessionId, err: err.message },
    })
    finish(errorCodeOf(err) === FRAME_TOO_LARGE_CODE ? 'frame-too-large' : 'error')
    duplex.push(null)
  })
  ws.on('close', () => {
    finish(remoteReason ?? 'closed-remote')
    duplex.push(null)
  })

  const endWith = (reason: NodeStreamEndReason): void => {
    finish(reason)
    duplex.destroy()
  }

  return {
    session: {
      sessionId: options.sessionId,
      stream: duplex,
      end: (reason = 'closed-local') => endWith(reason),
      ended,
    },
    spliced,
    endWith,
  }
}
