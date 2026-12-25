/**
 * An upstream that answers before the request body was sent whole (planning#1525). Two clients
 * must both be served: the one that sends everything before it reads, and the one that stops
 * sending at the refusal and waits for the answer to end. A client that never finishes must not
 * hold the connection for ever. No case here waits for a clock: the limits' timers are fired by
 * hand, and every order is forced by the spec.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createServer as createTcpServer, type Socket } from 'node:net'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DiscardLimits, StartDiscardTimer } from '../discard-request-body.js'
import { proxyToUpstream } from '../reverse-proxy.js'
import { LAST_CHUNK, chunkOf, chunkedPutHead, rawHttpClient } from './raw-http-client.js'

const MEGABYTE = 1024 * 1024
const servers: Server[] = []
const closers: (() => Promise<void>)[] = []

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
  for (const close of closers.splice(0)) await close()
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
  /** The hub's side of the first request. */
  readonly request: () => IncomingMessage
}

type Handler = (req: IncomingMessage, res: ServerResponse) => void

async function hubFor(upstream: Handler | number, limits: DiscardLimits): Promise<Hub> {
  const upstreamPort =
    typeof upstream === 'number' ? upstream : await listen(createServer(upstream))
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
  const requests: IncomingMessage[] = []
  const hub = createServer((clientReq, clientRes) => {
    requests.push(clientReq)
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
      principalHeaders: {},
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
    request: () => {
      const first = requests[0]
      if (first === undefined) throw new Error('the hub saw no request')
      return first
    },
  }
}

type Framing = 'declared' | 'chunked'

const FRAMINGS: readonly Framing[] = ['declared', 'chunked']

/** The refusal, whole, as the client must read it: with its length declared, or ending with the last chunk. */
const WHOLE_ANSWER: Readonly<Record<Framing, RegExp>> = {
  declared: /^HTTP\/1\.1 413 [\s\S]*\r\n\r\ntoo-large$/,
  chunked: /^HTTP\/1\.1 413 [\s\S]*\r\n\r\n9\r\ntoo-large\r\n0\r\n\r\n$/,
}

interface RefusingUpstream {
  readonly handler: Handler
  /** Resolves when the refused upload's connection closed at the upstream, with the body bytes it took. */
  readonly closed: Promise<number>
}

/** Answers 413 on the first byte of a PUT body, and goes on taking whatever body it is sent. */
function refusingUpstream(framing: Framing): RefusingUpstream {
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
        res.writeHead(413, framing === 'declared' ? { 'content-length': '9' } : {})
        res.end('too-large')
      })
    },
  }
}

/**
 * An upstream that refuses with `Connection: close` and goes on reading: the hub relays that
 * header, so its own connection to the client is one the server closes when the answer finishes.
 * Spoken by hand, because an HTTP server that says `close` closes on its writer itself.
 */
