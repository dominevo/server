/**
 * The image of a bucket or a group (planning#1281): who may set it, the one-shot upload, the PNG
 * check, the content-addressed store, the garbage sweep, and the byte plane.
 *
 * Disarm: remove the magic-byte check and a text file is stored; remove the ticket's user
 * binding and another person redeems it; remove `isPending` and a sweep deletes an image before
 * its row lands; remove the group read from the sweep and a group's image is deleted; skip the
 * sweep in `delete` and a deleted bucket leaves its image on disk; skip the hash pattern in the
 * plane and `..%2F` reaches the filesystem.
 */
import { createServer, request, type Server } from 'node:http'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BUCKET_IMAGE_MAX_BYTES,
  type BucketImage,
  BucketImageSchema,
  type CapCaller,
  makeInMemoryRecords,
  SYSTEM_BUCKET_IDS,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBucketAssetHandler } from '../buckets/bucket-asset-plane.js'
import { BucketAssetStore, checkImageBytes } from '../buckets/bucket-asset-store.js'
import { BucketImageTickets } from '../buckets/bucket-asset-tickets.js'
import { personalDeviceBucketRecordKinds } from '../buckets/bucket-records.js'
import { BucketImageService, type GroupImageRow } from '../buckets/bucket-image-service.js'
import { BucketPostStore } from '../buckets/bucket-post-store.js'
import { BucketSendLimiter } from '../buckets/bucket-send-limiter.js'
import { BucketService } from '../buckets/bucket-service.js'
import { BucketStore } from '../buckets/bucket-store.js'
import { spyLogger } from './push-test-support.js'

const admin: CapCaller = { userId: 'root', isAdmin: true }
const ann: CapCaller = { userId: 'ann', isAdmin: false }
const bob: CapCaller = { userId: 'bob', isAdmin: false }

const ACCOUNTS = ['root', 'ann', 'bob'].map((id) => ({
  id,
  isAdmin: id === 'root',
  disabled: false,
}))

/** A body that starts with the PNG signature; `tag` makes each one a different image. */
function png(tag: string, extra = 0): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(tag),
    Buffer.alloc(extra),
  ])
}

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'bucket-assets-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function setup(options: { readonly planeAvailable?: boolean } = {}) {
  const memory = makeInMemoryRecords('provider-personal-devices', { now: () => 1_000 })
  await memory.records.declare(personalDeviceBucketRecordKinds)
  const store = BucketStore.of(memory.records)
  await store.seedSystemBuckets(1_000)
  const groups: {
    rows: GroupImageRow[]
    failRead: boolean
    /** Rows answered to the next reads, one array per read, before `rows` takes over. */
    queue: GroupImageRow[][]
  } = {
    rows: [{ id: 'grp-1', image: null }],
    failRead: false,
    queue: [],
  }
  const assets = new BucketAssetStore(join(dir, 'assets'))
  let clock = 1_000
  const images = new BucketImageService({
    store,
    assets,
    tickets: new BucketImageTickets(() => clock),
    routeBase: '/addon/provider-personal-devices',
    now: () => clock,
    logger: spyLogger(),
    planeAvailable: options.planeAvailable ?? true,
    groups: {
      list: async () => {
        if (groups.failRead) throw new Error('groups unreadable')
        return groups.queue.shift() ?? groups.rows
      },
      set: async (id, image) => {
        groups.rows = groups.rows.map((row) => (row.id === id ? { id, image } : row))
      },
    },
  })
  let n = 0
  const service = new BucketService({
    store,
    posts: BucketPostStore.of(memory.records),
    deliver: async () => ({
      summary: { sent: 0, failed: 0, muted: 0, skipped: 0 },
      recipients: [],
    }),
    users: async () => ACCOUNTS,
    limiter: new BucketSendLimiter(),
    senderLimiter: new BucketSendLimiter({ burst: 1_000, refillMs: 1_000 }),
    now: () => clock,
    newId: () => `bucket-${(n += 1)}`,
    logger: spyLogger(),
    images,
  })
  return { store, groups, assets, images, service, tick: (ms: number) => (clock += ms) }
}

/** The ticket id out of an upload path. */
const ticketOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

async function upload(
  world: Awaited<ReturnType<typeof setup>>,
  target: Parameters<BucketService['requestImageUpload']>[0]['target'],
  caller: CapCaller,
  body: Buffer,
) {
  const { path } = await world.service.requestImageUpload({ target, caller })
  return world.images.accept({ ticket: ticketOf(path), caller, body })
}

