import {
  type IncomingMessage,
  type Server,
  type ServerResponse,
  createServer,
  request,
} from 'node:http'
import { connect } from 'node:net'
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
import { ARTIFACT_DRAIN_EXTRA_BYTES } from '../artifact-read-capped.js'
import { ArtifactUploadTickets } from '../artifact-tickets.js'
import { imageOf, makeWorld, recordingLogger, type World } from './support.js'

const owner: ArtifactOwner = { addonId: 'core-notifier', kind: 'notify-group', recordId: 'g1' }
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((done) => {
          // A refused upload is held open, unread, until its drain limit: the teardown does not wait.
          server.closeAllConnections()
          server.close(() => done())
        }),
    ),
  )
})

/** A drain limit no test reaches: whatever closes the connection, it is not the clock. */
const NEVER_CUT_MS = 10 * 60 * 1000
const MEGABYTE = 1024 * 1024

interface Fixture {
  readonly world: World
  readonly tickets: ArtifactUploadTickets
  readonly base: string
  readonly port: number
  readonly readBytes: MockInstance<ArtifactService['readBytes']>
}

interface StartOptions {
  readonly drainLimitMs?: number
  /** Sees every request before the plane does. */
  readonly onRequest?: (req: IncomingMessage, res: ServerResponse) => void
}

async function start(options: StartOptions = {}): Promise<Fixture> {
  const world = await makeWorld()
  const tickets = new ArtifactUploadTickets(() => world.clock)
  const readBytes = vi.spyOn(world.service, 'readBytes')
  const handler = createArtifactPlaneHandler({
    service: world.service,
    tickets,
    logger: recordingLogger(world.lines),
    ...(options.drainLimitMs !== undefined ? { drainLimitMs: options.drainLimitMs } : {}),
  })
  const server = createServer((req, res) => {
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
    port: address.port,
    base: `http://127.0.0.1:${String(address.port)}`,
  }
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
    expect(store).not.toHaveBeenCalled()
    expect(await fx.world.service.listOwned(owner)).toHaveLength(0)
  })

  it('answers 413 to a body that streams past five megabytes without a declared length, and keeps none of it', async () => {
    const fx = await start({ drainLimitMs: NEVER_CUT_MS })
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
    expect(store).not.toHaveBeenCalled()
    expect(await fx.world.service.listOwned(owner)).toHaveLength(0)
  })

  it('leaves the 413 readable by a client that sends its whole body before it reads', async () => {
    // The losing order of planning#1525, forced: not one byte of the answer is read until the
    // last byte of the body was accepted. A server that closes on that writer resets the
    // connection: a write fails and the answer is never seen.
    const fx = await start({ drainLimitMs: NEVER_CUT_MS })
    const store = vi.spyOn(fx.world.service, 'store')
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const outcome = await new Promise<{ status: number | null; failure: string | null }>((done) => {
      const socket = connect({ host: '127.0.0.1', port: fx.port })
      // Paused before the first byte: nothing is read until `resume()` below.
      socket.pause()
      let head = ''
      let settled = false
      const finish = (status: number | null, failure: string | null): void => {
        if (settled) return
        settled = true
        done({ status, failure })
        socket.destroy()
      }
      socket.on('error', (err) => finish(null, err.message))
      socket.on('close', () => finish(null, 'closed before a status line'))
      socket.on('data', (piece: Buffer) => {
        head += piece.toString('latin1')
        const match = /^HTTP\/1\.1 (\d{3}) /.exec(head)
        if (match !== null) finish(Number(match[1]), null)
      })
      const who = Object.entries(headersOf({ user: 'u1' }))
        .map(([name, value]) => `${name}: ${value}\r\n`)
        .join('')
      socket.write(
        `PUT /upload/${ticket.id} HTTP/1.1\r\nhost: plane\r\n${who}transfer-encoding: chunked\r\n\r\n`,
      )
      const chunk = Buffer.concat([
        Buffer.from(`${MEGABYTE.toString(16)}\r\n`),
        Buffer.alloc(MEGABYTE, 1),
        Buffer.from('\r\n'),
      ])
      let sent = 0
      const pump = (failed?: Error | null): void => {
        if (failed) return finish(null, failed.message)
        if (sent >= 12) return void socket.write('0\r\n\r\n', () => socket.resume())
        sent += 1
        socket.write(chunk, pump)
      }
      pump()
    })
    expect(outcome).toEqual({ status: 413, failure: null })
    expect(store).not.toHaveBeenCalled()
  })

  it('stops reading a body that keeps coming past the discard bound, and does not close on it', async () => {
    let stoppedTaking: (seen: { read: number; open: boolean }) => void = () => undefined
    const stopped = new Promise<{ read: number; open: boolean }>((done) => {
      stoppedTaking = done
    })
    const fx = await start({
      drainLimitMs: NEVER_CUT_MS,
      onRequest: (req) => {
        const seen = (): void => stoppedTaking({ read: req.socket.bytesRead, open: !req.destroyed })
        req.once('pause', seen)
        req.once('close', seen)
      },
    })
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const total = ARTIFACT_MAX_BYTES + ARTIFACT_DRAIN_EXTRA_BYTES + 8 * MEGABYTE
    const status = new Promise<number | null>((done) => {
      const req = request(
        new URL(`${fx.base}/upload/${ticket.id}`),
        {
          method: 'PUT',
          headers: { ...headersOf({ user: 'u1' }), 'transfer-encoding': 'chunked' },
        },
        (res) => {
          res.resume()
          done(res.statusCode ?? null)
        },
      )
      req.on('error', () => done(null))
      const chunk = Buffer.alloc(MEGABYTE, 1)
      let sent = 0
      const pump = (): void => {
        if (sent >= total || req.destroyed) return void req.end()
        sent += chunk.length
        req.write(chunk, () => setImmediate(pump))
      }
      pump()
    })
    const seen = await stopped
    // The cap, the discard bound, and what was already in flight: short of what was sent.
    expect(seen.read).toBeGreaterThan(ARTIFACT_MAX_BYTES + ARTIFACT_DRAIN_EXTRA_BYTES)
    expect(seen.read).toBeLessThan(ARTIFACT_MAX_BYTES + ARTIFACT_DRAIN_EXTRA_BYTES + 3 * MEGABYTE)
    expect(seen.open).toBe(true)
    expect(await status).toBe(413)
  })

  it('cuts a refused upload that is still open when its drain limit passes', async () => {
    let cutNow: (answered: boolean) => void = () => undefined
    const cut = new Promise<boolean>((done) => {
      cutNow = done
    })
    const fx = await start({
      drainLimitMs: 20,
      onRequest: (req, res) => {
        req.socket.once('close', () => cutNow(res.writableFinished))
      },
    })
    const ticket = fx.tickets.mint({ ...owned, userId: 'u1' })
    const req = request(
      new URL(`${fx.base}/upload/${ticket.id}`),
      { method: 'PUT', headers: { ...headersOf({ user: 'u1' }), 'transfer-encoding': 'chunked' } },
      (res) => res.resume(),
    )
    req.on('error', () => undefined)
    // Past the cap, then silence: the client neither ends its body nor leaves.
    req.write(Buffer.alloc(ARTIFACT_MAX_BYTES + MEGABYTE, 1))
    // The server closed the connection, and had answered before it did.
    expect(await cut).toBe(true)
  })
})
