/** D1133: an upstream that refuses the upgrade is relayed as a well-formed HTTP reply. */
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { proxyUpgradeToUpstream } from '../reverse-proxy.js'

const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))))
})

function portOf(s: Server): number {
  const addr = s.address()
  if (addr === null || typeof addr === 'string') throw new Error('not listening')
  return addr.port
}

async function listen(s: Server): Promise<number> {
  servers.push(s)
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()))
  return portOf(s)
}

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
    withTags: () => l,
  }
  return l
}

describe('proxyUpgradeToUpstream non-101 relay', () => {
  it('relays a chunked 503 as a well-formed reply with the body intact', async () => {
    const body = 'x'.repeat(50_000)
    const up = await listen(
      createServer((_req, res) => {
        res.writeHead(503, { 'content-type': 'text/plain' })
        res.write(body.slice(0, 20_000))
        setTimeout(() => res.end(body.slice(20_000)), 20)
      }),
    )
    const hub = createServer()
    hub.on('upgrade', (req, socket, head) =>
      proxyUpgradeToUpstream({
        baseUrl: `http://127.0.0.1:${up}`,
        secret: 's',
        upstreamPath: '/x',
        clientReq: req,
        socket,
        head,
        principalHeaders: {},
        logger: logger(),
        addonId: 'dash',
      }),
    )
    const hubPort = await listen(hub)
    const result = await new Promise<{ status: number; text: string; chunked: boolean }>(
      (resolve, reject) => {
        const req = request({
          host: '127.0.0.1',
          port: hubPort,
          headers: { connection: 'Upgrade', upgrade: 'websocket' },
        })
        req.on('response', (res) => {
          let text = ''
          res.setEncoding('utf8')
          res.on('data', (d: string) => (text += d))
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              text,
              chunked: res.headers['transfer-encoding'] !== undefined,
            }),
          )
          res.on('error', reject)
        })
        req.on('error', reject)
        req.end()
      },
    )
    expect(result.status).toBe(503)
    expect(result.chunked).toBe(false)
    expect(result.text).toBe(body)
  })
})
