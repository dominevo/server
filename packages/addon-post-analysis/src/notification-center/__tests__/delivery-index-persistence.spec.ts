/**
 * A notification opened later still opens (planning#1384): a delivery between 30 minutes and 24 h
 * old is served its attachment AND its live view, one past 24 h is refused by name, and the
 * delivery index survives a restart (a new index over the same records), bounded by the same
 * TTL and maximum.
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
import {
  DELIVERY_INDEX_MAX,
  DELIVERY_INDEX_TTL_MS,
  NcDeliveryIndex,
  type DeliveryRecord,
} from '../delivery-index.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import { NcDeliveryIndexStore, onceUnlessFailed } from '../delivery-index-store.js'
import { createDeliveryMediaHandler } from '../delivery-media-plane.js'
import { createLiveExchangeHandler, type NcLiveExchangePorts } from '../live-exchange-plane.js'
import { ncTable, makeNcRecords } from './support/nc-test-deps.js'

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

const RECORD: DeliveryRecord = {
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
    shareToken: 'tok',
    expiresAt: clock.now + 600_000,
    talk: false,
  }),
}

function media(index: NcDeliveryIndex, log = logger()): DataPlaneHandler {
  return createDeliveryMediaHandler({
    index,
    logger: log,
    store: {
      read: async (id) => ({ bytes: Buffer.from(`bytes-of-${id}`), mime: 'image/jpeg' }),
      stat: async (id) => ({ bytes: id.length, mime: 'image/jpeg' }),
    },
  })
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
  it('serves attachment and live view 2 h after delivery', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const index = await bootIndex(world)
    index.register(RECORD)
    clock.now = T0 + 2 * 3600_000
    expect(await call(media(index), 'GET', '/d1/still', 'ann')).toMatchObject({
      status: 200,
      body: 'bytes-of-a-still',
    })
    const out = await call(live(index), 'POST', '/12/d1', 'ann')
    expect(out.status).toBe(200)
    expect(JSON.parse(out.body)).toHaveProperty('shareToken', 'tok')
  })

  it('refuses one older than 24 h by name, for attachment and live, logged with the camera', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const index = await bootIndex(world)
    index.register(RECORD)
    clock.now = T0 + DELIVERY_INDEX_TTL_MS + 1
    const mediaLog = logger()
    const liveLog = logger()
    expect(
      JSON.parse((await call(media(index, mediaLog), 'GET', '/d1/still', 'ann')).body),
    ).toEqual({
      reason: 'expired',
    })
    expect(await call(live(index, liveLog), 'POST', '/12/d1', 'ann')).toMatchObject({ status: 404 })
    expect(mediaLog.info).toHaveBeenCalledWith(
      'delivery media refused',
      expect.objectContaining({
        tags: { deviceId: 7 },
        meta: expect.objectContaining({ reason: 'expired', cameraDeviceId: 12 }),
      }),
    )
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
  it('a new index over the same store serves a 2 h old delivery, live and attachment', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    before.register({
      ...RECORD,
      actionCodes: ['code-1'],
      liveTransport: 'hls',
      liveProfile: 'low',
    })
    await settle()
    expect(ncTable(world, 'delivery-index').has('d1')).toBe(true)

    clock.now = T0 + 2 * 3600_000
    const after = await bootIndex(world)
    expect(await call(media(after), 'GET', '/d1/still', 'ann')).toMatchObject({ status: 200 })
    expect((await call(live(after), 'POST', '/12/d1', 'ann')).status).toBe(200)
    expect(after.lookup('d1', 'ann')).toMatchObject({
      ok: true,
      record: { actionCodes: ['code-1'], liveTransport: 'hls', liveProfile: 'low' },
    })
    expect(after.lookup('d1', 'bob')).toMatchObject({ ok: false, reason: 'not-owner' })
  })

  it('keeps every owner of a group delivery and the first registration time', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    before.register(RECORD)
    clock.now = T0 + 60_000
    before.register({ ...RECORD, ownerUserId: 'bob', media: [] })
    await settle()
    clock.now = T0 + 3600_000
    const after = await bootIndex(world)
    const bob = after.lookup('d1', 'bob')
    expect(bob).toMatchObject({ ok: true, ageMs: 3600_000, record: { media: RECORD.media } })
    expect(after.lookup('d1', 'ann').ok).toBe(true)
  })

  it('after 24 h a restart drops the row, answers expired for it, and deletes it from the store', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    before.register(RECORD)
    await settle()
    clock.now = T0 + DELIVERY_INDEX_TTL_MS + 1
    const after = await bootIndex(world)
    expect(after.lookup('d1', 'ann')).toEqual({ ok: false, reason: 'expired', cameraDeviceId: 12 })
    await settle()
    expect(ncTable(world, 'delivery-index').has('d1')).toBe(false)
  })

  it('holds the bound across a restart: only the newest DELIVERY_INDEX_MAX remain, in index and store', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const before = await bootIndex(world)
    for (let i = 0; i < DELIVERY_INDEX_MAX + 5; i += 1) {
      clock.now = T0 + i
      before.register({ deliveryId: `x${i}`, ownerUserId: 'ann', media: [] })
    }
    expect(before.size()).toBe(DELIVERY_INDEX_MAX)
    await settle()
    expect(ncTable(world, 'delivery-index').size).toBe(DELIVERY_INDEX_MAX)
    const after = await bootIndex(world)
    expect(after.size()).toBe(DELIVERY_INDEX_MAX)
    expect(after.lookup('x0', 'ann')).toMatchObject({ ok: false })
    expect(after.lookup(`x${DELIVERY_INDEX_MAX + 4}`, 'ann').ok).toBe(true)
  })

  it('trims a store that holds more than the bound (rows written by an older build) to the newest', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const kind = world.records.kind(ncDurableRecordKinds['delivery-index'])
    for (let i = 0; i < DELIVERY_INDEX_MAX + 5; i += 1) {
      const record: DeliveryRecord = { deliveryId: `s${i}`, ownerUserId: 'ann', media: [] }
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
    expect(index.lookup('s4', 'ann')).toMatchObject({ ok: false, reason: 'expired' })
    expect(index.lookup('s5', 'ann').ok).toBe(true)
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
    expect(index.lookup('bad', 'ann')).toEqual({ ok: false, reason: 'unknown' })
  })
})

describe('the index before its store exists', () => {
  it('persists what was registered before attach, so a restart still finds it', async () => {
    clock.now = T0
    const world = makeNcRecords()
    const log = makeSilentLogger()
    const early = new NcDeliveryIndex(() => clock.now)
    early.register(RECORD)
    early.attach(new NcDeliveryIndexStore({ records: world.records, logger: log }), log)
    await settle()
    expect(ncTable(world, 'delivery-index').has('d1')).toBe(true)
    clock.now = T0 + 3600_000
    expect((await bootIndex(world)).lookup('d1', 'ann').ok).toBe(true)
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