describe('checkImageBytes', () => {
  it('takes a PNG, names it by the first 12 hex of its sha256 and refuses the rest', () => {
    const ok = checkImageBytes(png('a'))
    expect(ok).toMatchObject({ kind: 'ok', image: { mime: 'image/png' } })
    expect(ok.kind === 'ok' && ok.image.hash).toMatch(/^[0-9a-f]{12}$/)
    expect(checkImageBytes(Buffer.from('GIF89a not a png'))).toEqual({
      kind: 'refused',
      reason: 'not-png',
    })
    expect(checkImageBytes(Buffer.alloc(0))).toEqual({ kind: 'refused', reason: 'empty' })
    expect(checkImageBytes(png('big', BUCKET_IMAGE_MAX_BYTES))).toEqual({
      kind: 'refused',
      reason: 'too-large',
    })
    expect(checkImageBytes(png('edge', BUCKET_IMAGE_MAX_BYTES - 12)).kind).toBe('ok')
  })
})

describe('setting an image on a bucket', () => {
  it('stores the PNG under its hash and the bucket row carries { hash, mime }', async () => {
    const world = await setup()
    const bucket = await world.service.create({ name: 'Garage', glyph: 'car', caller: ann })
    const accepted = await upload(world, { kind: 'bucket', id: bucket.id }, ann, png('one'))
    expect(accepted.kind).toBe('ok')
    const image = accepted.kind === 'ok' ? accepted.image : null
    expect(image).toMatchObject({ mime: 'image/png' })
    expect(await world.store.get(bucket.id)).toMatchObject({ image })
    expect((await world.assets.get(image?.hash ?? ''))?.equals(png('one'))).toBe(true)
    const listed = await world.service.list({ caller: ann })
    expect(listed.buckets.find((b) => b.id === bucket.id)?.image).toEqual(image)
  })

  it('gates like update: a plain grantee, a stranger and a system bucket for a non-admin are refused', async () => {
    const world = await setup()
    const bucket = await world.service.create({
      name: 'Garage',
      glyph: 'car',
      grants: [{ userId: 'bob', level: 'receive' }],
      caller: ann,
    })
    await expect(
      world.service.requestImageUpload({ target: { kind: 'bucket', id: bucket.id }, caller: bob }),
    ).rejects.toThrow(/cannot do this/)
    await expect(
      world.service.requestImageUpload({
        target: { kind: 'bucket', id: SYSTEM_BUCKET_IDS.regular },
        caller: ann,
      }),
    ).rejects.toThrow(/cannot do this/)
    await expect(
      world.service.requestImageUpload({ target: { kind: 'bucket', id: 'nope' }, caller: ann }),
    ).rejects.toThrow(/not found/i)
    // A manage grantee and an administrator pass.
    const shared = await world.service.create({
      name: 'Shared',
      glyph: 'car',
      grants: [{ userId: 'bob', level: 'manage' }],
      caller: ann,
    })
    await expect(
      world.service.requestImageUpload({ target: { kind: 'bucket', id: shared.id }, caller: bob }),
    ).resolves.toMatchObject({ maxBytes: BUCKET_IMAGE_MAX_BYTES })
    await expect(
      world.service.requestImageUpload({
        target: { kind: 'bucket', id: SYSTEM_BUCKET_IDS.regular },
        caller: admin,
      }),
    ).resolves.toBeDefined()
  })

  it('refuses a body that is not a PNG, one over 512 KB, and stores neither', async () => {
    const world = await setup()
    const bucket = await world.service.create({ name: 'Garage', glyph: 'car', caller: ann })
    const target = { kind: 'bucket', id: bucket.id } as const
    expect(await upload(world, target, ann, Buffer.from('<svg/>'))).toMatchObject({
      kind: 'refused',
      status: 400,
      reason: 'not-png',
    })
    expect(await upload(world, target, ann, png('big', BUCKET_IMAGE_MAX_BYTES))).toMatchObject({
      kind: 'refused',
      status: 413,
      reason: 'too-large',
    })
    expect(await world.assets.list()).toEqual([])
    expect((await world.store.get(bucket.id))?.image).toBeUndefined()
  })

  it('a ticket is one-shot, bound to the person who asked, and expires', async () => {
    const world = await setup()
    const bucket = await world.service.create({
      name: 'Garage',
      glyph: 'car',
      grants: [{ userId: 'bob', level: 'manage' }],
      caller: ann,
    })
    const target = { kind: 'bucket', id: bucket.id } as const
    const first = await world.service.requestImageUpload({ target, caller: ann })
    // Another person cannot redeem it, and that spends it.
    expect(
      await world.images.accept({ ticket: ticketOf(first.path), caller: bob, body: png('x') }),
    ).toMatchObject({ kind: 'refused', status: 403, reason: 'no-ticket' })
    expect(
      await world.images.accept({ ticket: ticketOf(first.path), caller: ann, body: png('x') }),
    ).toMatchObject({ kind: 'refused', reason: 'no-ticket' })
    const second = await world.service.requestImageUpload({ target, caller: ann })
    expect(
      (await world.images.accept({ ticket: ticketOf(second.path), caller: ann, body: png('y') }))
        .kind,
    ).toBe('ok')
    expect(
      await world.images.accept({ ticket: ticketOf(second.path), caller: ann, body: png('y') }),
    ).toMatchObject({ kind: 'refused', reason: 'no-ticket' })
    const late = await world.service.requestImageUpload({ target, caller: ann })
    world.tick(61_000)
    expect(
      await world.images.accept({ ticket: ticketOf(late.path), caller: ann, body: png('z') }),
    ).toMatchObject({ kind: 'refused', reason: 'no-ticket' })
  })

  it('a bucket unshared since the ticket was handed out is refused at the upload (the person no longer sees it)', async () => {
    const world = await setup()
    const bucket = await world.service.create({
      name: 'Shared',
      glyph: 'car',
      grants: [{ userId: 'bob', level: 'manage' }],
      caller: ann,
    })
    const target = { kind: 'bucket', id: bucket.id } as const
    const { path } = await world.service.requestImageUpload({ target, caller: bob })
    await world.service.update({ id: bucket.id, grants: [], caller: ann })
    expect(
      await world.images.accept({ ticket: ticketOf(path), caller: bob, body: png('q') }),
    ).toMatchObject({ kind: 'refused', status: 404, reason: 'not-found' })
    expect(await world.assets.list()).toEqual([])
  })
})

