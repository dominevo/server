/**
 * An id handed out before its body exists (D1334): what the byte route says of it while the body is
 * made, once it is there, and once nobody waits for it any more.
 */
import { createServer, type Server } from 'node:http'
import { Readable } from 'node:stream'
import {
  type ArtifactOwner,
  type ArtifactStoreResult,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { proxyToUpstream } from '../../../http/reverse-proxy.js'
import { createArtifactPlane } from '../artifact-plane.js'
import { createArtifactsProvider } from '../artifact-provider.js'
import { createArtifactRemovalHook } from '../artifact-removal-hook.js'
import { artifactRecordKinds } from '../artifact-records.js'
import { ArtifactUploadTickets } from '../artifact-tickets.js'
import { makeWorld, recordingLogger, type World } from './support.js'

const owner: ArtifactOwner = { addonId: 'nc', kind: 'nc-media', recordId: 'ncm_1' }
const CAMERA = 12
const caller = { userId: 'root', isAdmin: true }
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))),
  )
})

async function listen(server: Server): Promise<string> {
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return `http://127.0.0.1:${String(address.port)}`
}

const who = (user: string, admin = false): Record<string, string> => ({
  [CALLER_USER_ID_HEADER]: user,
  [CALLER_IS_ADMIN_HEADER]: admin ? '1' : '0',
})

interface Fixture {
  readonly world: World
  readonly provider: ReturnType<typeof createArtifactsProvider>
  readonly base: string
}

async function start(deleted: readonly number[] = []): Promise<Fixture> {
  const world = await makeWorld()
  const tickets = new ArtifactUploadTickets(() => world.clock)
  const logger = recordingLogger(world.lines)
  const plane = createArtifactPlane({ service: world.service, tickets, logger })
  return {
    world,
    provider: createArtifactsProvider({
      service: world.service,
      tickets,
      logger,
      peerBytes: undefined,
      publicOrigin: async () => 'https://hub.example.net',
      isDeviceDeleted: async (id) => deleted.includes(id),
    }),
    base: await listen(createServer((req, res) => void plane.handler(req, res))),
  }
}

/** Reserve for alice: ready in 8 s, given up in 60 s. */
async function reserve(fx: Fixture): Promise<string> {
  const out = await fx.provider.reserve({
    owner,
    read: { kind: 'users', userIds: ['alice'] },
    createdBy: 'notification-center',
    deviceId: CAMERA,
    mime: 'image/gif',
    readyAtMs: fx.world.clock + 8_000,
    giveUpAtMs: fx.world.clock + 60_000,
  })
  if (!out.ok) throw new Error(out.reason)
  return out.id
}

function gif(): Buffer {
  const body = Buffer.alloc(900)
  body.write('GIF89a', 0, 'latin1')
  body.writeUInt16LE(40, 6)
  body.writeUInt16LE(30, 8)
  return body
}

async function fill(
  fx: Fixture,
  reservedId: string,
  by: ArtifactOwner = owner,
  deviceId = CAMERA,
): Promise<ArtifactStoreResult> {
  const received = await fx.world.media.receive(deviceId, Readable.from([gif()]), 'image/gif')
  if (!received.ok) throw new Error(received.reason)
  return fx.world.service.storeMedia({
    owner: by,
    // Narrower and wider than what was promised: the reservation decides.
    read: { kind: 'signed-in' },
    actor: { userId: 'system', isAdmin: true },
    deviceId,
    body: received.body,
    reservedId,
  })
}

