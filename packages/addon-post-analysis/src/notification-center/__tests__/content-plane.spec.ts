/**
 * planning#1502: `GET content/<dlv>` serves the content frozen with a notification, to the person
 * the delivery was addressed to, through the delivery index and the store the review sets live in.
 *
 * Disarm: skip the owner check of the index -> the stranger case reads the content; require a
 * camera -> the first case (a delivery about no device) answers 404; skip `mayAccess` -> the 403
 * case reads the content.
 */
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  NotificationContentSchema,
  judgeNotificationContent,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { createContentHandler } from '../content-plane.js'
import { buildContentSet } from '../content-set.js'
import { DELIVERY_INDEX_TTL_MS, NcDeliveryIndex } from '../delivery-index.js'
import { type ContentSetBlobs, NcReviewSetStore, type ReviewSetBlobs } from '../review-set-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const T0 = 1_800_000_000_000
let server: Server | null = null
afterEach(async () => {
  await new Promise<void>((ok) => (server === null ? ok() : server.close(() => ok())))
  server = null
})

interface Reply {
  readonly status: number
  readonly type: string
  readonly cache: string
  readonly text: string
}

async function call(
  handler: DataPlaneHandler,
  path: string,
  userId: string | null,
  method: 'GET' | 'POST' = 'GET',
): Promise<Reply> {
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const address = server.address()
  const port =
    address !== null && typeof address === 'object' ? (address satisfies AddressInfo).port : 0
  const headers: Record<string, string> =
    userId === null ? {} : { [CALLER_USER_ID_HEADER]: userId, [CALLER_DEVICE_BINDING_HEADER]: '7' }
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () =>
        ok({
          status: res.statusCode ?? 0,
          type: String(res.headers['content-type'] ?? ''),
          cache: String(res.headers['cache-control'] ?? ''),
          text: Buffer.concat(chunks).toString('utf8'),
        }),
      )
    })
    req.on('error', fail)
    req.end()
  })
}

const noFrames: ReviewSetBlobs = {
  write: async () => undefined,
  read: async () => Buffer.alloc(0),
  delete: async () => undefined,
}