describe('setting an image on a group', () => {
  it('is for an administrator and lands on the group, not the bucket rows', async () => {
    const world = await setup()
    await expect(
      world.service.requestImageUpload({ target: { kind: 'group', id: 'grp-1' }, caller: ann }),
    ).rejects.toThrow(/cannot do this/)
    await expect(
      world.service.requestImageUpload({ target: { kind: 'group', id: 'ghost' }, caller: admin }),
    ).rejects.toThrow(/not found/i)
    const accepted = await upload(world, { kind: 'group', id: 'grp-1' }, admin, png('grp'))
    expect(accepted.kind).toBe('ok')
    expect(world.groups.rows[0]?.image).toEqual(accepted.kind === 'ok' ? accepted.image : null)
  })
})

describe('garbage: an image nothing references is deleted', () => {
  it('clearing an image deletes its file; replacing it deletes the old one', async () => {
    const world = await setup()
    const bucket = await world.service.create({ name: 'Garage', glyph: 'car', caller: ann })
    const target = { kind: 'bucket', id: bucket.id } as const
    const one = await upload(world, target, ann, png('one'))
    const two = await upload(world, target, ann, png('two'))
    const hashes = [one, two].map((a) => (a.kind === 'ok' ? a.image.hash : ''))
    expect(await world.assets.list()).toEqual([hashes[1]])
    await world.service.clearImage({ target, caller: ann })
    expect(await world.assets.list()).toEqual([])
    expect((await world.store.get(bucket.id))?.image).toBeUndefined()
  })

  it('deleting a bucket deletes its image, unless another bucket or a group shows the same one', async () => {
    const world = await setup()
    const a = await world.service.create({ name: 'A', glyph: 'car', caller: ann })
    const b = await world.service.create({ name: 'B', glyph: 'car', caller: ann })
    await upload(world, { kind: 'bucket', id: a.id }, ann, png('same'))
    const second = await upload(world, { kind: 'bucket', id: b.id }, ann, png('same'))
    const hash = second.kind === 'ok' ? second.image.hash : ''
    await world.service.delete({ id: a.id, caller: ann })
    expect(await world.assets.list()).toEqual([hash])
    await world.service.delete({ id: b.id, caller: ann })
    expect(await world.assets.list()).toEqual([])
  })

  it('a group that shows an image keeps it through a bucket delete and loses it with the group', async () => {
    const world = await setup()
    const bucket = await world.service.create({ name: 'A', glyph: 'car', caller: ann })
    await upload(world, { kind: 'bucket', id: bucket.id }, ann, png('shared'))
    const onGroup = await upload(world, { kind: 'group', id: 'grp-1' }, admin, png('shared'))
    const hash = onGroup.kind === 'ok' ? onGroup.image.hash : ''
    await world.service.delete({ id: bucket.id, caller: ann })
    expect(await world.assets.list()).toEqual([hash])
    // The group is deleted elsewhere (core-notifier): the next sweep notices.
    world.groups.rows = []
    expect(await world.images.sweep()).toBe(1)
    expect(await world.assets.list()).toEqual([])
  })

  it('a sweep that cannot read the groups deletes nothing', async () => {
    const world = await setup()
    await upload(world, { kind: 'group', id: 'grp-1' }, admin, png('keep'))
    world.groups.failRead = true
    expect(await world.images.sweep()).toBe(0)
    expect(await world.assets.list()).toHaveLength(1)
  })

  it('never deletes an image whose write is in flight', async () => {
    const world = await setup()
    const image: BucketImage = { hash: '0123456789ab', mime: 'image/png' }
    await world.assets.put(image.hash, png('inflight'))
    await world.assets.whilePending(image.hash, async () => {
      expect(await world.images.sweep()).toBe(0)
    })
    expect(await world.images.sweep()).toBe(1)
  })
})

