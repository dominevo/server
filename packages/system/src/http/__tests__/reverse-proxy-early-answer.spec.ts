/**
 * An upstream that answers before the request body was sent whole (planning#1525): the client
 * must be able to read that answer, in whatever order it writes and reads, and a client that
 * never finishes must not hold the connection for ever. No case here waits for a clock: the
 * limits' timers are fired by hand, and every order is forced by the spec.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DiscardLimits, StartDiscardTimer } from '../discard-request-body.js'
import { proxyToUpstream } from '../reverse-proxy.js'
import { LAST_CHUNK, chunkOf, chunkedPutHead, rawHttpClient } from './raw-http-client.js'

const MEGABYTE = 1024 * 1024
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

interface ArmedTimer {
  readonly ms: number
  readonly fire: () => void
  live: boolean
}

const LIMITS: DiscardLimits = { idleMs: 11, maxMs: 222, maxBytes: 3 * MEGABYTE }
const NO_BYTE_LIMIT: DiscardLimits = { ...LIMITS, maxBytes: Number.MAX_SAFE_INTEGER }

interface Hub {
  readonly port: number
  /** `request-end` and `answer-finish`, in the order the hub saw them. */
  readonly order: string[]
  readonly timers: ArmedTimer[]
  readonly warn: ReturnType<typeof vi.fn>
  /** Resolves once the proxy armed its discard timers: the early answer has been relayed. */
  readonly discarding: Promise<void>
  /** Resolves once the hub finished its answer to the first request. */
  readonly finished: Promise<void>
  /** Bytes of request body the hub took from the client. */
  readonly taken: () => number
  /** Resolves once the hub took that many bytes of request body: nothing of them is left unread. */
  readonly tookAll: (bytes: number) => Promise<void>
}

type Handler = (req: IncomingMessage, res: ServerResponse) => void

async function hubFor(upstreamHandler: Handler, limits: DiscardLimits): Promise<Hub> {
  const upstreamPort = await listen(createServer(upstreamHandler))
  const order: string[] = []
  const timers: ArmedTimer[] = []
  let armed: () => void = () => undefined
  const discarding = new Promise<void>((done) => {
    armed = done
  })
  const startDiscardTimer: StartDiscardTimer = (fire, ms) => {
    const timer: ArmedTimer = { ms, fire, live: true }
    timers.push(timer)
    armed()
    return {
      cancel: () => {
        timer.live = false
      },
      restart: () => undefined,
    }
  }
  const warn = vi.fn()
  const logger: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  let taken = 0
  let wanted: { readonly bytes: number; readonly done: () => void } | null = null
  let finish: () => void = () => undefined
  const finished = new Promise<void>((done) => {
    finish = done
  })
  const hub = createServer((clientReq, clientRes) => {
    clientReq.on('data', (piece: Buffer) => {
      taken += piece.length
      if (wanted !== null && taken >= wanted.bytes) wanted.done()
    })
    clientReq.on('end', () => order.push('request-end'))
    clientRes.on('finish', () => {
      order.push('answer-finish')
      finish()
    })
    proxyToUpstream({
      baseUrl: `http://127.0.0.1:${String(upstreamPort)}`,
      secret: 'secret',
      upstreamPath: clientReq.url ?? '/',
      clientReq,
      clientRes,
      logger,
      discardLimits: limits,
      startDiscardTimer,
    })
  })
  return {
    port: await listen(hub),
    order,
    timers,
    warn,
    discarding,
    finished,
    taken: () => taken,
    tookAll: (bytes) =>
      new Promise<void>((done) => {
        if (taken >= bytes) return done()
        wanted = { bytes, done }
      }),
  }
}

interface RefusingUpstream {
  readonly handler: Handler
  /** Resolves when the refused upload's connection closed at the upstream, with the body bytes it took. */
  readonly closed: Promise<number>
}

/** Answers 413 on the first byte of a PUT body, and goes on taking whatever body it is sent. */
function refusingUpstream(): RefusingUpstream {
  let close: (taken: number) => void = () => undefined
  const closed = new Promise<number>((done) => {
    close = done
  })
  return {
    closed,
    handler: (req, res) => {
      if (req.method !== 'PUT') {
        res.writeHead(200, { 'content-length': '2' })
        res.end('ok')
        return
      }
      let taken = 0
      req.on('data', (piece: Buffer) => {
        taken += piece.length
      })
      // The connection, not the request: a request that was already answered is not told.
      req.socket.on('close', () => close(taken))
      req.once('data', () => {
        res.writeHead(413, { 'content-length': '9' })
        res.end('too-large')
      })
    },
  }
}

const ANSWER = /^HTTP\/1\.1 413 [\s\S]*\r\n\r\ntoo-large/

