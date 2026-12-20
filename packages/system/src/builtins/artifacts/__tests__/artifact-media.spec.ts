import { existsSync, type ReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import {
  type AddonPeerBytes,
  type ArtifactOwner,
  type ArtifactRow,
  type ArtifactStoreResult,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  type PeerBytesTicket,
} from '@dominevo/types'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createArtifactPlane } from '../artifact-plane.js'
import { createArtifactsProvider } from '../artifact-provider.js'
import { armArtifactRemovalReconcile, createArtifactRemovalHook } from '../artifact-removal-hook.js'
import { ArtifactUploadTickets } from '../artifact-tickets.js'
import { imageOf, makeWorld, recordingLogger, type World } from './support.js'

const owner: ArtifactOwner = { addonId: 'nc', kind: 'notification', recordId: 'n1' }
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))),
  )
})

/** A clip: an `ftyp` box with an `isom` brand, then `size - 12` bytes counting up. */
function mp4Of(size: number): Buffer {
  const body = Buffer.alloc(size)
  body.writeUInt32BE(24, 0)
  body.write('ftypisom', 4, 'latin1')
  for (let index = 12; index < size; index += 1) body[index] = index % 251
  return body
}

function gifOf(size: number, width = 40, height = 30): Buffer {
  const body = Buffer.alloc(size)
  body.write('GIF89a', 0, 'latin1')
  body.writeUInt16LE(width, 6)
  body.writeUInt16LE(height, 8)
  return body
}

async function putMedia(
  world: World,
  deviceId: number,
  bytes: Buffer,
  declared?: 'video/mp4' | 'audio/mp4' | 'image/gif' | 'image/png',
  recordId = 'n1',
): Promise<ArtifactStoreResult> {
  const received = await world.media.receive(deviceId, Readable.from([bytes]), declared)
  if (!received.ok) return { ok: false, reason: received.reason }
  return world.service.storeMedia({
    owner: { ...owner, recordId },
    read: { kind: 'users', userIds: ['u1'] },
    actor: { userId: 'u1', isAdmin: false },
    deviceId,
    body: received.body,
  })
}

async function mediaRow(
  world: World,
  deviceId: number,
  bytes: Buffer,
  declared?: 'video/mp4' | 'audio/mp4' | 'image/gif' | 'image/png',
  recordId = 'n1',
): Promise<ArtifactRow> {
  const stored = await putMedia(world, deviceId, bytes, declared, recordId)
  if (!stored.ok) throw new Error(`fixture: ${stored.reason}`)
  return stored.artifact
}

describe('media bodies', () => {
  it('keeps a clip under <root>/<deviceId>/store/<id>, never in the addon data dir', async () => {
    const world = await makeWorld()
    const row = await mediaRow(world, 12, mp4Of(2000))
    expect(row.placement).toBe('media')
    expect(row.deviceId).toBe(12)
    expect(row.mime).toBe('video/mp4')
    expect(existsSync(join(world.mediaRoot, '12', 'store', row.id))).toBe(true)
    expect(existsSync(join(world.dir, 'bytes', row.id))).toBe(false)
    expect(await readdir(join(world.mediaRoot, '12', 'store'))).toEqual([row.id])
  })

  it('refuses a body whose bytes say PNG when the producer said GIF, and leaves nothing behind', async () => {
    const world = await makeWorld()
    const stored = await putMedia(world, 12, await imageOf('png'), 'image/gif')
    expect(stored).toEqual({ ok: false, reason: 'mime-mismatch' })
    expect(await readdir(join(world.mediaRoot, '12', 'store'))).toEqual([])
  })

  it('reads a GIF by its header, and cuts one over 20 MiB as it arrives', async () => {
    const world = await makeWorld()
    const row = await mediaRow(world, 12, gifOf(500, 64, 48))
    expect([row.mime, row.width, row.height]).toEqual(['image/gif', 64, 48])
    const big = await putMedia(world, 12, gifOf(20 * 1024 * 1024 + 1), 'image/gif', 'n2')
    expect(big).toEqual({ ok: false, reason: 'too-large' })
    expect(await readdir(join(world.mediaRoot, '12', 'store'))).toEqual([row.id])
  })

  it('refuses a body that is none of the supported formats', async () => {
    const world = await makeWorld()
    expect(await putMedia(world, 12, Buffer.from('<html>not media at all</html>'))).toEqual({
      ok: false,
      reason: 'unsupported-format',
    })
  })
})

