/** D1133: a `frameable` data-plane reply is framable by the hub's own origin only. */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { proxyToUpstream } from '../reverse-proxy.js'

const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))))
})
async function listen(s: Server): Promise<number> {
  servers.push(s)
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()))
  return (s.address() as AddressInfo).port
}

async function headersOf(frameable: boolean | undefined): Promise<Headers> {
  const up = await listen(
    createServer((_q, res) => {
      res
        .writeHead(200, {
          'content-type': 'text/html',
          'x-frame-options': 'DENY',
          'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
        })
        .end('<html></html>')
    }),
  )
  const hub = await listen(
    createServer((req, res) => {
      proxyToUpstream({
        baseUrl: `http://127.0.0.1:${up}`,
        principalHeaders: {},
        secret: 's',
        upstreamPath: '/',
        clientReq: req,
        clientRes: res,
        ...(frameable !== undefined ? { frameable } : {}),
      })
    }),
  )
  return (await fetch(`http://127.0.0.1:${hub}/`)).headers
}

describe('reverse-proxy frameable opt-in', () => {
  it('drops upstream framing headers and sets frame-ancestors self', async () => {
    const h = await headersOf(true)
    expect(h.get('x-frame-options')).toBeNull()
    expect(h.get('content-security-policy')).toBe("default-src 'self'; frame-ancestors 'self'")
  })
  it('leaves the upstream headers alone without the opt-in', async () => {
    const h = await headersOf(undefined)
    expect(h.get('x-frame-options')).toBe('DENY')
    expect(h.get('content-security-policy')).toContain("frame-ancestors 'none'")
  })
})