async function closingUpstream(framing: Framing): Promise<number> {
  const sockets: Socket[] = []
  const body =
    framing === 'declared'
      ? 'content-length: 9\r\n\r\ntoo-large'
      : 'transfer-encoding: chunked\r\n\r\n9\r\ntoo-large\r\n0\r\n\r\n'
  const server = createTcpServer((socket) => {
    sockets.push(socket)
    let head = ''
    let answered = false
    socket.on('error', () => undefined)
    socket.on('data', (piece: Buffer) => {
      if (answered) return
      head += piece.toString('latin1')
      const headEnd = head.indexOf('\r\n\r\n')
      // Answers on the first byte of body, like the plane does.
      if (headEnd === -1 || head.length <= headEnd + 4) return
      answered = true
      socket.write(`HTTP/1.1 413 Payload Too Large\r\nconnection: close\r\n${body}`)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closers.push(async () => {
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('server did not bind')
  return address.port
}

const NEXT_REQUEST = 'GET /next HTTP/1.1\r\nhost: spec\r\n\r\n'

describe.each(
  FRAMINGS,
)('proxyToUpstream: a %s answer that arrives before the body was sent', (framing) => {
  const whole = WHOLE_ANSWER[framing]

  it('is read whole by a client that sends its whole body before it reads, and the connection is kept', async () => {
    const upstream = refusingUpstream(framing)
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port, { paused: true })
    await client.write(chunkedPutHead('/up'))
    // Far more than the sockets can hold: every write is accepted only because the hub keeps
    // taking the body after the answer.
    for (let i = 0; i < 24; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.write(LAST_CHUNK)
    client.socket.resume()
    await client.waitFor(whole)
    await hub.tookAll(24 * MEGABYTE)
    expect(hub.taken()).toBe(24 * MEGABYTE)
    client.forget()
    await client.write(NEXT_REQUEST)
    await client.waitFor(/\r\n\r\nok$/)
    expect(client.received()).toMatch(/^HTTP\/1\.1 200 /)
    expect(hub.timers.map((timer) => timer.live)).toEqual([false, false])
    expect(hub.warn).not.toHaveBeenCalled()
    client.socket.destroy()
  })

  it('is given whole, at once, to a client that stops sending and waits for the answer to end', async () => {
    const upstream = refusingUpstream(framing)
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(MEGABYTE))
    // The client sends nothing more: the end of the answer may not wait for the end of its body.
    await client.waitFor(whole)
    await hub.finished
    expect(hub.order).toEqual(['answer-finish'])
    // The body is still being taken, under the limits.
    expect(hub.timers.map((timer) => timer.live)).toEqual([true, true])
    // The client may also finish after all: the same connection then carries its next request.
    await client.write(LAST_CHUNK)
    client.forget()
    await client.write(NEXT_REQUEST)
    await client.waitFor(/\r\n\r\nok$/)
    // What followed the 413 on the wire is the next answer, whole: no 502, no error text.
    expect(client.received()).toMatch(/^HTTP\/1\.1 200 /)
    expect(hub.timers.map((timer) => timer.live)).toEqual([false, false])
    expect(hub.warn).not.toHaveBeenCalled()
    client.socket.destroy()
  })

  it('cuts a client that stopped for good, once, with the whole answer read and no reset', async () => {
    const upstream = refusingUpstream(framing)
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/addon/x/stream/SECRET/up'))
    await client.write(chunkOf(MEGABYTE))
    await client.waitFor(whole)
    await hub.discarding
    await hub.tookAll(MEGABYTE)
    hub.timers.find((timer) => timer.ms === LIMITS.idleMs)?.fire()
    // Closed by the hub: the client was not writing, so nothing was reset.
    expect(await client.closed).toBeNull()
    expect(client.received()).toMatch(whole)
    expect(hub.order).toEqual(['answer-finish'])
    expect(hub.warn).toHaveBeenCalledTimes(1)
    expect(hub.warn.mock.calls[0]?.[0]).toBe(
      'data-plane proxy: cut a request body that outlived its answer',
    )
    expect(hub.warn.mock.calls[0]?.[1]).toMatchObject({
      meta: { exit: 'idle', status: 413, path: '/addon/x/stream/...' },
    })
    expect(hub.request().listenerCount('timeout')).toBe(0)
  })

  it('on a connection the server is to close: read whole by a client that sends everything first, closed after the body', async () => {
    const hub = await hubFor(await closingUpstream(framing), NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port, { paused: true })
    await client.write(chunkedPutHead('/up'))
    for (let i = 0; i < 24; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.write(LAST_CHUNK)
    client.socket.resume()
    // No reset: the close the server asked for waited for the body.
    expect(await client.closed).toBeNull()
    expect(client.received()).toMatch(whole)
    expect(client.received()).toMatch(/\r\nconnection: close\r\n/i)
    expect(hub.taken()).toBe(24 * MEGABYTE)
    expect(hub.warn).not.toHaveBeenCalled()
  })

  it('on a connection the server is to close: whole at once for a client that stops, and not closed on its body', async () => {
    const hub = await hubFor(await closingUpstream(framing), NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(MEGABYTE))
    await client.waitFor(whole)
    await hub.finished
    await hub.tookAll(MEGABYTE)
    // The answer has finished and the body has not: the connection is still there to write on.
    for (let i = 0; i < 8; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.write(LAST_CHUNK)
    expect(await client.closed).toBeNull()
    expect(hub.taken()).toBe(9 * MEGABYTE)
    expect(hub.order).toEqual(['answer-finish', 'request-end'])
    expect(hub.warn).not.toHaveBeenCalled()
  })
})

describe('proxyToUpstream: the rest of a body whose answer came early', () => {
  it('closes the upstream as soon as it has answered, and sends it none of the rest', async () => {
    const upstream = refusingUpstream('declared')
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(MEGABYTE))
    await client.waitFor(WHOLE_ANSWER.declared)
    // Closed by the hub while the client is still in the middle of its body.
    const upstreamTook = await upstream.closed
    await hub.tookAll(MEGABYTE)
    for (let i = 0; i < 8; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.write(LAST_CHUNK)
    await hub.tookAll(9 * MEGABYTE)
    expect(hub.taken()).toBe(9 * MEGABYTE)
    expect(upstreamTook).toBeLessThanOrEqual(MEGABYTE)
    client.socket.destroy()
  })

  it("is not cut by the server's idle keep-alive clock, which starts when the answer finishes", async () => {
    const upstream = refusingUpstream('chunked')
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(MEGABYTE))
    await client.waitFor(WHOLE_ANSWER.chunked)
    await hub.finished
    // The clock, fired by hand: an idle connection is closed by it, a body under discard is not.
    hub.request().socket.emit('timeout')
    await client.write(chunkOf(MEGABYTE))
    await client.write(LAST_CHUNK)
    client.forget()
    await client.write(NEXT_REQUEST)
    await client.waitFor(/\r\n\r\nok$/)
    expect(hub.taken()).toBe(2 * MEGABYTE)
    expect(hub.request().listenerCount('timeout')).toBe(0)
    client.socket.destroy()
  })

  it('leaves nothing armed and nothing listening when the client leaves in the middle of its body', async () => {
    const upstream = refusingUpstream('chunked')
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(MEGABYTE))
    await client.waitFor(WHOLE_ANSWER.chunked)
    await hub.discarding
    const request = hub.request()
    const gone = new Promise<void>((done) => request.on('close', () => done()))
    client.socket.destroy()
    await gone
    expect(hub.timers.map((timer) => timer.live)).toEqual([false, false])
    expect(request.listenerCount('timeout')).toBe(0)
    expect(request.listenerCount('data')).toBe(1)
    expect(hub.warn).not.toHaveBeenCalled()
  })

  it('cuts a client still in its body when the time limit passes', async () => {
    const upstream = refusingUpstream('declared')
    const hub = await hubFor(upstream.handler, NO_BYTE_LIMIT)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(MEGABYTE))
    await client.waitFor(WHOLE_ANSWER.declared)
    await hub.discarding
    await hub.tookAll(MEGABYTE)
    hub.timers.find((timer) => timer.ms === LIMITS.maxMs)?.fire()
    expect(await client.closed).toBeNull()
    expect(hub.warn).toHaveBeenCalledTimes(1)
    expect(hub.warn.mock.calls[0]?.[1]).toMatchObject({ meta: { exit: 'time', status: 413 } })
  })

  it('cuts a client that sends past the byte limit, and takes no more than that', async () => {
    const upstream = refusingUpstream('declared')
    const hub = await hubFor(upstream.handler, LIMITS)
    const client = rawHttpClient(hub.port)
    await client.write(chunkedPutHead('/up'))
    await client.write(chunkOf(1024))
    await client.waitFor(WHOLE_ANSWER.declared)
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
    expect(hub.warn).toHaveBeenCalledTimes(1)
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