interface PlaneFixture {
  readonly world: World
  readonly base: string
  readonly link: string
  readonly openFile: ReturnType<typeof vi.fn>
}

async function startPlane(
  world: World,
  options: {
    readonly stallMs?: number
    readonly openFile?: (
      path: string,
      range: { readonly start: number; readonly end: number },
    ) => ReadStream
  } = {},
): Promise<PlaneFixture> {
  const { createReadStream } = await import('node:fs')
  const openFile = vi.fn(options.openFile ?? createReadStream)
  const plane = createArtifactPlane({
    service: world.service,
    tickets: new ArtifactUploadTickets(() => world.clock),
    logger: recordingLogger(world.lines),
    openFile,
    ...(options.stallMs !== undefined ? { stallMs: options.stallMs } : {}),
  })
  const listen = async (handler: typeof plane.handler): Promise<string> => {
    const server = createServer((req, res) => void handler(req, res))
    servers.push(server)
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    return `http://127.0.0.1:${String(address.port)}`
  }
  return {
    world,
    openFile,
    base: await listen(plane.handler),
    link: await listen(plane.linkHandler),
  }
}

const reader = { [CALLER_USER_ID_HEADER]: 'u1', [CALLER_IS_ADMIN_HEADER]: '0' }

describe('GET /<id> of a media artifact', () => {
  it('answers bytes=100-199 with 206 and exactly those 100 bytes', async () => {
    const world = await makeWorld()
    const source = mp4Of(5000)
    const row = await mediaRow(world, 12, source)
    const fx = await startPlane(world)
    const res = await fetch(`${fx.base}/${row.id}`, {
      headers: { ...reader, range: 'bytes=100-199' },
    })
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes 100-199/5000')
    expect(res.headers.get('content-type')).toBe('video/mp4')
    const body = Buffer.from(await res.arrayBuffer())
    expect(body.length).toBe(100)
    expect(body.equals(source.subarray(100, 200))).toBe(true)
    const past = await fetch(`${fx.base}/${row.id}`, {
      headers: { ...reader, range: 'bytes=9000-' },
    })
    expect(past.status).toBe(416)
  })

  it('streams the whole body, and a HEAD answers from stat without opening the file', async () => {
    const world = await makeWorld()
    const source = mp4Of(5000)
    const row = await mediaRow(world, 12, source)
    const fx = await startPlane(world)
    const head = await fetch(`${fx.base}/${row.id}`, { method: 'HEAD', headers: reader })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe('5000')
    expect(fx.openFile).not.toHaveBeenCalled()
    const whole = await fetch(`${fx.base}/${row.id}`, { headers: reader })
    expect(Buffer.from(await whole.arrayBuffer()).equals(source)).toBe(true)
    expect(fx.openFile).toHaveBeenCalledTimes(1)
  })

  it('serves a still at the ladder width above the ask, and ignores the width on a clip', async () => {
    const world = await makeWorld()
    const wide = await mediaRow(world, 12, await imageOf('png', 800, 400), 'image/png', 'n1')
    const clip = await mediaRow(world, 12, mp4Of(3000), undefined, 'n2')
    const fx = await startPlane(world)
    const small = await fetch(`${fx.base}/${wide.id}?w=200`, { headers: reader })
    expect(small.status).toBe(200)
    const meta = await sharp(Buffer.from(await small.arrayBuffer())).metadata()
    expect(meta.width).toBe(256)
    const bad = await fetch(`${fx.base}/${wide.id}?w=abc`, { headers: reader })
    expect(bad.status).toBe(400)
    const same = await fetch(`${fx.base}/${clip.id}?w=200`, { headers: reader })
    expect(Buffer.from(await same.arrayBuffer()).length).toBe(3000)
    expect(same.headers.get('etag')).toBe(`"${clip.id}"`)
  })

  it('answers the same 404 for a body that left the disk', async () => {
    const world = await makeWorld()
    const row = await mediaRow(world, 12, mp4Of(800))
    await world.media.remove(12, row.id)
    const fx = await startPlane(world)
    const res = await fetch(`${fx.base}/${row.id}`, { headers: reader })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ reason: 'unknown' })
  })
})

