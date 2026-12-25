/**
 * What the reverse proxy does for the traffic every addon data plane sends through it (ranged
 * video, live streams, uploads): pinned here so a change to how an early answer is handled
 * (planning#1525) cannot move any of it. Every case passed on the code before that change.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { proxyToUpstream } from '../reverse-proxy.js'
import { LAST_CHUNK, chunkOf, chunkedPutHead, rawHttpClient } from './raw-http-client.js'

const servers: Server[] = []

async function listen(server: Server): Promise<number> {
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('server did not bind')
  return address.port
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

type Handler = (req: IncomingMessage, res: ServerResponse) => void

interface Pair {
  readonly hubPort: number
  readonly upstream: Server
  readonly upstreamSockets: Socket[]
}

async function pair(handler: Handler): Promise<Pair> {
  const upstream = createServer(handler)
  const upstreamSockets: Socket[] = []
  upstream.on('connection', (socket) => upstreamSockets.push(socket))
  const upstreamPort = await listen(upstream)
  const hub = createServer((clientReq, clientRes) => {
    proxyToUpstream({
      baseUrl: `http://127.0.0.1:${String(upstreamPort)}`,
      principalHeaders: {},
      secret: 'secret',
      upstreamPath: clientReq.url ?? '/',
      clientReq,
      clientRes,
    })
  })
  return { hubPort: await listen(hub), upstream, upstreamSockets }
}

const GET = (path: string, extra = ''): string =>
  `GET ${path} HTTP/1.1\r\nhost: spec\r\n${extra}\r\n`

describe('proxyToUpstream: what it already did', () => {
  it('relays a ranged answer whole: status, Content-Range, length and bytes', async () => {
    const { hubPort } = await pair((req, res) => {
      res.writeHead(206, {
        'content-range': `bytes 2-5/10 for ${req.headers.range ?? ''}`,
        'content-length': '4',
      })
      res.end('cdef')
    })
    const client = rawHttpClient(hubPort)
    await client.write(GET('/v', 'range: bytes=2-5\r\n'))
    await client.waitFor(/\r\n\r\ncdef$/)
    expect(client.received()).toMatch(/^HTTP\/1\.1 206 /)
    expect(client.received()).toMatch(/content-range: bytes 2-5\/10 for bytes=2-5\r\n/i)
    expect(client.received()).toMatch(/content-length: 4\r\n/i)
    client.socket.destroy()
  })

  it('keeps both connections alive across requests: one client socket, one upstream socket', async () => {
    const { hubPort, upstreamSockets } = await pair((req, res) => {
      res.writeHead(200, { 'content-length': '2' })
      res.end(req.url === '/a' ? 'aa' : 'bb')
    })
    const client = rawHttpClient(hubPort)
    await client.write(GET('/a'))
    await client.waitFor(/\r\n\r\naa$/)
    client.forget()
    await client.write(GET('/b'))
    await client.waitFor(/\r\n\r\nbb$/)
    expect(upstreamSockets).toHaveLength(1)
    client.socket.destroy()
  })

  it('relays a streamed answer piece by piece, and ends it when the upstream does', async () => {
    let release: () => void = () => undefined
    const { hubPort } = await pair((_req, res) => {
      res.writeHead(200, { 'content-type': 'video/mp2t' })
      res.write('first')
      release = () => res.end('second')
    })
    const client = rawHttpClient(hubPort)
    await client.write(GET('/live'))
    // The first piece reaches the client while the upstream is still holding the second.
    await client.waitFor(/\r\n5\r\nfirst\r\n$/)
    expect(client.received()).not.toContain('second')
    release()
    await client.waitFor(/6\r\nsecond\r\n0\r\n\r\n$/)
    client.socket.destroy()
  })

  it('tears the upstream down when the client leaves in the middle of an answer', async () => {
    let upstreamClosed: (finished: boolean) => void = () => undefined
    const closed = new Promise<boolean>((done) => {
      upstreamClosed = done
    })
    const { hubPort } = await pair((_req, res) => {
      res.on('close', () => upstreamClosed(res.writableFinished))
      res.writeHead(200, { 'content-type': 'video/mp2t' })
      res.write('first')
    })
    const client = rawHttpClient(hubPort)
    await client.write(GET('/live'))
    await client.waitFor(/first/)
    client.socket.destroy()
    // The upstream's answer was closed under it, unfinished.
    expect(await closed).toBe(false)
  })

  it('tears the upstream down when the client leaves in the middle of an upload', async () => {
    let upstreamClosed: (complete: boolean) => void = () => undefined
    const closed = new Promise<boolean>((done) => {
      upstreamClosed = done
    })
    let firstByte: () => void = () => undefined
    const reading = new Promise<void>((done) => {
      firstByte = done
    })
    const { hubPort } = await pair((req) => {
      req.once('data', () => firstByte())
      req.on('close', () => upstreamClosed(req.complete))
    })
    const client = rawHttpClient(hubPort)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(1024))
    await reading
    client.socket.destroy()
    expect(await closed).toBe(false)
  })

  it('answers 502 when the upstream closes before it answers', async () => {
    const { hubPort } = await pair((req) => {
      req.socket.destroy()
    })
    const client = rawHttpClient(hubPort)
    await client.write(GET('/gone'))
    await client.waitFor(/data-plane upstream error/)
    expect(client.received()).toMatch(/^HTTP\/1\.1 502 /)
    client.socket.destroy()
  })

  it('carries a streamed upload to an upstream that reads it all, and keeps the client connection', async () => {
    const taken: number[] = []
    const { hubPort } = await pair((req, res) => {
      let bytes = 0
      req.on('data', (piece: Buffer) => {
        bytes += piece.length
      })
      req.on('end', () => {
        taken.push(bytes)
        res.writeHead(200, { 'content-length': '2' })
        res.end('ok')
      })
    })
    const client = rawHttpClient(hubPort)
    await client.write(chunkedPutHead('/up'))
    for (let i = 0; i < 3; i += 1) await client.write(chunkOf(1024 * 1024))
    await client.write(LAST_CHUNK)
    await client.waitFor(/\r\n\r\nok$/)
    client.forget()
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(10))
    await client.write(LAST_CHUNK)
    await client.waitFor(/\r\n\r\nok$/)
    expect(taken).toEqual([3 * 1024 * 1024, 10])
    client.socket.destroy()
  })
})
