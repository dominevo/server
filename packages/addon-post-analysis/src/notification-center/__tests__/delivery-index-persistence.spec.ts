/**
 * A notification opened later still opens (planning#1384): a delivery between 30 minutes and 24 h
 * old is served its attachment AND its live view, one past 24 h is refused by name, and the
 * delivery index survives a restart (a new index over the same records), bounded by the same
 * TTL and maximum.
 *
 * The opaque `dlv_` reference of a delivery is minted once and is the same after a restart.
 *
 * Disarm: 30 min live window back -> the live case answers 410; no `store.save` in `register` or
 * no `hydrate` at boot -> the restart cases answer `unknown`; no trim/purge on hydrate -> the
 * bound and TTL cases keep what they must drop.
 */
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  type IScopedLogger,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { groupPostDeliveryId } from '../content-set.js'
import {
  DELIVERY_INDEX_MAX,
  DELIVERY_INDEX_POSTS_MAX,
  DELIVERY_INDEX_TTL_MS,
  type DeliveryRegistration,
  NcDeliveryIndex,
} from '../delivery-index.js'
import { NcDeliveryIndexStore, onceUnlessFailed } from '../delivery-index-store.js'
import { createLiveExchangeHandler, type NcLiveExchangePorts } from '../live-exchange-plane.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

const T0 = 1_800_000_000_000
const clock = { now: T0 }

function logger(): IScopedLogger & { info: ReturnType<typeof vi.fn> } {
  const l = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => l }
  return l as unknown as IScopedLogger & { info: ReturnType<typeof vi.fn> }
}

let server: Server | null = null
afterEach(() => {
  server?.close()
  server = null
})

async function call(
  handler: DataPlaneHandler,
  method: 'GET' | 'POST',
  path: string,
  userId: string,
): Promise<{ status: number; body: string }> {
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const port = (server?.address() as AddressInfo).port
  const headers = { [CALLER_USER_ID_HEADER]: userId, [CALLER_DEVICE_BINDING_HEADER]: '7' }
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let text = ''
      res.on('data', (c) => {
        text += String(c)
      })
      res.on('end', () => ok({ status: res.statusCode ?? 0, body: text }))
    })
    req.on('error', fail)
    req.end()
  })
}

const RECORD: DeliveryRegistration = {
  deliveryId: 'd1',
  ownerUserId: 'ann',
  cameraDeviceId: 12,
  media: [{ kind: 'still', artifactId: 'a-still' }],
}

const ports: NcLiveExchangePorts = {
  camera: async () => 'ok',
  publicBase: async () => 'https://hub.example.com',
  mint: async () => ({
    status: 'ok',
    token: 'tok',
    expiresAt: clock.now + 600_000,
    talk: false,
  }),
  liveProtocol: async () => 'webrtc',
  liveProtocolDefault: async () => 'webrtc',
  listControls: async () => ({ status: 'ok', entries: [], version: 'v1v1v1v1v1v' }),
}

function live(index: NcDeliveryIndex, log = logger()): DataPlaneHandler {
  return createLiveExchangeHandler({ index, ports, logger: log })
}

/** An index over `world`, as the addon builds it: attached to the store, then hydrated. */
async function bootIndex(world: ReturnType<typeof makeNcRecords>): Promise<NcDeliveryIndex> {
  const log = makeSilentLogger()
  const index = new NcDeliveryIndex(() => clock.now)
  index.attach(new NcDeliveryIndexStore({ records: world.records, logger: log }), log)
  await index.hydrate()
  return index
}

const settle = () => new Promise<void>((ok) => setTimeout(ok, 20))

describe('a delivery opened later', () => {
  it('serves the live view 2 h after delivery', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const index = await bootIndex(world)
    const ref = index.register(RECORD)
    clock.now = T0 + 2 * 3600_000
    const out = await call(live(index), 'GET', `/${ref}`, 'ann')
    expect(out.status).toBe(200)
    expect(JSON.parse(out.body)).toHaveProperty('token', 'tok')
  })

  it('refuses one older than 24 h by name for the live view, logged with the camera', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const index = await bootIndex(world)
    const ref = index.register(RECORD)
    clock.now = T0 + DELIVERY_INDEX_TTL_MS + 1
    const liveLog = logger()
    expect(await call(live(index, liveLog), 'GET', `/${ref}`, 'ann')).toMatchObject({
      status: 404,
    })
    expect(liveLog.info).toHaveBeenCalledWith(
      'live view exchange refused',
      expect.objectContaining({
        tags: { deviceId: 12 },
        meta: expect.objectContaining({ reason: 'expired' }),
      }),
    )
  })
})

