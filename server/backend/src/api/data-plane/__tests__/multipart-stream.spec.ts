/**
 * A request with parts goes through the hub to an addon's plane as the bytes the client sent, and a
 * streamed answer comes back line by line (planning#1563). The hub registers a multipart parser for
 * its own uploads on the same server; it must leave a plane's body alone.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { IScopedLogger } from '@dominevo/types'
import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { proxyToUpstream } from '../../../../../../packages/system/src/http/reverse-proxy.js'
import { dataPlaneReplayBody, registerFormBodyParser } from '../form-body.js'
import { registerRawBodyParsers } from '../raw-body-parsers.js'

const log: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn().mockReturnThis(),
  withTags: vi.fn().mockReturnThis(),
}

const closers: Array<() => Promise<void>> = []
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.()
})

function portOf(server: Server): number {
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return address.port
}

async function hubInFrontOf(
  answer: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<string> {
  const upstream = createServer(answer)
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  closers.push(
    () =>
      new Promise<void>((resolve) => {
        upstream.closeAllConnections()
        upstream.close(() => resolve())
      }),
  )
  const fastify = Fastify({ forceCloseConnections: true })
  registerFormBodyParser(fastify)
  registerRawBodyParsers(fastify)
  await fastify.register(import('@fastify/multipart'), { limits: { fileSize: 1024 } })
  // The data-plane branch of main.ts.
  fastify.all('/addon/*', async (request, reply) => {
    const replayBody = dataPlaneReplayBody(request.raw, request.body, log)
    if (replayBody === null) return reply.status(500).send({ error: 'unforwardable' })
    reply.hijack()
    proxyToUpstream({
      baseUrl: `http://127.0.0.1:${String(portOf(upstream))}`,
      principalHeaders: {},
      secret: 's',
      upstreamPath: request.url,
      clientReq: request.raw,
      clientRes: reply.raw,
      ...(replayBody !== undefined ? { replayBody } : {}),
    })
    return reply
  })
  await fastify.listen({ port: 0, host: '127.0.0.1' })
  closers.push(() => fastify.close())
  return `http://127.0.0.1:${String(portOf(fastify.server))}/addon/ai/chat`
}

const HEADERS = { 'content-type': 'multipart/form-data; boundary=dominevo-chat-0123456789abcdef' }

describe('a request with parts through a data plane', () => {
  it('arrives byte for byte, also past the limits of the hub’s own uploads', async () => {
    const received: Buffer[] = []
    const url = await hubInFrontOf((req, res) => {
      req.on('data', (piece: Buffer) => received.push(piece))
      req.on('end', () => res.end(req.headers['content-type']))
    })
    const body = Buffer.concat([
      Buffer.from('--dominevo-chat-0123456789abcdef\r\n'),
      Buffer.alloc(2 * 1024 * 1024, 0xff),
    ])
    const response = await fetch(url, { method: 'POST', headers: HEADERS, body })
    expect(await response.text()).toBe(HEADERS['content-type'])
    expect(Buffer.concat(received).equals(body)).toBe(true)
  })

  it('is answered as the addon writes, and the addon learns that the person left', async () => {
    const closed = vi.fn()
    const url = await hubInFrontOf((req, res) => {
      req.resume()
      res.on('close', closed)
      res.writeHead(200, { 'content-type': 'application/x-ndjson' })
      res.write('{"type":"phase","phase":"thinking"}\n')
    })
    const leaving = new AbortController()
    const response = await fetch(url, {
      method: 'POST',
      headers: HEADERS,
      body: 'x',
      signal: leaving.signal,
    })
    // The answer never ends here: what is read was sent on at once.
    const first = await response.body?.getReader().read()
    expect(Buffer.from(first?.value ?? []).toString()).toBe('{"type":"phase","phase":"thinking"}\n')
    expect(closed).not.toHaveBeenCalled()
    leaving.abort()
    await vi.waitFor(() => expect(closed).toHaveBeenCalled())
  })
})
