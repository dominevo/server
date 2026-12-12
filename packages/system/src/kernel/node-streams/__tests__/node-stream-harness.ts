/**
 * Real loopback harness for node-stream specs: an `http` server whose upgrade
 * handler is the shape the hub route will have (bearer token -> broker.redeem
 * -> handleUpgrade -> broker.arrive), with NO fakes between the sockets.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { once } from 'node:events'
import type {
  IScopedLogger,
  LogExtras,
  NodeStreamDialProof,
  NodeStreamEnd,
  NodeStreamRole,
} from '@dominevo/types'
import { WebSocket, WebSocketServer } from 'ws'
import {
  createNodeStreamBroker,
  type NodeStreamBroker,
  type NodeStreamBrokerOptions,
  type VerifyProof,
} from '../node-stream-broker.js'
import { NODE_STREAM_WS_SERVER_OPTIONS } from '../node-stream-splice.js'

export interface LogLine {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
  readonly extras?: LogExtras
}

export function recordingLogger(): { readonly logger: IScopedLogger; readonly lines: LogLine[] } {
  const lines: LogLine[] = []
  const make = (): IScopedLogger => ({
    debug: (message, extras) => void lines.push({ level: 'debug', message, extras }),
    info: (message, extras) => void lines.push({ level: 'info', message, extras }),
    warn: (message, extras) => void lines.push({ level: 'warn', message, extras }),
    error: (message, extras) => void lines.push({ level: 'error', message, extras }),
    child: () => make(),
    withTags: () => make(),
  })
  return { logger: make(), lines }
}

export const okProof: VerifyProof = () => ({ ok: true })

export function proofFor(
  sessionId: string,
  role: NodeStreamRole,
  timestampMs: number = Date.now(),
): NodeStreamDialProof {
  return {
    sessionId,
    role,
    hubCertSha256: 'AA:BB',
    timestampMs,
    leafPem: 'leaf',
    signature: 'c2ln',
  }
}

export interface Harness {
  readonly broker: NodeStreamBroker
  readonly lines: LogLine[]
  /** Server-side sockets as they arrived, by role. */
  readonly arrived: Map<string, WebSocket>
  readonly ends: Map<string, NodeStreamEnd>
  dial(
    token: string,
    role: NodeStreamRole,
    sessionId: string,
    clientOptions?: ConstructorParameters<typeof WebSocket>[2],
  ): WebSocket
  /** Resolves with the HTTP status of a refused upgrade. */
  dialRefused(token: string, role: NodeStreamRole, sessionId: string): Promise<number>
  close(): Promise<void>
}

export async function startHarness(
  brokerOptions: Partial<NodeStreamBrokerOptions> = {},
): Promise<Harness> {
  const { logger, lines } = recordingLogger()
  const arrived = new Map<string, WebSocket>()
  const ends = new Map<string, NodeStreamEnd>()
  const broker = createNodeStreamBroker({
    logger,
    verifyProof: okProof,
    onSessionEnded: (id, end) => void ends.set(id, end),
    ...brokerOptions,
  })
  const wss = new WebSocketServer({ noServer: true, ...NODE_STREAM_WS_SERVER_OPTIONS })
  const server: Server = createServer()
  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '')
    const role = req.headers['x-role'] === 'offerer' ? 'offerer' : 'opener'
    const sessionId = String(req.headers['x-session'] ?? '')
    const proof = proofFor(sessionId, role, Number(req.headers['x-ts'] ?? Date.now()))
    void broker.redeem({ token, role, proof }).then((result) => {
      if (result.kind === 'refused') {
        socket.end(`HTTP/1.1 ${result.status} ${result.code}\r\nConnection: close\r\n\r\n`)
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        arrived.set(`${result.sessionId}:${result.role}`, ws)
        broker.arrive(result.sessionId, result.role, ws)
      })
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('harness: no TCP address')
  const port = address.port
  const url = `ws://127.0.0.1:${port}/node-streams`
  const open: WebSocket[] = []
  return {
    broker,
    lines,
    arrived,
    ends,
    dial: (token, role, sessionId, clientOptions) => {
      const ws = new WebSocket(url, {
        maxPayload: 64 * 1024 * 1024,
        ...clientOptions,
        headers: { authorization: `Bearer ${token}`, 'x-role': role, 'x-session': sessionId },
      })
      open.push(ws)
      return ws
    },
    dialRefused: async (token, role, sessionId) => {
      const ws = new WebSocket(url, {
        headers: { authorization: `Bearer ${token}`, 'x-role': role, 'x-session': sessionId },
      })
      open.push(ws)
      return new Promise<number>((resolve) => {
        ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0))
        ws.on('error', () => undefined)
      })
    },
    close: async () => {
      broker.shutdown()
      for (const ws of open) ws.terminate()
      for (const ws of arrived.values()) ws.terminate()
      wss.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