describe('the index survives a restart', () => {
  it('a new index over the same store serves the live view of a 2 h old delivery', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    const ref = before.register({
      ...RECORD,
      actionCodes: ['code-1'],
      liveTransport: 'hls',
      liveProfile: 'low',
    })
    await settle()
    expect(ncTable(world, 'delivery-index').has('d1')).toBe(true)

    clock.now = T0 + 2 * 3600_000
    const after = await bootIndex(world)
    expect((await call(live(after), 'GET', `/${ref}`, 'ann')).status).toBe(200)
    expect(after.lookup(ref, 'ann')).toMatchObject({
      ok: true,
      record: { ref, actionCodes: ['code-1'], liveTransport: 'hls', liveProfile: 'low' },
    })
    expect(after.lookup(ref, 'bob')).toMatchObject({ ok: false, reason: 'not-owner' })
  })

  it('mints the reference ONCE: the same on every registration and after a restart', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    const first = before.register(RECORD)
    const again = before.register({ ...RECORD, ownerUserId: 'bob', media: [] })
    const other = before.register({ ...RECORD, deliveryId: 'd2' })
    expect(first).toMatch(/^dlv_[A-Za-z0-9_-]{22}$/)
    expect(again).toBe(first)
    expect(other).not.toBe(first)
    expect(before.refOf('d1')).toBe(first)
    await settle()
    clock.now = T0 + 3600_000
    const after = await bootIndex(world)
    expect(after.refOf('d1')).toBe(first)
    expect(after.refOf('d2')).toBe(other)
    // A later registration of the restarted delivery does not mint a second one.
    expect(after.register({ ...RECORD, ownerUserId: 'carl' })).toBe(first)
  })

  it('a later registration keeps the review set the first one named, also after a restart', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    const ref = before.register({ ...RECORD, reviewSetId: 'rs-1' })
    // The controls / media registrations of the same delivery name no review set.
    before.register({ ...RECORD, ownerUserId: 'bob', media: [] })
    expect(before.lookup(ref, 'ann')).toMatchObject({ ok: true, record: { reviewSetId: 'rs-1' } })
    await settle()
    clock.now = T0 + 3600_000
    const after = await bootIndex(world)
    expect(after.lookup(ref, 'bob')).toMatchObject({ ok: true, record: { reviewSetId: 'rs-1' } })
  })

  it('answers by reference only: the internal delivery id names nothing', async () => {
    clock.now = T0
    const index = await bootIndex(makeNcRecords())
    index.register(RECORD)
    expect(index.lookup('d1', 'ann')).toEqual({ ok: false, reason: 'unknown' })
  })

  it('keeps every owner of a group delivery and the first registration time', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    const ref = before.register(RECORD)
    clock.now = T0 + 60_000
    before.register({ ...RECORD, ownerUserId: 'bob', media: [] })
    await settle()
    clock.now = T0 + 3600_000
    const after = await bootIndex(world)
    const bob = after.lookup(ref, 'bob')
    expect(bob).toMatchObject({ ok: true, ageMs: 3600_000, record: { media: RECORD.media } })
    expect(after.lookup(ref, 'ann').ok).toBe(true)
  })

  it('the content a delivery names survives a restart (planning#1502)', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    const ref = before.register({ ...RECORD, contentId: 'c-1' })
    // A later registration with no content (a retry) keeps the one it had.
    before.register({ ...RECORD, ownerUserId: 'bob', media: [] })
    await settle()
    const after = await bootIndex(world)
    expect(after.lookup(ref, 'ann')).toMatchObject({ ok: true, record: { contentId: 'c-1' } })
    expect(after.lookup(ref, 'bob')).toMatchObject({ ok: true, record: { contentId: 'c-1' } })
  })

  it('a stranger is judged before expiry: not-owner for a reference past its day, before and after a restart', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    const ref = before.register(RECORD)
    await settle()
    clock.now = T0 + DELIVERY_INDEX_TTL_MS + 1
    // Still held when the stranger asks: the answer does not say it ever existed for them.
    expect(before.lookup(ref, 'eve')).toEqual({
      ok: false,
      reason: 'not-owner',
      cameraDeviceId: 12,
    })
    expect(before.lookup(ref, 'ann')).toMatchObject({ ok: false, reason: 'expired' })
    expect(before.lookup(ref, 'eve')).toMatchObject({ ok: false, reason: 'not-owner' })
    const world2 = makeNcRecords()
    clock.now = T0
    const first = await bootIndex(world2)
    const ref2 = first.register(RECORD)
    await settle()
    clock.now = T0 + DELIVERY_INDEX_TTL_MS + 1
    const after = await bootIndex(world2)
    expect(after.lookup(ref2, 'eve')).toMatchObject({ ok: false, reason: 'not-owner' })
    expect(after.lookup(ref2, 'ann')).toMatchObject({ ok: false, reason: 'expired' })
  })

  it('after 24 h a restart drops the row, answers expired for it, and deletes it from the store', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    const ref = before.register(RECORD)
    await settle()
    clock.now = T0 + DELIVERY_INDEX_TTL_MS + 1
    const after = await bootIndex(world)
    expect(after.lookup(ref, 'ann')).toEqual({ ok: false, reason: 'expired', cameraDeviceId: 12 })
    await settle()
    expect(ncTable(world, 'delivery-index').has('d1')).toBe(false)
  })

  it('holds the bound across a restart: only the newest DELIVERY_INDEX_MAX remain, in index and store', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    const refs: string[] = []
    for (let i = 0; i < DELIVERY_INDEX_MAX + 5; i += 1) {
      clock.now = T0 + i
      refs.push(before.register({ deliveryId: `x${i}`, ownerUserId: 'ann', media: [] }))
    }
    expect(before.size()).toBe(DELIVERY_INDEX_MAX)
    await settle()
    expect(ncTable(world, 'delivery-index').size).toBe(DELIVERY_INDEX_MAX)
    const after = await bootIndex(world)
    expect(after.size()).toBe(DELIVERY_INDEX_MAX)
    expect(after.lookup(refs[0] ?? '', 'ann')).toMatchObject({ ok: false })
    expect(after.lookup(refs[DELIVERY_INDEX_MAX + 4] ?? '', 'ann').ok).toBe(true)
  })

  it('group posts have a share of their own: they drop only posts, now and after a restart', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    const register = (deliveryId: string): string => {
      clock.now += 1
      return before.register({ deliveryId, ownerUserId: 'ann', media: [] })
    }
    const alarm = register('alarm')
    const posts = Array.from({ length: DELIVERY_INDEX_POSTS_MAX + 2 }, (_, i) =>
      register(groupPostDeliveryId(`p${i}`)),
    )
    await settle()
    for (const index of [before, await bootIndex(world)]) {
      expect(index.lookup(alarm, 'ann').ok).toBe(true)
      expect(index.size()).toBe(1 + DELIVERY_INDEX_POSTS_MAX)
      expect(posts.map((ref) => index.lookup(ref, 'ann').ok).lastIndexOf(false)).toBe(1)
    }
    // Nor does the centre at its own bound drop a post.
    for (let i = 0; i < DELIVERY_INDEX_MAX; i += 1) register(`x${i}`)
    expect(before.lookup(alarm, 'ann').ok).toBe(false)
    expect(before.lookup(posts[2] ?? '', 'ann').ok).toBe(true)
    expect(before.size()).toBe(DELIVERY_INDEX_MAX + DELIVERY_INDEX_POSTS_MAX)
  })

  it('trims a store that holds more than the bound (rows written by an older build) to the newest', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const kind = world.records.kind(ncDurableRecordKinds['delivery-index'])
    for (let i = 0; i < DELIVERY_INDEX_MAX + 5; i += 1) {
      const record = {
        deliveryId: `s${i}`,
        ref: `dlv_${String(i).padStart(22, 's')}`,
        ownerUserId: 'ann',
        media: [],
      }
      await kind.put({
        id: record.deliveryId,
        data: {
          expiresAt: T0 + 3600_000,
          row: { record, owners: ['ann'], registeredAt: T0 + i, expiresAt: T0 + 3600_000 },
        },
      })
    }
    const index = await bootIndex(world)
    expect(index.size()).toBe(DELIVERY_INDEX_MAX)
    expect(index.lookup(`dlv_${'4'.padStart(22, 's')}`, 'ann')).toMatchObject({
      ok: false,
      reason: 'expired',
    })
    expect(index.lookup(`dlv_${'5'.padStart(22, 's')}`, 'ann').ok).toBe(true)
    await settle()
    expect(ncTable(world, 'delivery-index').size).toBe(DELIVERY_INDEX_MAX)
  })

  it('a row that no longer parses is skipped, not served', async () => {
    clock.now = T0
    const world = makeNcRecords()
    await world.records
      .kind(ncDurableRecordKinds['delivery-index'])
      .put({ id: 'bad', data: { row: 'x' } })
    const index = await bootIndex(world)
    expect(index.lookup(`dlv_${'bad'.padStart(22, 'b')}`, 'ann')).toEqual({
      ok: false,
      reason: 'unknown',
    })
    expect(index.size()).toBe(0)
  })
})

describe('the index before its store exists', () => {
  it('persists what was registered before attach, so a restart still finds it', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const log = makeSilentLogger()
    const early = new NcDeliveryIndex(() => clock.now)
    const ref = early.register(RECORD)
    early.attach(new NcDeliveryIndexStore({ records: world.records, logger: log }), log)
    await settle()
    expect(ncTable(world, 'delivery-index').has('d1')).toBe(true)
    clock.now = T0 + 3600_000
    expect((await bootIndex(world)).lookup(ref, 'ann').ok).toBe(true)
  })
})

describe('hydrating once, never caching a failure', () => {
  it('retries after a failed first run, then shares the answer', async () => {
    const task = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('records not ready'))
      .mockResolvedValue(undefined)
    const failed = vi.fn()
    const hydrate = onceUnlessFailed(task, failed)
    await expect(hydrate()).rejects.toThrow('records not ready')
    expect(failed).toHaveBeenCalledTimes(1)
    await expect(hydrate()).resolves.toBeUndefined()
    await hydrate()
    expect(task).toHaveBeenCalledTimes(2)
  })
})
