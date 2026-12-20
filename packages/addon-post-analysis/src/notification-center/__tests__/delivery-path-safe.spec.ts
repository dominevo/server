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
import { NcActionTokenRegistry, type NcRunActionGrant } from '../action-token.js'
import {
  controlsPathOf,
  createControlsExchangeHandler,
  createLiveExchangeHandler,
  livePathOf,
  type NcLiveExchangePorts,
} from '../live-exchange-plane.js'
import { createRuleActionHandler } from '../rule-action-plane.js'

const NSE_SEGMENT = /^[A-Za-z0-9\-_.~:@]+$/
const WORST_ID = `${'r'.repeat(36)}:${'a|b+c/'.repeat(25)}@1443:1797731710417:${'g'.repeat(36)}`
const IDS = [
  'rule-1:aud:592:lcrying+scream:1797731710417:grp-1',
  'r:12@7:1700:t',
  'r:a/b c%d?e#f:t',
  'r:~tilde~2B:t',
  WORST_ID,
]

describe('a delivery id in a phone path', () => {
  it.each(IDS)('is one segment of the extension charset: %s', (id) => {
    const segment = deliveryPathSegment(id)
    expect(segment).toMatch(NSE_SEGMENT)
    expect(segment.length).toBeLessThanOrEqual(200)
    const index = new NcDeliveryIndex(() => 1_800_000_000_000)
    index.register({ deliveryId: id, ownerUserId: 'ann', media: [] })
    expect(index.idOfSegment(segment)).toBe(id)
    if (!segment.startsWith('~h')) expect(deliveryIdOfSegment(segment)).toBe(id)
    for (const path of [
      deliveryMediaPaths(id, ['still'])[0] ?? '',
      livePathOf(5, id),
      controlsPathOf(5, id),
    ]) {
      const parts = path.split('/')
      expect(path.length).toBeLessThanOrEqual(256)
      expect(parts.length).toBeLessThanOrEqual(6)
      for (const part of parts) expect(part).toMatch(NSE_SEGMENT)
    }
  })

  it('keeps an indexed media path within 256 characters for the worst id', () => {
    const paths = deliveryMediaPaths(WORST_ID, ['audio', 'audio', 'still'])
    for (const path of paths) {
      expect(path.length).toBeLessThanOrEqual(256)
      expect(path).not.toContain('?')
    }
    expect(paths[1]).toMatch(/\/audio\/1$/)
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

async function post(
  handler: Parameters<typeof createServer>[1] & ((req: never, res: never) => unknown),
  path: string,
  userId: string,
): Promise<number> {
  server = createServer((req, res) => void handler(req as never, res as never))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const port = (server?.address() as AddressInfo).port
  const headers = { [CALLER_USER_ID_HEADER]: userId, [CALLER_DEVICE_BINDING_HEADER]: '7' }
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers }, (res) => {
      res.resume()
      res.on('end', () => ok(res.statusCode ?? 0))
    })
    req.on('error', fail)
    req.end()
  })
}

describe('the live and controls exchange of an awkward delivery id', () => {
  const ports: NcLiveExchangePorts = {
    camera: async () => 'ok',
    publicBase: async () => 'https://hub.example.com',
    mint: async () => ({ status: 'ok', shareToken: 't', expiresAt: 1_800_000_600_000, talk: false }),
  }
  const sends = (path: string): string =>
    '/' +
    path
      .split('/')
      .slice(1)
      .map((s) => encodeURIComponent(s).replace(/[:@]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
      .join('/')

  it.each(IDS)('opens for the owner through both routes, not for a stranger: %s', async (id) => {
    const index = new NcDeliveryIndex(() => 1_800_000_000_000)
    index.register({ deliveryId: id, ownerUserId: 'ann', cameraDeviceId: 12, media: [] })
    const live = createLiveExchangeHandler({ index, ports, logger: logger() })
    const controls = createControlsExchangeHandler({ index, ports, logger: logger() })
    for (const [handler, path] of [
      [live, livePathOf(12, id)],
      [controls, controlsPathOf(12, id)],
    ] as const) {
      const url = sends(path)
      expect(await post(handler, url, 'ann')).toBe(200)
      expect(await post(handler, url, 'bob')).toBe(404)
    }
  })
})

describe('a rule button reads the RAW delivery id', () => {
  // The phone builds `action/<notificationId>/<code>` from the push's raw `n` and percent-encodes
  // it, so the handler must NOT unescape `~`: an id holding `~2B` or `~` is its own spelling.
  it.each(IDS)('runs the granted action once for the owner: %s', async (id) => {
    const index = new NcDeliveryIndex(() => 1_800_000_000_000)
    index.register({
      deliveryId: id,
      ownerUserId: 'ann',
      cameraDeviceId: 12,
      media: [],
      actionCodes: ['code-1'],
    })
    const registry = new NcActionTokenRegistry(() => 1_800_000_000_000)
    const grant: NcRunActionGrant = {
      kind: 'run-action',
      id: 'code-1',
      ruleId: 'r1',
      ruleName: 'R',
      runActionId: 'internal:x',
      deviceId: 12,
      actionId: 'x',
      expiresAt: 1_800_000_600_000,
    }
    registry.put(grant)
    const run = vi.fn(async () => undefined)
    const handler = createRuleActionHandler({ index, registry, run, logger: logger() })
    const url = `/${encodeURIComponent(id)}/code-1`
    expect(await post(handler, url, 'ann')).toBe(200)
    expect(run).toHaveBeenCalledTimes(1)
  })
})
