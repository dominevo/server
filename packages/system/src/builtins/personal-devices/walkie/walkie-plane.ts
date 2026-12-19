/**
 * The walkie data plane (planning#1305): two WebSocket routes under `walkie/<sessionId>/`,
 * gated by the device extension credential. The hub verified the credential and wrote the
 * caller headers; this decides what the bound device may do:
 *
 * - `send`: only the session's sender device.
 * - `listen?lt=<token>`: only the receiver the one-shot token was issued to.
 *
 * Binary messages are 160-byte µ-law frames, text messages JSON control. Every refusal and every
 * drop is a log line tagged with the device.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import {
  CALLER_DEVICE_BINDING_HEADER,
  type DataPlaneHandler,
  type DataPlaneUpgradeHandler,
  type IScopedLogger,
  WALKIE_CODEC,
  WALKIE_FRAME_MS,
  type WalkieControl,
  WalkieControlSchema,
  type WalkieEndReason,
} from '@dominevo/types'
import { type RawData, type WebSocket, WebSocketServer } from 'ws'
import type { WalkieSessions } from './walkie-sessions.js'

/** A listener whose socket holds more than this unsent is dropped a frame at a time (and logged once). */
const LISTENER_BACKLOG_BYTES = 64 * 1024

export interface WalkiePlaneDeps {
  readonly logger: IScopedLogger
  readonly sessions: Pick<
    WalkieSessions,
    'get' | 'endReason' | 'redeemListenToken' | 'listen' | 'pushFrame' | 'end' | 'attachSender'
  >
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name]
  return Array.isArray(value) ? value[0] : value
}

const STATUS_TEXT: Readonly<Record<number, string>> = {
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
}

function refuseSocket(socket: Duplex, status: number, reason: string): void {
  const body = JSON.stringify({ reason })
  socket.write(
    `HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? 'Error'}\r\n` +
      `Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
  )
  socket.destroy()
}

function sendControl(ws: WebSocket, control: WalkieControl): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(control))
}

/** The plain HTTP side: this plane only speaks WebSocket. */
export const walkieHttpHandler: DataPlaneHandler = (_req: IncomingMessage, res: ServerResponse) => {
  res.writeHead(426, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify({ reason: 'upgrade-required' }))
}

export function createWalkieUpgradeHandler(deps: WalkiePlaneDeps): DataPlaneUpgradeHandler {
  const { logger, sessions } = deps
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 })

  return (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://hub.invalid')
    const [sessionId, route, extra] = url.pathname
      .split('/')
      .filter((part) => part.length > 0)
      .map((part) => decodeURIComponent(part))
    const binding = Number(header(req, CALLER_DEVICE_BINDING_HEADER))
    if (!Number.isInteger(binding) || binding <= 0) {
      logger.info('walkie socket refused: not a device credential', {
        meta: { reason: 'scope', sessionId },
      })
      return refuseSocket(socket, 403, 'scope')
    }
    const tags = { deviceId: binding }
    const session = sessionId === undefined ? null : sessions.get(sessionId)
    if (sessionId === undefined || session === null || extra !== undefined) {
      logger.info('walkie socket refused: unknown session', {
        tags,
        meta: { reason: 'unknown', sessionId },
      })
      return refuseSocket(socket, 404, 'unknown')
    }
    if (route === 'send') {
      if (session.sender.deviceId !== binding || sessions.endReason(sessionId) !== null) {
        logger.warn('walkie send refused', {
          tags,
          meta: {
            reason: session.sender.deviceId !== binding ? 'not-sender' : 'ended',
            sessionId,
          },
        })
        return refuseSocket(socket, 403, 'not-sender')
      }
      if (!sessions.attachSender(sessionId)) {
        logger.warn('walkie send refused: the sender is already on this session', {
          tags,
          meta: { reason: 'sender-attached', sessionId },
        })
        return refuseSocket(socket, 409, 'sender-attached')
      }
      wss.handleUpgrade(req, socket, head, (ws) => serveSender(ws, sessionId, binding))
      return
    }
    if (route === 'listen') {
      const receiver = sessions.redeemListenToken(sessionId, url.searchParams.get('lt') ?? '')
      if (receiver === null || receiver !== binding) {
        logger.warn('walkie listen refused: the token is not this device\'s, or was used', {
          tags,
          meta: { reason: 'listen-token', sessionId },
        })
        return refuseSocket(socket, 403, 'listen-token')
      }
      wss.handleUpgrade(req, socket, head, (ws) => serveListener(ws, sessionId, binding))
      return
    }
    logger.info('walkie socket refused: unknown route', { tags, meta: { sessionId, route } })
    return refuseSocket(socket, 404, 'unknown')
  }

  function serveSender(ws: WebSocket, sessionId: string, deviceId: number): void {
    const tags = { deviceId }
    const sub = sessions.listen(sessionId, (event) => {
      if (event.kind !== 'ended') return
      sendControl(ws, { t: 'ended', reason: event.reason })
      ws.close()
    })
    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (isBinary) {
        if (!(data instanceof Buffer) || !sessions.pushFrame(sessionId, data)) {
          logger.debug('walkie frame not accepted', { tags, meta: { sessionId } })
        }
        return
      }
      const control = WalkieControlSchema.safeParse(safeJson(data.toString()))
      if (control.success && control.data.t === 'end') sessions.end(sessionId, 'released')
      else logger.warn('walkie sender sent an unusable message', { tags, meta: { sessionId } })
    })
    ws.once('close', () => {
      sub?.unsubscribe()
      // Closing the socket gives the floor back.
      sessions.end(sessionId, 'released')
    })
    ws.on('error', (err: Error) =>
      logger.warn('walkie sender socket error', { tags, meta: { sessionId, error: err.message } }),
    )
  }

  function serveListener(ws: WebSocket, sessionId: string, deviceId: number): void {
    const tags = { deviceId }
    const session = sessions.get(sessionId)
    const endedAlready = sessions.endReason(sessionId)
    if (session === null || endedAlready !== null) {
      sendControl(ws, { t: 'ended', reason: endedAlready ?? 'revoked' })
      ws.close()
      return
    }
    let overloaded = false
    const finish = (reason: WalkieEndReason): void => {
      sendControl(ws, { t: 'ended', reason })
      ws.close()
    }
    const joined = sessions.listen(sessionId, (event) => {
      if (event.kind === 'ended') return finish(event.reason)
      if (ws.bufferedAmount > LISTENER_BACKLOG_BYTES) {
        if (!overloaded) {
          overloaded = true
          logger.warn('walkie listener cannot keep up: frames are dropped', {
            tags,
            meta: { sessionId, bufferedAmount: ws.bufferedAmount },
          })
        }
        return
      }
      ws.send(event.frame)
    })
    if (joined === null) {
      finish('revoked')
      return
    }
    sendControl(ws, {
      t: 'hello',
      codec: WALKIE_CODEC,
      frameMs: WALKIE_FRAME_MS,
      replay: joined.replay.length,
      from: session.sender,
    })
    for (const frame of joined.replay) ws.send(frame)
    ws.once('close', () => joined.unsubscribe())
    ws.on('error', (err: Error) =>
      logger.warn('walkie listener socket error', { tags, meta: { sessionId, error: err.message } }),
    )
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