async function setup(
  over: {
    cameraDeviceId?: number
    mayAccess?: (deviceId: number, userId: string) => Promise<boolean>
    withContent?: boolean
    unloaded?: boolean
  } = {},
) {
  let clock = T0
  const world = makeNcRecords()
  const blobs = new Map<string, Buffer>()
  const contentBlobs: ContentSetBlobs = {
    write: async (id, bytes) => void blobs.set(id, bytes),
    read: async (id) => {
      const b = blobs.get(id)
      if (b === undefined) throw new Error('missing')
      return b
    },
    delete: async (id) => void blobs.delete(id),
  }
  const store = new NcReviewSetStore({
    records: world.records,
    logger: makeSilentLogger(),
    blobs: noFrames,
    contentBlobs,
    now: () => clock,
  })
  const verdict = judgeNotificationContent({
    tree: { kind: 'text', bind: 'event.title' },
    data: { records: { event: { title: { t: 'text', v: 'Water the plants' } } }, collections: {} },
  })
  if (!verdict.ok) throw new Error(verdict.reason)
  const bytes = Buffer.from(verdict.json)
  const deviceId = over.cameraDeviceId ?? 0
  const row = await store.ensureContent(
    buildContentSet({ deliveryId: 'd1', deviceId, bytes: bytes.length, now: T0 }),
    bytes,
  )
  const index = new NcDeliveryIndex(() => clock)
  const ref = index.register({
    deliveryId: 'd1',
    ownerUserId: 'ann',
    cameraDeviceId: deviceId,
    media: [],
    ...(over.withContent === false ? {} : { contentId: row.id }),
  })
  const logs: LogLine[] = []
  const asked: number[] = []
  const handler = createContentHandler({
    index,
    content: () =>
      over.unloaded === true
        ? null
        : { get: (id) => store.getContent(id), read: (r) => store.readContent(r) },
    mayAccess:
      over.mayAccess ??
      (async (id) => {
        asked.push(id)
        return true
      }),
    logger: makeRecordingLogger(logs),
  })
  return {
    handler,
    index,
    ref,
    blobs,
    logs,
    asked,
    json: verdict.json,
    path: `/${ref}`,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

const reasonOf = (reply: Reply): unknown => JSON.parse(reply.text).reason

describe('GET content/<dlv> (planning#1502)', () => {
  it('serves the frozen answer of a delivery about no device, byte for byte, and asks for no camera', async () => {
    const s = await setup()
    const reply = await call(s.handler, s.path, 'ann')
    expect(reply.status).toBe(200)
    expect(reply.type).toContain('application/json')
    expect(reply.cache).toBe('private, no-store')
    expect(reply.text).toBe(s.json)
    const parsed = NotificationContentSchema.parse(JSON.parse(reply.text))
    expect(parsed.v).toBe(1)
    expect(parsed.minRenderer).toBe(1)
    expect(s.asked).toEqual([])
    expect(s.logs.some((l) => l.message === 'content opened')).toBe(true)
  })

  it('a stranger, an unknown reference, an extra segment and a delivery with no content are 404 unknown, each logged', async () => {
    const s = await setup()
    const stranger = await call(s.handler, s.path, 'bob')
    expect([stranger.status, reasonOf(stranger)]).toEqual([404, 'unknown'])
    expect(stranger.text).not.toContain('Water')
    const unknown = await call(s.handler, '/dlv_nope', 'ann')
    expect([unknown.status, reasonOf(unknown)]).toEqual([404, 'unknown'])
    const extra = await call(s.handler, `${s.path}/frame`, 'ann')
    expect([extra.status, reasonOf(extra)]).toEqual([404, 'unknown'])
    const none = await setup({ withContent: false })
    const bare = await call(none.handler, none.path, 'ann')
    expect([bare.status, reasonOf(bare)]).toEqual([404, 'unknown'])
    const reasons = [...s.logs, ...none.logs]
      .filter((l) => l.message === 'content refused')
      .map((l) => l.extras)
    expect(reasons).toEqual([
      expect.objectContaining({ meta: expect.objectContaining({ reason: 'not-owner' }) }),
      expect.objectContaining({ meta: expect.objectContaining({ reason: 'unknown' }) }),
      expect.objectContaining({ meta: expect.objectContaining({ reason: 'unknown' }) }),
      expect.objectContaining({ meta: expect.objectContaining({ reason: 'no-content' }) }),
    ])
  })

  it('no caller is 401 and another method is 405', async () => {
    const s = await setup()
    expect((await call(s.handler, s.path, null)).status).toBe(401)
    expect((await call(s.handler, s.path, 'ann', 'POST')).status).toBe(405)
  })

  it('a delivery about a camera is read only by a person who may still see it: 403 no-access, 503 when the read failed', async () => {
    const ok = await setup({ cameraDeviceId: 12 })
    expect((await call(ok.handler, ok.path, 'ann')).status).toBe(200)
    expect(ok.asked).toEqual([12])
    const lost = await setup({ cameraDeviceId: 12, mayAccess: async () => false })
    const refused = await call(lost.handler, lost.path, 'ann')
    expect([refused.status, reasonOf(refused)]).toEqual([403, 'no-access'])
    expect(lost.logs.find((l) => l.message === 'content refused')?.extras).toMatchObject({
      tags: { deviceId: 12 },
    })
    const down = await setup({
      cameraDeviceId: 12,
      mayAccess: async () => {
        throw new Error('auth down')
      },
    })
    const unavailable = await call(down.handler, down.path, 'ann')
    expect([unavailable.status, reasonOf(unavailable)]).toEqual([503, 'unavailable'])
  })

  it('a content past its day is 404 expired, with the delivery or before it; unreadable bytes and an unloaded node are 503', async () => {
    const s = await setup()
    s.advance(DELIVERY_INDEX_TTL_MS + 1)
    const late = await call(s.handler, s.path, 'ann')
    expect([late.status, reasonOf(late)]).toEqual([404, 'expired'])
    // The row says the content lives: bytes that cannot be read are a failure, the phone may retry.
    const lost = await setup()
    lost.blobs.clear()
    const gone = await call(lost.handler, lost.path, 'ann')
    expect([gone.status, reasonOf(gone)]).toEqual([503, 'unavailable'])
    // The delivery was registered again an hour later (a retry): the content keeps its own day.
    const kept = await setup()
    kept.advance(3_600_000)
    kept.index.register({ deliveryId: 'd1', ownerUserId: 'ann', cameraDeviceId: 0, media: [] })
    kept.advance(DELIVERY_INDEX_TTL_MS - 3_600_000)
    const stale = await call(kept.handler, kept.path, 'ann')
    expect([stale.status, reasonOf(stale)]).toEqual([404, 'expired'])
    const unloaded = await setup({ unloaded: true })
    const off = await call(unloaded.handler, unloaded.path, 'ann')
    expect([off.status, reasonOf(off)]).toEqual([503, 'unavailable'])
  })

  it('a stranger is told unknown for an expired reference too, held or already dropped', async () => {
    const s = await setup()
    s.advance(DELIVERY_INDEX_TTL_MS + 1)
    // Still held, past its day: the stranger asks first.
    const first = await call(s.handler, s.path, 'bob')
    expect([first.status, reasonOf(first)]).toEqual([404, 'unknown'])
    // The owner's lookup drops it; the stranger still learns nothing.
    const owner = await call(s.handler, s.path, 'ann')
    expect([owner.status, reasonOf(owner)]).toEqual([404, 'expired'])
    const after = await call(s.handler, s.path, 'bob')
    expect([after.status, reasonOf(after)]).toEqual([404, 'unknown'])
  })
})
