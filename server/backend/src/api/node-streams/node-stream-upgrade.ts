/**
 * `/_kernel/node-stream` — the hub's WebSocket route for node streams
 * (planning#1168). Not a tRPC path and not an addon data plane: a kernel route
 * with its own gate. Each end of a session dials it with the one-use ticket
 * Moleculer handed it; the broker splices the two sockets.
 *
 * Request: `Authorization: Bearer <ticket token>` and
 * `X-Node-Stream-Hello: base64url(JSON {role, proof})`. No bearer is 401, an
 * unknown ticket 404, a used or expired one 410. A browser page cannot dial it:
 * any `Origin` header is refused, a bearer notwithstanding. Failed attempts are
 * counted per client address and the tenth in a minute is answered 429 until the
 * window clears, which makes guessing a 32-byte token and replaying a stolen one
 * equally unattractive.
 */
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer } from 'ws'
import {
  NodeStreamDialProofSchema,
  NodeStreamRoleSchema,
  type IScopedLogger,
} from '@dominevo/types'

import {
  NODE_STREAM_HELLO_HEADER,
  NODE_STREAM_WS_SERVER_OPTIONS,
  type NodeStreamBroker,
} from '@dominevo/server/system'
import { z } from 'zod'
import { hubNetworkPolicy } from '../../auth/auth-network-policy.js'

export const NODE_STREAM_ROUTE = '/_kernel/node-stream'
export { NODE_STREAM_HELLO_HEADER }
/** Failed attempts one client address may make per window before it is answered 429. */
export const NODE_STREAM_MAX_FAILURES = 10
export const NODE_STREAM_FAILURE_WINDOW_MS = 60_000
const MAX_TRACKED_ADDRESSES = 1_024

const HelloSchema = z.object({ role: NodeStreamRoleSchema, proof: NodeStreamDialProofSchema })

export type NodeStreamUpgradeHandler = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
) => boolean

export interface NodeStreamUpgradeDeps {
  readonly broker: Pick<NodeStreamBroker, 'redeem' | 'arrive'>
  readonly logger: IScopedLogger
  readonly now?: () => number
}

/** Who dials: the address the log names and the key its failures are counted against. */
interface DialOrigin {
  readonly remote: string
  readonly limitKey: string
}

/** Failed attempts per client address inside a sliding window. */
export function createFailureLimiter(
  now: () => number,
  maxTracked: number = MAX_TRACKED_ADDRESSES,
): {
  blocked(address: string): boolean
  record(address: string): void
} {
  const failures = new Map<string, number[]>()
  const recent = (address: string): number[] => {
    const cutoff = now() - NODE_STREAM_FAILURE_WINDOW_MS
    const kept = (failures.get(address) ?? []).filter((at) => at > cutoff)
    if (kept.length === 0) failures.delete(address)
    else failures.set(address, kept)
    return kept
  }
  return {
    blocked: (address) => recent(address).length >= NODE_STREAM_MAX_FAILURES,
    record: (address) => {
      const kept = recent(address)
      // At the bound, the address that has been quiet longest goes; the others keep their count
      // (a flood of fresh addresses must not reset one that is already blocked).
      if (failures.size >= maxTracked && !failures.has(address)) {
        const oldest = failures.keys().next()
        if (!oldest.done) failures.delete(oldest.value)
      }
      // Re-insert so the Map's order is least-recently-failed first.
      failures.delete(address)
      failures.set(address, [...kept, now()])
    },
  }
}

function bearerOf(request: IncomingMessage): string | null {
  const header = request.headers.authorization
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null
  const token = header.slice('Bearer '.length).trim()
  return token.length > 0 ? token : null
}

function parseHello(request: IncomingMessage): z.infer<typeof HelloSchema> | null {
  const header = request.headers[NODE_STREAM_HELLO_HEADER]
  if (typeof header !== 'string') return null
  try {
    const parsed = HelloSchema.safeParse(
      JSON.parse(Buffer.from(header, 'base64url').toString('utf8')),
    )
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function respond(socket: Duplex, status: string): void {
  socket.on('error', () => undefined)
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.end()
}

const STATUS_TEXT: Readonly<Record<number, string>> = {
  401: '401 Unauthorized',
  403: '403 Forbidden',
  404: '404 Not Found',
  410: '410 Gone',
  429: '429 Too Many Requests',
}

export function createNodeStreamUpgradeHandler(
  deps: NodeStreamUpgradeDeps,
): NodeStreamUpgradeHandler {
  const limiter = createFailureLimiter(deps.now ?? Date.now)
  const wss = new WebSocketServer({ noServer: true, ...NODE_STREAM_WS_SERVER_OPTIONS })

  const refuse = (
    socket: Duplex,
    status: number,
    address: DialOrigin,
    why: string,
    countFailure = true,
  ): void => {
    if (countFailure) limiter.record(address.limitKey)
    deps.logger.warn('node stream dial refused', { meta: { status, why, remote: address.remote } })
    respond(socket, STATUS_TEXT[status] ?? '400 Bad Request')
  }

  return (request, socket, head) => {
    const pathname = (request.url ?? '').split('?')[0]
    if (pathname !== NODE_STREAM_ROUTE) return false
    const client = hubNetworkPolicy().clientAddress(request)
    const address: DialOrigin = {
      remote: client.ip ?? 'unknown',
      limitKey: client.limitKey ?? 'unknown',
    }
    if (limiter.blocked(address.limitKey)) {
      refuse(socket, 429, address, 'too many failed attempts', false)
      return true
    }
    if (request.headers.origin !== undefined) {
      refuse(socket, 403, address, 'a browser origin cannot dial a node stream')
      return true
    }
    const token = bearerOf(request)
    if (token === null) {
      refuse(socket, 401, address, 'no bearer ticket')
      return true
    }
    const hello = parseHello(request)
    if (hello === null) {
      refuse(socket, 401, address, 'no valid hello (role and proof)')
      return true
    }
    void deps.broker.redeem({ token, role: hello.role, proof: hello.proof }).then(
      (result) => {
        if (result.kind === 'refused') {
          refuse(socket, result.status, address, result.code)
          return
        }
        wss.handleUpgrade(request, socket, head, (ws) => {
          deps.broker.arrive(result.sessionId, result.role, ws)
        })
      },
      (cause: unknown) => {
        deps.logger.error('node stream redeem failed', {
          meta: {
            remote: address.remote,
            reason: cause instanceof Error ? cause.message : String(cause),
          },
        })
        respond(socket, '500 Internal Server Error')
      },
    )
    return true
  }
}