describe('proxyToUpstream: an answer that arrives before the body was sent', () => {
  it('is readable by a client that sends its whole body before it reads', async () => {
    const upstream = refusingUpstream()
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port, { paused: true })
    await client.write(chunkedPutHead('/up'))
    // Far more than the sockets can hold: every write is accepted only because the hub keeps
    // taking the body after the answer.
    for (let i = 0; i < 24; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.write(LAST_CHUNK)
    client.socket.resume()
    await client.waitFor(ANSWER)
    await hub.finished
    expect(hub.taken()).toBe(24 * MEGABYTE)
    // The response was ended only once the body had been: nothing closed on a writer.
    expect(hub.order).toEqual(['request-end', 'answer-finish'])
    expect(hub.timers.map((timer) => timer.live)).toEqual([false, false])
    expect(hub.warn).not.toHaveBeenCalled()
    client.socket.destroy()
  })

  it('closes the upstream as soon as it has answered, and sends it none of the rest', async () => {
    const upstream = refusingUpstream()
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(MEGABYTE))
    await client.waitFor(ANSWER)
    // Closed by the hub while the client is still in the middle of its body.
    const upstreamTook = await upstream.closed
    await hub.tookAll(MEGABYTE)
    for (let i = 0; i < 8; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.write(LAST_CHUNK)
    await hub.finished
    expect(hub.taken()).toBe(9 * MEGABYTE)
    expect(upstreamTook).toBeLessThanOrEqual(MEGABYTE)
    // The answer was not ended until the client had finished.
    expect(hub.order).toEqual(['request-end', 'answer-finish'])
    client.socket.destroy()
  })

  it('lets a slow client finish its body, writes nothing but the answer, and keeps the connection', async () => {
    const upstream = refusingUpstream()
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(MEGABYTE))
    // The client has the answer in hand, the upstream is gone, and only then comes the rest.
    await client.waitFor(ANSWER)
    await upstream.closed
    for (let i = 0; i < 8; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.write(LAST_CHUNK)
    await hub.finished
    client.forget()
    // The same connection carries the next request: the body was taken to its end.
    await client.write('GET /next HTTP/1.1\r\nhost: spec\r\n\r\n')
    await client.waitFor(/\r\n\r\nok$/)
    // What followed the 413 on the wire is the next answer, whole: no 502, no error text.
    expect(client.received()).toMatch(/^HTTP\/1\.1 200 /)
    client.socket.destroy()
  })

  it('does not end the answer to a `Connection: close` request before its body ended', async () => {
    const upstream = refusingUpstream()
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port, { paused: true })
    await client.write(chunkedPutHead('/up', { connection: 'close' }))
    await client.write(chunkOf(MEGABYTE))
    await hub.discarding
    await upstream.closed
    await hub.tookAll(MEGABYTE)
    // The answer is relayed and the body is not over.
    expect(hub.order).toEqual([])
    for (let i = 0; i < 23; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.write(LAST_CHUNK)
    client.socket.resume()
    await client.waitFor(ANSWER)
    await hub.finished
    expect(hub.order).toEqual(['request-end', 'answer-finish'])
    client.socket.destroy()
  })

  it('cuts a client that goes silent in the middle of its body, after the answer reached it', async () => {
    const upstream = refusingUpstream()
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(MEGABYTE))
    await client.waitFor(ANSWER)
    await hub.discarding
    await hub.tookAll(MEGABYTE)
    expect(hub.order).toEqual([])
    hub.timers.find((timer) => timer.ms === LIMITS.idleMs)?.fire()
    // Closed by the hub with the answer read, and no reset: the client was not writing.
    expect(await client.closed).toBeNull()
    expect(hub.order).toEqual(['answer-finish'])
    expect(hub.warn).toHaveBeenCalledTimes(1)
    expect(hub.warn.mock.calls[0]?.[0]).toBe(
      'data-plane proxy: cut a request body that outlived its answer',
    )
    expect(hub.warn.mock.calls[0]?.[1]).toMatchObject({
      meta: { exit: 'idle', status: 413, path: '/up' },
    })
  })

  it('cuts a client still in its body when the time limit passes', async () => {
    const upstream = refusingUpstream()
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(MEGABYTE))
    await client.waitFor(ANSWER)
    await hub.discarding
    await hub.tookAll(MEGABYTE)
    hub.timers.find((timer) => timer.ms === LIMITS.maxMs)?.fire()
    expect(await client.closed).toBeNull()
    expect(hub.warn.mock.calls[0]?.[1]).toMatchObject({ meta: { exit: 'time', status: 413 } })
  })

  it('cuts a client that sends past the byte limit, and takes no more than that', async () => {
    const upstream = refusingUpstream()
    const hub = await hubFor(upstream.handler, LIMITS)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(1024))
    await client.waitFor(ANSWER)
    await hub.discarding
    // Keeps writing until the hub closes on it.
    const flood = (async (): Promise<void> => {
      for (let i = 0; i < 64; i += 1) await client.write(chunkOf(MEGABYTE))
    })()
    flood.catch(() => undefined)
    await client.closed
    expect(hub.taken()).toBeGreaterThan(LIMITS.maxBytes)
    // One read past the limit at most, and a socket read is far smaller than a megabyte.
    expect(hub.taken()).toBeLessThan(LIMITS.maxBytes + MEGABYTE)
    expect(hub.warn.mock.calls[0]?.[1]).toMatchObject({ meta: { exit: 'bytes' } })
  })

  it('leaves alone an upload whose answer came after its body: no discard, the answer ends at once', async () => {
    const hub = await hubFor((req, res) => {
      req.resume()
      req.on('end', () => {
        res.writeHead(200, { 'content-length': '2' })
        res.end('ok')
      })
    }, LIMITS)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(4 * MEGABYTE))
    await client.write(LAST_CHUNK)
    await client.waitFor(/\r\n\r\nok$/)
    await hub.finished
    expect(hub.timers).toHaveLength(0)
    expect(hub.order).toEqual(['request-end', 'answer-finish'])
    client.socket.destroy()
  })
})