describe('a reserved id on the byte route', () => {
  it('answers 425 with when to expect the body, on GET, HEAD and at a width', async () => {
    const fx = await start()
    const id = await reserve(fx)
    const making = {
      state: 'making',
      readyAtMs: fx.world.clock + 8_000,
      giveUpAtMs: fx.world.clock + 60_000,
    }
    for (const path of [id, `${id}?w=320`]) {
      const res = await fetch(`${fx.base}/${path}`, { headers: who('alice') })
      expect(res.status).toBe(425)
      expect(res.headers.get('retry-after')).toBe('1')
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(await res.json()).toEqual(making)
    }
    const head = await fetch(`${fx.base}/${id}`, { method: 'HEAD', headers: who('alice') })
    expect(head.status).toBe(425)
    expect(head.headers.get('retry-after')).toBe('1')
    const wrong = await fetch(`${fx.base}/${id}?w=abc`, { headers: who('alice') })
    expect(wrong.status).toBe(400)
  })

  it('reaches a phone through the hub unchanged', async () => {
    const fx = await start()
    const id = await reserve(fx)
    const hub = await listen(
      createServer((clientReq, clientRes) => {
        proxyToUpstream({
          baseUrl: fx.base,
          principalHeaders: who('alice'),
          secret: 'secret',
          upstreamPath: clientReq.url ?? '/',
          clientReq,
          clientRes,
        })
      }),
    )
    const res = await fetch(`${hub}/${id}`)
    expect(res.status).toBe(425)
    expect(res.headers.get('retry-after')).toBe('1')
    expect(await res.json()).toMatchObject({ state: 'making' })
  })

  it('tells a stranger what it tells him of an id nobody knows, in every state', async () => {
    const fx = await start()
    const id = await reserve(fx)
    const read = async (path: string) => {
      const res = await fetch(`${fx.base}/${path}`, { headers: who('bob') })
      return { status: res.status, body: await res.text(), retry: res.headers.get('retry-after') }
    }
    const nobody = await read(`art_${'x'.repeat(22)}`)
    expect(nobody).toEqual({ status: 404, body: '{"reason":"unknown"}', retry: null })
    expect(await read(id)).toEqual(nobody)
    expect(await read(`${id}?w=abc`)).toEqual(nobody)
    await fx.provider.giveUp({ id, owner })
    expect(await read(id)).toEqual(nobody)
  })

  it('serves the body under the promised id, to whom it was promised', async () => {
    const fx = await start()
    const id = await reserve(fx)
    const stored = await fill(fx, id)
    if (!stored.ok) throw new Error(stored.reason)
    expect(stored.artifact.id).toBe(id)
    const res = await fetch(`${fx.base}/${id}`, { headers: who('alice') })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/gif')
    expect(res.headers.get('cache-control')).toContain('immutable')
    expect(Buffer.from(await res.arrayBuffer())).toEqual(gif())
    expect((await fetch(`${fx.base}/${id}`, { headers: who('bob') })).status).toBe(404)
  })

  it('answers 410 from the give-up instant on, though nobody wrote it down', async () => {
    const fx = await start()
    const id = await reserve(fx)
    fx.world.clock += 59_999
    expect((await fetch(`${fx.base}/${id}`, { headers: who('alice') })).status).toBe(425)
    fx.world.clock += 1
    const res = await fetch(`${fx.base}/${id}?w=320`, { headers: who('alice') })
    expect(res.status).toBe(410)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ state: 'gone', reason: 'not-made' })
    // A body that comes later never turns a "gone" into a picture.
    expect(await fill(fx, id)).toEqual({ ok: false, reason: 'reservation-closed' })
  })

  it('answers 410 as soon as its maker gives up', async () => {
    const fx = await start()
    const id = await reserve(fx)
    expect(await fx.provider.giveUp({ id, owner })).toEqual({ gaveUp: true })
    expect((await fetch(`${fx.base}/${id}`, { headers: who('alice') })).status).toBe(410)
    expect(await fill(fx, id)).toEqual({ ok: false, reason: 'reservation-closed' })
  })

  it('answers 404, never "making", once a body that arrived is deleted', async () => {
    const fx = await start()
    const id = await reserve(fx)
    await fill(fx, id)
    await fx.provider.setOwned({ owner, ids: [], caller })
    expect((await fetch(`${fx.base}/${id}`, { headers: who('alice') })).status).toBe(404)
  })
})

describe('reserving', () => {
  it('fills an id once, and only for the owner it was reserved for', async () => {
    const fx = await start()
    const id = await reserve(fx)
    const closed = { ok: false, reason: 'reservation-closed' }
    expect(await fill(fx, id, { ...owner, recordId: 'ncm_2' })).toEqual(closed)
    expect((await fill(fx, id)).ok).toBe(true)
    expect(await fill(fx, id)).toEqual(closed)
    expect(await fill(fx, `art_${'x'.repeat(22)}`)).toEqual(closed)
    // An arrived body is not something to give up on.
    expect(await fx.provider.giveUp({ id, owner })).toEqual({ gaveUp: false })
  })

  it('is given up only by the owner it was reserved for', async () => {
    const fx = await start()
    const id = await reserve(fx)
    const other = { ...owner, recordId: 'ncm_2' }
    expect(await fx.provider.giveUp({ id, owner: other })).toEqual({ gaveUp: false })
    expect((await fetch(`${fx.base}/${id}`, { headers: who('alice') })).status).toBe(425)
    expect(await fx.provider.giveUp({ id, owner })).toEqual({ gaveUp: true })
  })

  it('takes no body of another device than the one it was reserved for', async () => {
    const fx = await start()
    const id = await reserve(fx)
    expect(await fill(fx, id, owner, CAMERA + 1)).toEqual({
      ok: false,
      reason: 'reservation-closed',
    })
    expect((await fill(fx, id)).ok).toBe(true)
  })

  it('refuses a window that is over, upside down or too far ahead', async () => {
    const fx = await start()
    const { clock } = fx.world
    const input = {
      owner,
      read: { kind: 'signed-in' as const },
      createdBy: 'x',
      deviceId: CAMERA,
      mime: 'image/gif' as const,
    }
    for (const [readyAtMs, giveUpAtMs] of [
      [clock - 2, clock],
      [clock + 9_000, clock + 8_000],
      [clock + 1_000, clock + 601_000],
    ] as const) {
      expect(await fx.provider.reserve({ ...input, readyAtMs, giveUpAtMs })).toEqual({
        ok: false,
        reason: 'bad-window',
      })
    }
  })

  it('reserves nothing for a deleted device, and forgets the ids of one that is removed', async () => {
    const gone = await start([CAMERA])
    await expect(reserve(gone)).rejects.toThrow('device-removed')
    const fx = await start()
    const id = await reserve(fx)
    await createArtifactRemovalHook(fx.world.service).onDeviceRemoved({
      deviceId: CAMERA,
      deletedAt: 1,
      providerAddonId: 'x',
    })
    expect((await fetch(`${fx.base}/${id}`, { headers: who('alice') })).status).toBe(404)
  })

  it('never mints a link for an id that has no body', async () => {
    const fx = await start()
    const id = await reserve(fx)
    expect(await fx.provider.mintLink({ id, caller })).toEqual({ ok: false, reason: 'unknown' })
    expect(await fx.provider.openRead({ id })).toEqual({ ok: false, reason: 'unknown' })
  })

  it('is stored, and cleaned a day after its last change', () => {
    expect(artifactRecordKinds['artifact-reservations'].declaration).toMatchObject({
      database: 'settings',
      retention: { ttlMs: 24 * 60 * 60 * 1000, from: 'write' },
    })
  })
})