describe('the sweep against a write that lands while it reads', () => {
  it('a write that begins and lands between the listing and the check does not lose its image', async () => {
    const world = await setup()
    const bucket = await world.service.create({ name: 'Garage', glyph: 'car', caller: ann })
    const bytes = png('raced')
    const checked = checkImageBytes(bytes)
    if (checked.kind !== 'ok') throw new Error('fixture is not a png')
    const { image } = checked
    // The file is already stored (a replaced image of the same bytes); no row references it yet.
    await world.assets.put(image.hash, bytes)
    const original = world.store.list.bind(world.store)
    vi.spyOn(world.store, 'list').mockImplementation(async () => {
      const rows = await original()
      // The sweep holds the OLD rows now; the upload begins and lands before it checks pending.
      await world.assets.whilePending(image.hash, async () => {
        await world.assets.put(image.hash, bytes)
        const row = await world.store.get(bucket.id)
        if (row === null) throw new Error('bucket vanished')
        await world.store.put({ ...row, image })
      })
      return rows
    })
    await world.images.sweep()
    vi.restoreAllMocks()
    expect(await world.assets.list()).toEqual([image.hash])
    expect((await world.store.get(bucket.id))?.image).toEqual(image)
  })

  it('a hash that was pending when the sweep began is left alone', async () => {
    const world = await setup()
    const hash = '0123456789ab'
    await world.assets.put(hash, png('pending'))
    let release: () => void = () => undefined
    const held = world.assets.whilePending(
      hash,
      () => new Promise<void>((resolve) => (release = resolve)),
    )
    const sweeping = world.images.sweep()
    release()
    await held
    await sweeping
    expect(await world.assets.list()).toEqual([hash])
  })
})

describe('the sweep and a group list it cannot trust (D49)', () => {
  it('a group whose image value is not a reference blocks every delete', async () => {
    const world = await setup()
    await world.assets.put('0123456789ab', png('orphan'))
    world.groups.rows = [{ id: 'grp-1', image: 'unreadable' }]
    expect(await world.images.sweep()).toBe(0)
    expect(await world.assets.list()).toEqual(['0123456789ab'])
  })

  it('an empty group list is believed only when a second read says the same', async () => {
    const world = await setup()
    const onGroup = await upload(world, { kind: 'group', id: 'grp-1' }, admin, png('kept'))
    const hash = onGroup.kind === 'ok' ? onGroup.image.hash : ''
    // First read: the provider has not registered yet (empty); the second read has the group.
    world.groups.queue = [[], [{ id: 'grp-1', image: { hash, mime: 'image/png' } }]]
    expect(await world.images.sweep()).toBe(0)
    expect(await world.assets.list()).toEqual([hash])
    // Empty twice: the group is gone, its image goes.
    world.groups.queue = [[], []]
    expect(await world.images.sweep()).toBe(1)
  })
})

describe('without a data plane', () => {
  it('requestImageUpload refuses with a typed reason instead of handing out a ticket that 404s', async () => {
    const world = await setup({ planeAvailable: false })
    const bucket = await world.service.create({ name: 'Garage', glyph: 'car', caller: ann })
    await expect(
      world.service.requestImageUpload({
        target: { kind: 'bucket', id: bucket.id },
        caller: ann,
      }),
    ).rejects.toThrow(/not available on this hub/)
  })
})

