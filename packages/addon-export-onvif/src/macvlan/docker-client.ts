/** The few Docker Engine calls the macvlan helper needs, over the unix socket. */
import { existsSync } from 'node:fs'
import { request } from 'node:http'

export const DOCKER_SOCKET = '/var/run/docker.sock'
const TIMEOUT_MS = 30_000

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
            let parsed: unknown = text
            try {
              parsed = text.length > 0 ? JSON.parse(text) : null
            } catch {
              // a non-JSON reply (plain error text) is kept as text
            }
            resolve({ status: res.statusCode ?? 0, body: parsed })
          })
        },
      )
      req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('Docker API timeout')))
      req.on('error', reject)
      if (payload !== null) req.write(payload)
      req.end()
    })
}