describe('minted links', () => {
  it('opens a body with no session until it expires, is spent, or its artifact is deleted', async () => {
    const world = await makeWorld()
    const row = await mediaRow(world, 12, mp4Of(3000))
    const fx = await startPlane(world)
    const mint = await world.service.mintLink({
      id: row.id,
      actor: { userId: 'u1', isAdmin: false },
      ttlMs: 60_000,
      maxUses: 2,
    })
    if (mint === null) throw new Error('mint')
    const url = `${fx.link}/${mint.ticket}`
    expect((await fetch(url, { method: 'HEAD' })).status).toBe(200)
    expect((await fetch(url, { headers: { range: 'bytes=10-19' } })).status).toBe(206)
    expect((await fetch(url)).status).toBe(200)
    expect((await fetch(url)).status).toBe(404)
    const fresh = await world.service.mintLink({
      id: row.id,
      actor: { userId: 'u1', isAdmin: false },
    })
    if (fresh === null) throw new Error('mint')
    world.clock += 2 * 60 * 60 * 1000
    expect((await fetch(`${fx.link}/${fresh.ticket}`)).status).toBe(404)
  })

  it('spends a use on EVERY GET that streams bytes, a Range from the middle too, and none on a HEAD', async () => {
    const world = await makeWorld()
    const row = await mediaRow(world, 12, mp4Of(3000))
    const fx = await startPlane(world)
    const mint = await world.service.mintLink({
      id: row.id,
      actor: { userId: 'u1', isAdmin: false },
      maxUses: 1,
    })
    if (mint === null) throw new Error('mint')
    const url = `${fx.link}/${mint.ticket}`
    expect((await fetch(url, { method: 'HEAD' })).status).toBe(200)
    expect((await fetch(url, { headers: { range: 'bytes=1-' } })).status).toBe(206)
    expect((await fetch(url, { headers: { range: 'bytes=1-' } })).status).toBe(404)
    expect((await fetch(url)).status).toBe(404)
  })

  it('leaves the use unspent when the body cannot be opened', async () => {
    const world = await makeWorld()
    const row = await mediaRow(world, 12, mp4Of(3000))
    const { createReadStream } = await import('node:fs')
    let failing = true
    const fx = await startPlane(world, {
      openFile: (path, range) =>
        failing ? createReadStream(`${path}.missing`, range) : createReadStream(path, range),
    })
    const mint = await world.service.mintLink({
      id: row.id,
      actor: { userId: 'u1', isAdmin: false },
      maxUses: 1,
    })
    if (mint === null) throw new Error('mint')
    const url = `${fx.link}/${mint.ticket}`
    expect((await fetch(url)).status).toBe(404)
    expect((await world.service.listLinksOf(row.id))[0]?.usesLeft).toBe(1)
    failing = false
    expect((await fetch(url)).status).toBe(200)
    expect((await world.service.listLinksOf(row.id))[0]?.usesLeft).toBe(0)
  })

  it('stores only the hash of the ticket, and dies with its artifact', async () => {
    const world = await makeWorld()
    const row = await mediaRow(world, 12, mp4Of(3000))
    const fx = await startPlane(world)
    const mint = await world.service.mintLink({
      id: row.id,
      actor: { userId: 'u1', isAdmin: false },
    })
    if (mint === null) throw new Error('mint')
    const rows = await world.service.listLinksOf(row.id)
    expect(rows).toHaveLength(1)
    expect(JSON.stringify(rows)).not.toContain(mint.ticket)
    expect(rows[0]?.id).toMatch(/^[0-9a-f]{64}$/)
    expect(mint.expiresAt - world.clock).toBeLessThanOrEqual(24 * 60 * 60 * 1000)
    await world.service.setOwned({ ...owner }, [], { userId: 'u1', isAdmin: false })
    expect((await fetch(`${fx.link}/${mint.ticket}`)).status).toBe(404)
    expect(await world.service.listLinksOf(row.id)).toHaveLength(0)
    expect(existsSync(join(world.mediaRoot, '12', 'store', row.id))).toBe(false)
  })

  it('is not minted for a stranger, and never longer than 24 h or for more than 20 reads', async () => {
    const world = await makeWorld()
    const row = await mediaRow(world, 12, mp4Of(800))
    expect(
      await world.service.mintLink({ id: row.id, actor: { userId: 'u2', isAdmin: false } }),
    ).toBeNull()
    const greedy = await world.service.mintLink({
      id: row.id,
      actor: { userId: 'u1', isAdmin: false },
      ttlMs: 999 * 60 * 60 * 1000,
      maxUses: 500,
    })
    expect(greedy?.maxUses).toBe(20)
    expect((greedy?.expiresAt ?? 0) - world.clock).toBe(24 * 60 * 60 * 1000)
  })
})