describe('the byte plane', () => {
  let server: Server
  let port = 0
  const closers: Array<() => void> = []
  afterEach(() => {
    for (const close of closers.splice(0)) close()
    server?.close()
  })

  async function serve(world: Awaited<ReturnType<typeof setup>>) {
    server = createServer(
      createBucketAssetHandler({ assets: world.assets, images: world.images, logger: spyLogger() }),
    )
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    port = address.port
  }

  function call(
    method: string,
    path: string,
    options: { caller?: CapCaller; body?: Buffer; deviceBinding?: number } = {},
  ): Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }> {
    return new Promise((resolve, reject) => {
      const headers: Record<string, string> = {}
      if (options.caller !== undefined) {
        headers['x-dominevo-user-id'] = encodeURIComponent(options.caller.userId)
        headers['x-dominevo-user-admin'] = options.caller.isAdmin ? '1' : '0'
      }
      if (options.deviceBinding !== undefined) {
        headers['x-dominevo-device-binding'] = String(options.deviceBinding)
      }
      const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        )
      })
      req.on('error', reject)
      req.end(options.body)
    })
  }

  it('PUTs a ticketed PNG, then GETs it back with the immutable private cache header', async () => {
    const world = await setup()
    await serve(world)
    const bucket = await world.service.create({ name: 'Garage', glyph: 'car', caller: ann })
    const { path } = await world.service.requestImageUpload({
      target: { kind: 'bucket', id: bucket.id },
      caller: ann,
    })
    const put = await call('PUT', `/upload/${ticketOf(path)}`, { caller: ann, body: png('wire') })
    expect(put.status).toBe(200)
    const { hash } = BucketImageSchema.parse(JSON.parse(put.body.toString()))
    const got = await call('GET', `/${hash}`, { caller: bob })
    expect(got.status).toBe(200)
    expect(got.headers['content-type']).toBe('image/png')
    expect(got.headers['cache-control']).toBe('private, max-age=31536000, immutable')
    expect(got.body.equals(png('wire'))).toBe(true)
  })

  it('404s an unknown hash and every malformed one before touching storage', async () => {
    const world = await setup()
    await serve(world)
    const read = vi.spyOn(world.assets, 'get')
    expect((await call('GET', '/0123456789ab', { caller: bob })).status).toBe(404)
    expect(read).toHaveBeenCalledTimes(1)
    read.mockClear()
    for (const bad of [
      '..%2F..%2Fetc%2Fpasswd',
      '0123456789AB',
      '0123456789a',
      '0123456789abc',
      '%2e%2e',
    ]) {
      expect((await call('GET', `/${bad}`, { caller: bob })).status).toBe(404)
    }
    expect(read).not.toHaveBeenCalled()
  })

  it('a PUT with no caller is 401, an unknown ticket 403, an oversized body 413', async () => {
    const world = await setup()
    await serve(world)
    expect((await call('PUT', '/upload/t', { body: png('a') })).status).toBe(401)
    expect((await call('PUT', '/upload/t', { caller: ann, body: png('a') })).status).toBe(403)
    const bucket = await world.service.create({ name: 'Garage', glyph: 'car', caller: ann })
    const { path } = await world.service.requestImageUpload({
      target: { kind: 'bucket', id: bucket.id },
      caller: ann,
    })
    const big = await call('PUT', `/upload/${ticketOf(path)}`, {
      caller: ann,
      body: png('big', BUCKET_IMAGE_MAX_BYTES),
    })
    expect(big.status).toBe(413)
    expect(await readdir(dir)).toEqual([])
  })

  it('a device credential reads an image but never uploads one (planning#1285)', async () => {
    const world = await setup()
    await serve(world)
    const bucket = await world.service.create({ name: 'Garage', glyph: 'car', caller: ann })
    const { path } = await world.service.requestImageUpload({
      target: { kind: 'bucket', id: bucket.id },
      caller: ann,
    })
    const put = await call('PUT', `/upload/${ticketOf(path)}`, { caller: ann, body: png('dev') })
    const { hash } = BucketImageSchema.parse(JSON.parse(put.body.toString()))
    const read = await call('GET', `/${hash}`, { caller: ann, deviceBinding: 31 })
    expect(read.status).toBe(200)
    const again = await world.service.requestImageUpload({
      target: { kind: 'bucket', id: bucket.id },
      caller: ann,
    })
    const refused = await call('PUT', `/upload/${ticketOf(again.path)}`, {
      caller: ann,
      body: png('dev2'),
      deviceBinding: 31,
    })
    expect(refused.status).toBe(403)
    expect(JSON.parse(refused.body.toString())).toEqual({ reason: 'device-credential-reads-only' })
  })
})
