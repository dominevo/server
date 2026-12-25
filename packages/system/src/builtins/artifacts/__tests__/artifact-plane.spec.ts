import {
  type IncomingMessage,
  type Server,
  type ServerResponse,
  createServer,
  request,
} from 'node:http'
import {
  ARTIFACT_MAX_BYTES,
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  type ArtifactOwner,
  type ArtifactReadPolicy,
} from '@dominevo/types'
import { afterEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { z } from 'zod'
import { normalizeImage } from '../artifact-image.js'
import type { ArtifactService } from '../artifact-service.js'
import { createArtifactPlaneHandler } from '../artifact-plane.js'
import { ArtifactUploadTickets } from '../artifact-tickets.js'
import type { DiscardLimits, StartDiscardTimer } from '../../../http/discard-request-body.js'
import { proxyToUpstream } from '../../../http/reverse-proxy.js'
import {
  LAST_CHUNK,
  chunkOf,
  chunkedPutHead,
  rawHttpClient,
} from '../../../http/__tests__/raw-http-client.js'
import { imageOf, makeWorld, recordingLogger, type World } from './support.js'

const owner: ArtifactOwner = { addonId: 'core-notifier', kind: 'notify-group', recordId: 'g1' }
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((done) => {
          // A refused upload may still be open, inside its limits: the teardown does not wait.
          server.closeAllConnections()
          server.close(() => done())
        }),
    ),
  )
})

const MEGABYTE = 1024 * 1024

/** One timer the plane armed. Only a spec fires it: no test here waits for a clock. */
interface ArmedTimer {
  readonly ms: number
  readonly fire: () => void
  live: boolean
}

const LIMITS: DiscardLimits = { idleMs: 11, maxMs: 222, maxBytes: 2 * MEGABYTE }
const NO_BYTE_LIMIT: DiscardLimits = { ...LIMITS, maxBytes: Number.MAX_SAFE_INTEGER }

interface Fixture {
  readonly world: World
  readonly tickets: ArtifactUploadTickets
  readonly base: string
  readonly port: number
  readonly readBytes: MockInstance<ArtifactService['readBytes']>
  /** Resolves once the plane's server finished its first answer. */
  readonly firstAnswerFinished: Promise<void>
  /** The discard timers the plane armed, in order. */
  readonly timers: ArmedTimer[]
  /** `request-end` and `answer-finish` of every request, in the order the plane's server saw them. */
  readonly order: string[]
  /** Request body bytes the plane took, over every request. */
  readonly taken: () => number
  /** Resolves once the plane took that many body bytes: nothing of them is left unread. */
  readonly tookAll: (bytes: number) => Promise<void>
}

interface StartOptions {
  readonly discardLimits?: DiscardLimits
  /** Sees every request before the plane does. */
  readonly onRequest?: (req: IncomingMessage, res: ServerResponse) => void
}

