/** The few Docker Engine calls the macvlan helper needs, over the unix socket. */
import { existsSync } from 'node:fs'
import { request } from 'node:http'

export const DOCKER_SOCKET = '/var/run/docker.sock'
const TIMEOUT_MS = 30_000
/** A cold image pull streams for as long as the registry takes. */
const PULL_TIMEOUT_MS = 600_000

export function timeoutFor(path: string): number {
  return path.startsWith('/images/create') ? PULL_TIMEOUT_MS : TIMEOUT_MS
}

/** One JSON document, or a stream of them (one per line, as a pull reports progress), or plain text. */
export function parseDockerBody(text: string): unknown {
  if (text.length === 0) return null
  try {
    return JSON.parse(text)
  } catch {
    const lines = text.split('\n').filter((line) => line.trim().length > 0)
    try {
      return lines.map((line): unknown => JSON.parse(line))
    } catch {
      return text
    }
  }
}

/** The failure a streamed pull reported (an `error` / `errorDetail` line), or null when it completed. */
export function pullFailure(body: unknown): string | null {
  if (!Array.isArray(body)) return null
  for (const line of body) {
    if (typeof line !== 'object' || line === null) continue
    const error: unknown = 'error' in line ? line.error : undefined
    const detail: unknown = 'errorDetail' in line ? line.errorDetail : undefined
    if (typeof error === 'string') return error
    if (detail !== undefined && detail !== null) return JSON.stringify(detail)
  }
  return null
}

export interface DockerReply {
  readonly status: number
  readonly body: unknown
}

/** One Engine API call. Injected so the manager is testable without a daemon. */
export type DockerTransport = (
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
) => Promise<DockerReply>

export class DockerSocketMissingError extends Error {
  constructor(socketPath: string) {
    super(`Docker socket not found at ${socketPath}`)
  }
}

export function createSocketTransport(socketPath: string = DOCKER_SOCKET): DockerTransport {
  return (method, path, body) =>
    new Promise<DockerReply>((resolve, reject) => {
      if (!existsSync(socketPath)) {
        reject(new DockerSocketMissingError(socketPath))
        return
      }
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body))
      const req = request(
        {
          socketPath,
          method,
          path,
          headers:
            payload === null
              ? {}
              : { 'Content-Type': 'application/json', 'Content-Length': payload.length },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8')
            resolve({ status: res.statusCode ?? 0, body: parseDockerBody(text) })
          })
        },
      )
      req.setTimeout(timeoutFor(path), () => req.destroy(new Error('Docker API timeout')))
      req.on('error', reject)
      if (payload !== null) req.write(payload)
      req.end()
    })
}
