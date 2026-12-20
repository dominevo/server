/**
 * The delivery id in a path the phone's notification extension fetches (planning#1401): the
 * extension refuses any segment outside `A-Za-z0-9-_.~:@`, so an id spelled from an event label
 * (`aud:592:lcrying+scream:...`) or a `/` in a dedup ref never produced an image. The id travels
 * as one path-safe segment and the hub reads it back to the id the index holds.
 *
 * Disarm: make `deliveryPathSegment` the identity -> the `+` and `/` stay in the path and the
 * charset, round-trip and "one segment" expectations fail.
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
  NcDeliveryIndex,
  deliveryIdOfSegment,
  deliveryMediaPaths,
  deliveryPathSegment,
} from '../delivery-index.js'
import { createDeliveryMediaHandler } from '../delivery-media-plane.js'
import { controlsPathOf, livePathOf } from '../live-exchange-plane.js'

const NSE_SEGMENT = /^[A-Za-z0-9\-_.~:@]+$/
const IDS = [
  'rule-1:aud:592:lcrying+scream:1797731710417:grp-1',
  'r:12@7:1700:t',
  'r:a/b c%d?e#f:t',
  'r:~tilde~2B:t',
]

describe('a delivery id in a phone path', () => {
  it.each(IDS)('is one segment of the extension charset: %s', (id) => {
    const segment = deliveryPathSegment(id)
    expect(segment).toMatch(NSE_SEGMENT)
    expect(segment.length).toBeLessThanOrEqual(256)
    expect(deliveryIdOfSegment(segment)).toBe(id)
    for (const path of [
      deliveryMediaPaths(id, ['still'])[0] ?? '',
      livePathOf(5, id),
      controlsPathOf(5, id),
    ]) {
      const parts = path.split('/')
      expect(parts.length).toBeLessThanOrEqual(6)
      for (const part of parts) expect(part).toMatch(NSE_SEGMENT)
    }
  })

  it('leaves a plain id readable', () => {
    expect(deliveryPathSegment('rule-1:trk-1:tgt-1')).toBe('rule-1:trk-1:tgt-1')
  })
})

let server: Server | null = null
afterEach(() => {
  server?.close()
  server = null
})

function logger(): IScopedLogger {
  const l = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => l }
  return l as unknown as IScopedLogger
}

async function fetchPath(
  index: NcDeliveryIndex,
  path: string,
  userId: string,
): Promise<{ status: number; body: string }> {
  const handler = createDeliveryMediaHandler({
    index,
    logger: logger(),
    store: {
      read: async (id) => ({ bytes: Buffer.from(`bytes-of-${id}`), mime: 'image/jpeg' }),
      stat: async () => null,
    },
  })
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const port = (server?.address() as AddressInfo).port
  const headers = { [CALLER_USER_ID_HEADER]: userId, [CALLER_DEVICE_BINDING_HEADER]: '7' }
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () =>
        ok({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }),
      )
    })
    req.on('error', fail)
    req.end()
  })
}

describe('the extension fetch of an awkward delivery id', () => {
  /** What the extension sends: the path after `media/`, each segment percent-encoded (`:` and `@` too). */
  const asExtensionSends = (path: string): string =>
    '/' +
    path
      .split('/')
      .slice(1)
      .map((s) => encodeURIComponent(s).replace(/[:@]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
      .join('/')

  it.each(IDS)('opens for its owner and for no one else: %s', async (id) => {
    const index = new NcDeliveryIndex(() => 1_800_000_000_000)
    index.register({
      deliveryId: id,
      ownerUserId: 'ann',
      cameraDeviceId: 12,
      media: [{ kind: 'still', artifactId: 'a-still' }],
    })
    const path = asExtensionSends(deliveryMediaPaths(id, ['still'])[0] ?? '')
    expect(await fetchPath(index, path, 'ann')).toMatchObject({
      status: 200,
      body: 'bytes-of-a-still',
    })
    expect((await fetchPath(index, path, 'bob')).status).toBe(404)
  })
})