async function start(options: StartOptions = {}): Promise<Fixture> {
  const world = await makeWorld()
  const tickets = new ArtifactUploadTickets(() => world.clock)
  const readBytes = vi.spyOn(world.service, 'readBytes')
  const timers: ArmedTimer[] = []
  const order: string[] = []
  let taken = 0
  let wanted: { readonly bytes: number; readonly done: () => void } | null = null
  let answerFinished: () => void = () => undefined
  const firstAnswerFinished = new Promise<void>((done) => {
    answerFinished = done
  })
  const startDiscardTimer: StartDiscardTimer = (fire, ms) => {
    const timer: ArmedTimer = { ms, fire, live: true }
    timers.push(timer)
    return {
      cancel: () => {
        timer.live = false
      },
      restart: () => undefined,
    }
  }
  const handler = createArtifactPlaneHandler({
    service: world.service,
    tickets,
    logger: recordingLogger(world.lines),
    ...(options.discardLimits !== undefined ? { discardLimits: options.discardLimits } : {}),
    startDiscardTimer,
  })
  const server = createServer((req, res) => {
    req.on('data', (piece: Buffer) => {
      taken += piece.length
      if (wanted !== null && taken >= wanted.bytes) wanted.done()
    })
    req.on('end', () => order.push('request-end'))
    res.on('finish', () => {
      order.push('answer-finish')
      answerFinished()
    })
    options.onRequest?.(req, res)
    void handler(req, res)
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return {
    world,
    tickets,
    readBytes,
    firstAnswerFinished,
    timers,
    order,
    taken: () => taken,
    tookAll: (bytes) =>
      new Promise<void>((done) => {
        if (taken >= bytes) return done()
        wanted = { bytes, done }
      }),
    port: address.port,
    base: `http://127.0.0.1:${String(address.port)}`,
  }
}

/** The `meta` of every "upload refused: body" line the plane logged. */
function refusalsOf(fx: Fixture): unknown[] {
  return fx.world.lines
    .filter((line) => line.message === 'artifact upload refused: body')
    .map((line) => line.meta)
}

type Who = { user?: string; admin?: boolean; device?: number }
function headersOf(who: Who): Record<string, string> {
  return {
    ...(who.user !== undefined ? { [CALLER_USER_ID_HEADER]: who.user } : {}),
    [CALLER_IS_ADMIN_HEADER]: who.admin === true ? '1' : '0',
    ...(who.device !== undefined ? { [CALLER_DEVICE_BINDING_HEADER]: String(who.device) } : {}),
  }
}

async function seed(fx: Fixture, read: ArtifactReadPolicy): Promise<string> {
  const decoded = await normalizeImage(await imageOf('png', 40, 40))
  if (!decoded.ok) throw new Error('fixture')
  const stored = await fx.world.service.store({
    owner,
    read,
    actor: { userId: 'u1', isAdmin: false },
    image: decoded.image,
  })
  if (!stored.ok) throw new Error('fixture store')
  return stored.artifact.id
}

describe('GET /<id>', () => {
  it('serves a signed-in artifact to a device credential, with the immutable headers', async () => {
    const fx = await start()
    const id = await seed(fx, { kind: 'signed-in' })
    const res = await fetch(`${fx.base}/${id}`, { headers: headersOf({ user: 'u9', device: 7 }) })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
    expect(res.headers.get('etag')).toBe(`"${id}"`)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(Buffer.from(await res.arrayBuffer()).length).toBeGreaterThan(0)
  })

  it('answers 304 to a matching if-none-match and a single range with 206', async () => {
    const fx = await start()
    const id = await seed(fx, { kind: 'signed-in' })
    const who = headersOf({ user: 'u9' })
    const cached = await fetch(`${fx.base}/${id}`, {
      headers: { ...who, 'if-none-match': `"${id}"` },
    })
    expect(cached.status).toBe(304)
    const part = await fetch(`${fx.base}/${id}`, { headers: { ...who, range: 'bytes=0-9' } })
    expect(part.status).toBe(206)
    expect((await part.arrayBuffer()).byteLength).toBe(10)
    const past = await fetch(`${fx.base}/${id}`, { headers: { ...who, range: 'bytes=99999-' } })
    expect(past.status).toBe(416)
  })

  it('hides a users artifact from another user and shows it to its user and to an admin', async () => {
    const fx = await start()
    const id = await seed(fx, { kind: 'users', userIds: ['u1'] })
    const other = await fetch(`${fx.base}/${id}`, { headers: headersOf({ user: 'u2' }) })
    expect(other.status).toBe(404)
    expect(await other.json()).toEqual({ reason: 'unknown' })
    expect((await fetch(`${fx.base}/${id}`, { headers: headersOf({ user: 'u1' }) })).status).toBe(
      200,
    )
    expect(
      (await fetch(`${fx.base}/${id}`, { headers: headersOf({ user: 'root', admin: true }) }))
        .status,
    ).toBe(200)
    // An if-none-match never lets a caller who may not read learn the id exists.
    const probe = await fetch(`${fx.base}/${id}`, {
      headers: { ...headersOf({ user: 'u2' }), 'if-none-match': `"${id}"` },
    })
    expect(probe.status).toBe(404)
  })

  it('answers unknown, malformed and not-allowed with the same 404, and logs the real reason with the device tag', async () => {
    const fx = await start()
    const id = await seed(fx, { kind: 'users', userIds: ['u1'] })
    const device = headersOf({ user: 'u2', device: 12 })
    const bodies: unknown[] = []
    for (const path of [id, 'art_AAAAAAAAAAAAAAAAAAAAAA', 'nope', '..%2f..%2fetc%2fpasswd']) {
      const res = await fetch(`${fx.base}/${path}`, { headers: device })
      expect(res.status).toBe(404)
      bodies.push(await res.json())
    }
    expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1)
    const refused = fx.world.lines.filter((line) => line.message === 'artifact read refused')
    expect(refused).toHaveLength(4)
    expect(refused.every((line) => line.tags?.['deviceId'] === 12)).toBe(true)
  })

  it('never reads the bytes of an id that is not a stored id', async () => {
    const fx = await start()
    await fetch(`${fx.base}/..%2fsecret`, { headers: headersOf({ user: 'u1' }) })
    await fetch(`${fx.base}/art_AAAAAAAAAAAAAAAAAAAAAA`, { headers: headersOf({ user: 'u1' }) })
    expect(fx.readBytes).not.toHaveBeenCalled()
  })

  it('refuses a request the hub wrote no caller on', async () => {
    const fx = await start()
    const id = await seed(fx, { kind: 'signed-in' })
    expect((await fetch(`${fx.base}/${id}`)).status).toBe(404)
  })
})

describe('PUT /upload/<ticket>', () => {
  const owned = { owner, read: { kind: 'signed-in' } as const }

  it('stores a staged artifact for the person the ticket was minted for, once', async () => {
    const fx = await start()
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const png = await imageOf('png', 50, 30)
    const put = await fetch(`${fx.base}/upload/${ticket.id}`, {
      method: 'PUT',
      headers: headersOf({ user: 'u1' }),
      body: png,
    })
    expect(put.status).toBe(200)
    const stored = z.object({ id: z.string(), width: z.number() }).parse(await put.json())
    expect(stored.width).toBe(50)
    expect((await fx.world.service.describe(stored.id))?.state).toBe('staged')
    const again = await fetch(`${fx.base}/upload/${ticket.id}`, {
      method: 'PUT',
      headers: headersOf({ user: 'u1' }),
      body: png,
    })
    expect(again.status).toBe(403)
  })

  it('refuses a device credential and keeps the ticket for the person', async () => {
    const fx = await start()
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const res = await fetch(`${fx.base}/upload/${ticket.id}`, {
      method: 'PUT',
      headers: headersOf({ user: 'u1', device: 3 }),
      body: await imageOf('png'),
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ reason: 'device-credential-reads-only' })
    expect(fx.world.lines.some((l) => l.level === 'warn' && l.tags?.['deviceId'] === 3)).toBe(true)
    // The ticket was not taken: the person can still use it.
    const mine = await fetch(`${fx.base}/upload/${ticket.id}`, {
      method: 'PUT',
      headers: headersOf({ user: 'u1' }),
      body: await imageOf('png'),
    })
    expect(mine.status).toBe(200)
  })

  it('refuses a ticket held by someone else, an expired ticket and a body that is not an image', async () => {
    const fx = await start()
    const theirs = fx.tickets.mint({ ...owned, userId: 'u1' })
    const stolen = await fetch(`${fx.base}/upload/${theirs.id}`, {
      method: 'PUT',
      headers: headersOf({ user: 'u2' }),
      body: await imageOf('png'),
    })
    expect(stolen.status).toBe(403)
    const late = fx.tickets.mint({ ...owned, userId: 'u1' })
    fx.world.clock += 61_000
    expect(
      (
        await fetch(`${fx.base}/upload/${late.id}`, {
          method: 'PUT',
          headers: headersOf({ user: 'u1' }),
          body: await imageOf('png'),
        })
      ).status,
    ).toBe(403)
    const junk = fx.tickets.mint({ ...owned, userId: 'u1' })
    const res = await fetch(`${fx.base}/upload/${junk.id}`, {
      method: 'PUT',
      headers: headersOf({ user: 'u1' }),
      body: 'not an image',
    })
    expect(res.status).toBe(400)
  })

  it('answers 413 to a declared length past five megabytes before the body arrives', async () => {
    const fx = await start()
    const store = vi.spyOn(fx.world.service, 'store')
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const url = new URL(`${fx.base}/upload/${ticket.id}`)
    const outcome = await new Promise<{ status: number | null; requestEnded: boolean }>(
      (done, fail) => {
        const req = request(
          url,
          {
            method: 'PUT',
            headers: { ...headersOf({ user: 'u1' }), 'content-length': String(6 * 1024 * 1024) },
          },
          (res) => {
            res.resume()
            // The request was never finished: an answer now was given without waiting for the body.
            done({ status: res.statusCode ?? null, requestEnded: req.writableEnded })
            req.destroy()
          },
        )
        req.on('error', fail)
        req.write(Buffer.alloc(16))
      },
    )
    expect(outcome).toEqual({ status: 413, requestEnded: false })
    expect(refusalsOf(fx)).toEqual([{ userId: 'u1', reason: 'too-large' }])
    expect(store).not.toHaveBeenCalled()
    expect(await fx.world.service.listOwned(owner)).toHaveLength(0)
  })

  it('answers 413 to a body that streams past five megabytes without a declared length, and keeps none of it', async () => {
    const fx = await start({ discardLimits: NO_BYTE_LIMIT })
    const store = vi.spyOn(fx.world.service, 'store')
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const url = new URL(`${fx.base}/upload/${ticket.id}`)
    const outcome = await new Promise<{ status: number | null; sent: number }>((done) => {
      let sent = 0
      let status: number | null = null
      const req = request(
        url,
        {
          method: 'PUT',
          headers: { ...headersOf({ user: 'u1' }), 'transfer-encoding': 'chunked' },
        },
        (res) => {
          status = res.statusCode ?? null
          res.resume()
          res.on('end', () => done({ status, sent }))
        },
      )
      req.on('error', () => done({ status, sent }))
      const chunk = Buffer.alloc(1024 * 1024, 1)
      const pump = (): void => {
        if (sent >= 12 || req.destroyed) return void req.end()
        sent += 1
        req.write(chunk, () => setImmediate(pump))
      }
      pump()
    })
    // The server answers while the client is still writing: the client sees the 413, nothing
    // was kept.
    expect(outcome.status).toBe(413)
    // The refusal is named, once, with who was refused.
    expect(refusalsOf(fx)).toEqual([{ userId: 'u1', reason: 'too-large' }])
    expect(store).not.toHaveBeenCalled()
    expect(await fx.world.service.listOwned(owner)).toHaveLength(0)
  })

  it('leaves the 413 readable by a client that sends its whole body before it reads, and ends the answer only after the body', async () => {
    // The losing order of planning#1525, forced: not one byte of the answer is read until the
    // last byte of the body was accepted, on a request that asks for the connection to be
    // closed after it. A server that ends its answer first closes on that writer, the close
    // resets the connection, and the answer is never seen.
    const fx = await start({ discardLimits: NO_BYTE_LIMIT })
    const store = vi.spyOn(fx.world.service, 'store')
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const client = rawHttpClient(fx.port, { paused: true })
    await client.write(
      chunkedPutHead(`/upload/${ticket.id}`, { ...headersOf({ user: 'u1' }), connection: 'close' }),
    )
    for (let i = 0; i < 12; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.write(LAST_CHUNK)
    client.socket.resume()
    await client.waitFor(/^HTTP\/1\.1 413 [\s\S]*too-large/)
    // Closed as the request asked, cleanly, and only once the body was over.
    expect(await client.closed).toBeNull()
    expect(fx.order).toEqual(['request-end', 'answer-finish'])
    expect(fx.taken()).toBe(12 * MEGABYTE)
    expect(store).not.toHaveBeenCalled()
  })

  it('takes a refused body of any size to its end, and the same connection carries the next request', async () => {
    // A connection pooled by whoever sent the upload (the hub's proxy) is handed the next,
    // unrelated request. A plane that stopped reading the refused body leaves that request
    // unanswered, and a clock that then cuts the connection fails it.
    const fx = await start({ discardLimits: NO_BYTE_LIMIT })
    const id = await seed(fx, { kind: 'signed-in' })
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const who = headersOf({ user: 'u1' })
    const client = rawHttpClient(fx.port, { paused: true })
    await client.write(chunkedPutHead(`/upload/${ticket.id}`, who))
    for (let i = 0; i < 48; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.write(LAST_CHUNK)
    client.socket.resume()
    await client.waitFor(/^HTTP\/1\.1 413 [\s\S]*too-large/)
    await fx.firstAnswerFinished
    expect(fx.taken()).toBe(48 * MEGABYTE)
    // The body ended: no limit is left armed, and one that fired late would do nothing.
    expect(fx.timers.map((timer) => timer.live)).toEqual([false, false])
    for (const timer of fx.timers) timer.fire()
    client.forget()
    const headers = Object.entries(who)
      .map(([name, value]) => `${name}: ${value}\r\n`)
      .join('')
    await client.write(`GET /${id} HTTP/1.1\r\nhost: spec\r\n${headers}\r\n`)
    await client.waitFor(/^HTTP\/1\.1 200 /)
    expect(fx.world.lines.filter((line) => line.level === 'warn')).toEqual([])
    client.socket.destroy()
  })

  it('cuts a refused upload that goes silent in the middle of its body, after answering it', async () => {
    const fx = await start({ discardLimits: NO_BYTE_LIMIT })
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const client = rawHttpClient(fx.port)
    await client.write(chunkedPutHead(`/upload/${ticket.id}`, headersOf({ user: 'u1' })))
    // Past the cap, then silence: the client neither ends its body nor leaves.
    for (let i = 0; i < 6; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.waitFor(/^HTTP\/1\.1 413 [\s\S]*too-large/)
    await fx.tookAll(6 * MEGABYTE)
    // Still open, and the answer not ended: nothing but a limit closes it.
    expect(fx.order).toEqual([])
    fx.timers.find((timer) => timer.ms === LIMITS.idleMs)?.fire()
    // No reset: the client was not writing, and it had its answer.
    expect(await client.closed).toBeNull()
    expect(fx.order).toEqual(['answer-finish'])
    const cuts = fx.world.lines.filter((line) => line.level === 'warn')
    expect(cuts.map((line) => line.message)).toEqual([
      'artifact upload cut: the refused body did not end within the limits',
    ])
    expect(cuts[0]?.meta).toMatchObject({ userId: 'u1', exit: 'idle' })
  })

  it('cuts a refused upload still in its body when the time limit passes', async () => {
    const fx = await start({ discardLimits: NO_BYTE_LIMIT })
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const client = rawHttpClient(fx.port)
    await client.write(chunkedPutHead(`/upload/${ticket.id}`, headersOf({ user: 'u1' })))
    for (let i = 0; i < 6; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.waitFor(/^HTTP\/1\.1 413 [\s\S]*too-large/)
    await fx.tookAll(6 * MEGABYTE)
    fx.timers.find((timer) => timer.ms === LIMITS.maxMs)?.fire()
    expect(await client.closed).toBeNull()
    expect(fx.world.lines.find((line) => line.level === 'warn')?.meta).toMatchObject({
      exit: 'time',
    })
  })

  it('cuts a refused upload that keeps sending past the byte limit, and takes no more than that', async () => {
    const fx = await start({ discardLimits: LIMITS })
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const client = rawHttpClient(fx.port)
    await client.write(chunkedPutHead(`/upload/${ticket.id}`, headersOf({ user: 'u1' })))
    // Keeps writing until the plane closes on it.
    const flood = (async (): Promise<void> => {
      for (let i = 0; i < 64; i += 1) await client.write(chunkOf(MEGABYTE))
    })()
    flood.catch(() => undefined)
    await client.closed
    // The cap, the byte limit, and at most the two reads that crossed them.
    expect(fx.taken()).toBeGreaterThan(ARTIFACT_MAX_BYTES + LIMITS.maxBytes)
    expect(fx.taken()).toBeLessThan(ARTIFACT_MAX_BYTES + LIMITS.maxBytes + MEGABYTE)
    expect(fx.world.lines.find((line) => line.level === 'warn')?.meta).toMatchObject({
      exit: 'bytes',
    })
  })

  it('says so, and cuts nothing, when the sender of a refused upload leaves', async () => {
    let connectionClosed: () => void = () => undefined
    const closed = new Promise<void>((done) => {
      connectionClosed = done
    })
    const fx = await start({
      discardLimits: NO_BYTE_LIMIT,
      onRequest: (req) => {
        req.socket.once('close', () => setImmediate(connectionClosed))
      },
    })
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const client = rawHttpClient(fx.port)
    await client.write(chunkedPutHead(`/upload/${ticket.id}`, headersOf({ user: 'u1' })))
    for (let i = 0; i < 6; i += 1) await client.write(chunkOf(MEGABYTE))
    await client.waitFor(/^HTTP\/1\.1 413 [\s\S]*too-large/)
    client.socket.destroy()
    await closed
    expect(fx.world.lines.map((line) => line.message)).toContain(
      'artifact upload refused: the connection closed before the body ended',
    )
    expect(fx.timers.map((timer) => timer.live)).toEqual([false, false])
    expect(fx.world.lines.filter((line) => line.level === 'warn')).toEqual([])
  })
})

describe('PUT /upload/<ticket> through the hub proxy', () => {
  const owned = { owner, read: { kind: 'signed-in' } as const }

  /** The hub in front of the plane: the only way a client ever reaches it. It names `u1`. */
  async function hubInFrontOf(fx: Fixture): Promise<number> {
    const hub = createServer((clientReq, clientRes) => {
      proxyToUpstream({
        baseUrl: fx.base,
        principalHeaders: headersOf({ user: 'u1' }),
        secret: 'secret',
        upstreamPath: clientReq.url ?? '/',
        clientReq,
        clientRes,
      })
    })
    servers.push(hub)
    await new Promise<void>((done) => hub.listen(0, '127.0.0.1', done))
    const address = hub.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    return address.port
  }

  it('answers 413 to a client that sends a body of any size before it reads, then serves its next request', async () => {
    const fx = await start()
    const hubPort = await hubInFrontOf(fx)
    const id = await seed(fx, { kind: 'signed-in' })
    const who = headersOf({ user: 'u1' })
    const headers = Object.entries(who)
      .map(([name, value]) => `${name}: ${value}\r\n`)
      .join('')
    const client = rawHttpClient(hubPort, { paused: true })
    // Three uploads on one connection: under the plane's old discard bound, just past it (the
    // size that left a paused request on a pooled connection), and far past it.
    for (const megabytes of [12, 38, 96]) {
      const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
      client.socket.pause()
      client.forget()
      await client.write(chunkedPutHead(`/upload/${ticket.id}`, who))
      for (let i = 0; i < megabytes; i += 1) await client.write(chunkOf(MEGABYTE))
      await client.write(LAST_CHUNK)
      client.socket.resume()
      await client.waitFor(/^HTTP\/1\.1 413 [\s\S]*too-large"\}$/)
      // The next request, on the hub's connection and on whatever the hub holds to the plane.
      client.forget()
      await client.write(`GET /${id} HTTP/1.1\r\nhost: spec\r\n${headers}\r\n`)
      const got = await client.waitFor(
        /^HTTP\/1\.1 (\d{3}) [\s\S]*content-length: (\d+)\r\n[\s\S]*\r\n\r\n/i,
      )
      expect(got[1]).toBe('200')
      await client.waitFor(new RegExp(`\\r\\n\\r\\n[\\s\\S]{${String(got[2])}}$`))
    }
    expect(refusalsOf(fx)).toHaveLength(3)
    // Nobody was cut: every refused body was taken to its end.
    expect(fx.world.lines.filter((line) => line.level === 'warn')).toEqual([])
    client.socket.destroy()
  })
})