function providerOf(
  world: World,
  peerBytes: AddonPeerBytes | undefined,
  origin: string | null,
  isDeviceDeleted?: (deviceId: number) => Promise<boolean>,
) {
  return createArtifactsProvider({
    service: world.service,
    tickets: new ArtifactUploadTickets(() => world.clock),
    logger: recordingLogger(world.lines),
    peerBytes,
    media: world.media,
    publicOrigin: async () => origin,
    ...(isDeviceDeleted !== undefined ? { isDeviceDeleted } : {}),
  })
}

const ticket: PeerBytesTicket = {
  url: 'http://127.0.0.1:1/x',
  hostNodeId: 'agent-a',
  expiresAtMs: 1,
  declaredBytes: null,
}

function peerBytesWith(open: AddonPeerBytes['open']): AddonPeerBytes {
  const refuse = async (): Promise<never> => {
    throw new Error('not used')
  }
  return {
    hostNodeId: 'hub',
    outstanding: 0,
    offer: refuse,
    offerBuffer: refuse,
    offerFile: refuse,
    open,
  }
}

describe('the provider', () => {
  it('refuses a ticket minted on another node by name', async () => {
    const world = await makeWorld()
    const provider = providerOf(
      world,
      peerBytesWith(async () => ({ kind: 'refused', code: 'cross-node', detail: 'other host' })),
      null,
    )
    const result = await provider.importTicket({
      owner,
      read: { kind: 'signed-in' },
      createdBy: 'system',
      ticket,
      placement: 'media',
      deviceId: 12,
    })
    expect(result).toEqual({ ok: false, reason: 'ticket-refused', detail: 'cross-node' })
  })

  it('imports a media body from a ticket and needs a device for it', async () => {
    const world = await makeWorld()
    const clip = mp4Of(4000)
    const provider = providerOf(
      world,
      peerBytesWith(async () => ({
        kind: 'body',
        body: {
          status: 200,
          contentType: 'video/mp4',
          declaredBytes: clip.length,
          stream: Readable.from([clip]),
          writeToFile: async () => ({ kind: 'written', bytes: 0 }),
          cancel: () => undefined,
        },
      })),
      null,
    )
    const input = { owner, read: { kind: 'signed-in' as const }, createdBy: 'system', ticket }
    expect(await provider.importTicket({ ...input, placement: 'media' })).toEqual({
      ok: false,
      reason: 'device-required',
    })
    const stored = await provider.importTicket({
      ...input,
      placement: 'media',
      deviceId: 12,
      mime: 'video/mp4',
    })
    if (!stored.ok) throw new Error(stored.reason)
    expect(existsSync(join(world.mediaRoot, '12', 'store', stored.artifact.id))).toBe(true)
  })

  it('mints a link on the public endpoint and never on loopback', async () => {
    const world = await makeWorld()
    const row = await mediaRow(world, 12, mp4Of(800))
    const caller = { userId: 'u1', isAdmin: false }
    const loopback = await providerOf(world, undefined, 'http://127.0.0.1:4443').mintLink({
      id: row.id,
      caller,
    })
    expect(loopback).toEqual({ ok: false, reason: 'no-public-endpoint' })
    const minted = await providerOf(world, undefined, 'https://hub.example.com:4443').mintLink({
      id: row.id,
      caller,
    })
    if (!minted.ok) throw new Error(minted.reason)
    expect(minted.url).toMatch(
      /^https:\/\/hub\.example\.com:4443\/addon\/artifacts\/t\/[A-Za-z0-9_-]{22}$/,
    )
    expect(await world.service.listLinksOf(row.id)).toHaveLength(1)
  })
})

