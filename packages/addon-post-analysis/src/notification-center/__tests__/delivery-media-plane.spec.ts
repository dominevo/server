/**
 * The delivery media of an app push (planning#1285 S3): the owner's device credential opens
 * the delivery's bytes, another person is refused `not-owner`, an expired or unknown delivery
 * says so, and a refusal is logged with the device.
 *
 * Disarm: drop the owner comparison in `NcDeliveryIndex.lookup` and "another person" opens the
 * bytes; drop the TTL check and the expired delivery is served.
 */
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type IScopedLogger,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DELIVERY_INDEX_MAX,
  DELIVERY_INDEX_TTL_MS,
  NcDeliveryIndex,
  deliveryMediaPaths,
} from '../delivery-index.js'
import { createDeliveryMediaHandler } from '../delivery-media-plane.js'

const T0 = 1_800_000_000_000
const clock = { now: T0 }

function logger(): IScopedLogger & { info: ReturnType<typeof vi.fn> } {
  const l = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
  }
  return l as unknown as IScopedLogger & { info: ReturnType<typeof vi.fn> }
}

let server: Server | null = null
afterEach(() => {
  server?.close()
  server = null
})

async function get(
  index: NcDeliveryIndex,
  path: string,
  headers: Record<string, string>,
  log = logger(),
): Promise<{ status: number; body: string; type: string }> {
  const handler = createDeliveryMediaHandler({
    index,
    logger: log,
    store: {
      read: async (id) =>
        id === 'gone' ? null : { bytes: Buffer.from(`bytes-of-${id}`), mime: 'image/jpeg' },
      stat: async (id) =>
        id === 'gone' ? null : { bytes: `bytes-of-${id}`.length, mime: 'image/jpeg' },
    },
  })
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const port = (server?.address() as AddressInfo).port
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () =>
        ok({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString(),
          type: String(res.headers['content-type']),
        }),
      )
    })
    req.on('error', fail)
    req.end()
  })
}

const as = (userId: string, device = 7): Record<string, string> => ({
  [CALLER_USER_ID_HEADER]: userId,
  [CALLER_DEVICE_BINDING_HEADER]: String(device),
})

function seeded(): NcDeliveryIndex {
  const index = new NcDeliveryIndex(() => clock.now)
  index.register({
    deliveryId: 'd1',
    ownerUserId: 'ann',
    cameraDeviceId: 12,
    media: [
      { kind: 'still', artifactId: 'a-still' },
      { kind: 'gif', artifactId: 'gone' },
      { kind: 'audio', artifactId: 'a-1' },
      { kind: 'audio', artifactId: 'a-2' },
    ],
  })
  return index
}

describe('delivery media route', () => {
  it("serves a watch's own credential the owner's media, and a stranger's watch is told unknown (planning#1282)", async () => {
    clock.now = T0
    const index = seeded()
    // The watch is its own device (60), never the phone the push went to: the owner is what counts.
    expect(await get(index, '/d1/still', as('ann', 60))).toMatchObject({
      status: 200,
      body: 'bytes-of-a-still',
    })
    expect(await get(index, '/d1/still', as('bob', 60))).toMatchObject({ status: 404 })
  })

  it('serves the owner their own media, one and several of a kind', async () => {
    clock.now = T0
    const index = seeded()
    expect(await get(index, '/d1/still', as('ann'))).toMatchObject({
      status: 200,
      body: 'bytes-of-a-still',
      type: 'image/jpeg',
    })
    expect((await get(index, '/d1/audio/1', as('ann'))).body).toBe('bytes-of-a-2')
    expect((await get(index, '/d1/audio', as('ann'))).status).toBe(404)
  })

  it('refuses another person not-owner, logged with the device', async () => {
    clock.now = T0
    const log = logger()
    const out = await get(seeded(), '/d1/still', as('bob', 9), log)
    expect(out.status).toBe(404)
    expect(JSON.parse(out.body)).toEqual({ reason: 'unknown' })
    expect(log.info).toHaveBeenCalledWith(
      'delivery media refused',
      expect.objectContaining({
        tags: { deviceId: 9 },
        meta: expect.objectContaining({ reason: 'not-owner' }),
      }),
    )
  })

  it('answers no-caller, unknown, expired (by age and by shelf) and no-such-media', async () => {
    clock.now = T0
    const index = seeded()
    expect((await get(index, '/d1/still', {})).status).toBe(401)
    expect(JSON.parse((await get(index, '/nope/still', as('ann'))).body)).toEqual({
      reason: 'unknown',
    })
    expect(JSON.parse((await get(index, '/d1/clip', as('ann'))).body)).toEqual({
      reason: 'no-such-media',
    })
    expect(JSON.parse((await get(index, '/d1/gif', as('ann'))).body)).toEqual({
      reason: 'expired',
    })
    clock.now = T0 + DELIVERY_INDEX_TTL_MS + 1
    expect(JSON.parse((await get(index, '/d1/still', as('ann'))).body)).toEqual({
      reason: 'expired',
    })
  })
})

describe('delivery index', () => {
  it('evicts the oldest past its bound, and names the paths of repeated kinds', () => {
    clock.now = T0
    const index = new NcDeliveryIndex(() => clock.now)
    for (let i = 0; i <= DELIVERY_INDEX_MAX; i += 1) {
      index.register({ deliveryId: `x${i}`, ownerUserId: 'ann', media: [] })
    }
    expect(index.size()).toBe(DELIVERY_INDEX_MAX)
    expect(index.lookup('x0', 'ann')).toEqual({ ok: false, reason: 'expired' })
    expect(deliveryMediaPaths('d', ['still', 'audio', 'audio'])).toEqual([
      'media/d/still',
      'media/d/audio/0',
      'media/d/audio/1',
    ])
  })
})