describe('device removal', () => {
  it('removes only that device’s media rows, bodies and links', async () => {
    const world = await makeWorld()
    const doomed = await mediaRow(world, 5, mp4Of(800), undefined, 'n1')
    const kept = await mediaRow(world, 6, mp4Of(800), undefined, 'n2')
    const doomedLink = await world.service.mintLink({
      id: doomed.id,
      actor: { userId: 'u1', isAdmin: false },
    })
    const keptLink = await world.service.mintLink({
      id: kept.id,
      actor: { userId: 'u1', isAdmin: false },
    })
    expect(doomedLink).not.toBeNull()
    expect(keptLink).not.toBeNull()
    const hook = createArtifactRemovalHook(world.service)
    expect(await hook.listDeviceData()).toEqual([
      { store: 'artifactMedia', deviceId: 5, count: 1 },
      { store: 'artifactMedia', deviceId: 6, count: 1 },
    ])
    const result = await hook.onDeviceRemoved({ deviceId: 5, deletedAt: 1, providerAddonId: 'x' })
    expect(result).toEqual({ counts: { artifactMedia: 1 } })
    expect(await world.service.describe(doomed.id)).toBeNull()
    expect(existsSync(join(world.mediaRoot, '5'))).toBe(true)
    expect(existsSync(join(world.mediaRoot, '5', 'store'))).toBe(false)
    expect(await world.service.listLinksOf(doomed.id)).toHaveLength(0)
    expect(await world.service.describe(kept.id)).not.toBeNull()
    expect(existsSync(join(world.mediaRoot, '6', 'store', kept.id))).toBe(true)
    expect(await world.service.listLinksOf(kept.id)).toHaveLength(1)
    expect(await hook.onDeviceRemoved({ deviceId: 5, deletedAt: 1, providerAddonId: 'x' })).toEqual(
      { counts: {} },
    )
  })
})

describe('late writes', () => {
  it('refuses an import for a device that was deleted, and creates no directory for it', async () => {
    const world = await makeWorld()
    const clip = mp4Of(4000)
    const open = vi.fn(async () => ({
      kind: 'body' as const,
      body: {
        status: 200,
        contentType: 'video/mp4',
        declaredBytes: clip.length,
        stream: Readable.from([clip]),
        writeToFile: async () => ({ kind: 'written' as const, bytes: 0 }),
        cancel: () => undefined,
      },
    }))
    const provider = providerOf(
      world,
      peerBytesWith(open),
      null,
      async (deviceId) => deviceId === 13,
    )
    const input = {
      owner,
      read: { kind: 'signed-in' as const },
      createdBy: 'system',
      ticket,
      placement: 'media' as const,
    }
    expect(await provider.importTicket({ ...input, deviceId: 13, mime: 'video/mp4' })).toEqual({
      ok: false,
      reason: 'device-removed',
    })
    expect(open).not.toHaveBeenCalled()
    expect(existsSync(join(world.mediaRoot, '13'))).toBe(false)
  })

  it('leaves no temp file when adopting the body into place fails', async () => {
    const world = await makeWorld()
    const received = await world.media.receive(12, Readable.from([mp4Of(2000)]), 'video/mp4')
    if (!received.ok) throw new Error('receive')
    vi.spyOn(world.media, 'adopt').mockRejectedValueOnce(new Error('rename failed'))
    await expect(
      world.service.storeMedia({
        owner,
        read: { kind: 'signed-in' },
        actor: { userId: 'u1', isAdmin: false },
        deviceId: 12,
        body: received.body,
      }),
    ).rejects.toThrow('rename failed')
    expect(await readdir(join(world.mediaRoot, '12', 'store'))).toEqual([])
  })
})

describe('the removal catch-up', () => {
  it('sweeps the store of a device whose tombstone predates the boot, and only that device', async () => {
    const world = await makeWorld()
    const gone = await mediaRow(world, 12, mp4Of(1000), undefined, 'n1')
    const kept = await mediaRow(world, 13, mp4Of(1000), undefined, 'n2')
    const query = vi.fn(async () => [
      { deviceId: 12, deletedAt: Date.now() - 86_400_000, providerAddonId: 'x' },
    ])
    const disarm = armArtifactRemovalReconcile(
      { deviceManager: { listDeletedSince: { query } } },
      recordingLogger(world.lines),
      createArtifactRemovalHook(world.service),
    )
    try {
      await vi.waitFor(() => {
        expect(existsSync(join(world.mediaRoot, '12', 'store', gone.id))).toBe(false)
      })
      expect(existsSync(join(world.mediaRoot, '13', 'store', kept.id))).toBe(true)
    } finally {
      disarm()
    }
  })
})
