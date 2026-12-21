/**
 * planning#1285 S3: a push that has to be trimmed parks its full sealed content by delivery id,
 * and the phone fetches it with its device credential. Disarm: drop the owner check, the
 * parking, or the oldest-first eviction and the matching row fails.
 */
import { CALLER_DEVICE_BINDING_HEADER, CALLER_USER_ID_HEADER } from '@dominevo/types'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createPushDeliveryHandler } from '../push/delivery-route.js'
import {
  DELIVERY_STORE_MAX,
  DELIVERY_STORE_TTL_MS,
  PushDeliveryStore,
} from '../push/delivery-store.js'
import {
  type CanonicalNotification,
  RELAY_PAYLOAD_BUDGET_BYTES,
  buildRelayPush,
} from '../push/push-payload.js'
import { openEnvelope, phoneKey, spyLogger } from './push-test-support.js'

const key = phoneKey()
const T0 = 1_800_000_000_000
const DELIVERY = 'dlv_Aa0Bb1Cc2Dd3Ee4Ff5Gg6H'
const OTHER = 'dlv_Zz9Yy8Xx7Ww6Vv5Uu4Tt3S'

function camera(extra: Partial<CanonicalNotification> = {}): CanonicalNotification {
  const pad = 'p'.repeat(700)
  return {
    title: 'Garden',
    body: 'Person',
    format: 'text',
    priority: 3,
    attachments: [
      { mediaType: 'image', url: `https://hub.example.com/a/${pad}.jpg` },
      { mediaType: 'video', url: `https://hub.example.com/a/${pad}.mp4` },
    ],
    actions: [1, 2, 3].map((n) => ({
      id: `a${n}`,
      label: `Act ${n}`,
      url: `https://hub.example.com/nc-action/${n}${pad}?exp=1&sig=2`,
      mode: 'background' as const,
    })),
    ...extra,
  }
}

function build(store: PushDeliveryStore, notification: CanonicalNotification, withStore = true) {
  return buildRelayPush({
    notification,
    publicKeyJwk: key.jwk,
    keyFingerprint: 'fp',
    threadId: 'device-9',
    notificationId: DELIVERY,
    nowMs: T0,
    ...(withStore ? { more: { store, deviceId: 9, ownerUserId: 'alice' } } : {}),
  })
}

describe('the full-content fallback of a trimmed push', () => {
  it('a push that fits has no more key and parks nothing', async () => {
    const store = new PushDeliveryStore(() => T0)
    const built = await build(store, { body: 'hi', format: 'text', priority: 3 })
    expect(built.trimmed).toBe(false)
    expect(openEnvelope(built.payload.e, key.privateKey).more).toBeUndefined()
    expect(store.size()).toBe(0)
    expect(built.fallback).toEqual({ parked: false, reason: 'not-trimmed' })
  })

  it('a trimmed push names the delivery path, fits the budget, and parks the full plaintext', async () => {
    const store = new PushDeliveryStore(() => T0)
    const built = await build(store, camera())
    expect(built.trimmed).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(built.payload), 'utf8')).toBeLessThanOrEqual(
      RELAY_PAYLOAD_BUDGET_BYTES,
    )
    expect(openEnvelope(built.payload.e, key.privateKey).more).toBe(`push/delivery/${DELIVERY}`)
    const taken = store.take({ deliveryRef: DELIVERY, deviceId: 9, userId: 'alice' })
    if (taken.kind !== 'hit') throw new Error('the full content must be parked')
    const full = openEnvelope(taken.sealed, key.privateKey)
    expect(full.more).toBeUndefined()
    expect(full.att).toHaveLength(2)
    expect(full.act).toHaveLength(3)
  })

  it('without a store it is a plain trim: no more, nothing parked', async () => {
    const store = new PushDeliveryStore(() => T0)
    const built = await build(store, camera(), false)
    expect(built.trimmed).toBe(true)
    expect(openEnvelope(built.payload.e, key.privateKey).more).toBeUndefined()
    expect(store.size()).toBe(0)
    expect(built.fallback).toEqual({ parked: false, reason: 'no-store' })
  })

  it('a rule button travels as its code, never as a link', async () => {
    const store = new PushDeliveryStore(() => T0)
    const built = await build(store, {
      body: 'hi',
      format: 'text',
      priority: 3,
      actions: [
        {
          id: 'unlock',
          label: 'Unlock',
          icon: 'unlock',
          url: 'https://hub.example.com/nc-action-confirm/grant1?exp=1&sig=2',
          unlock: { url: 'https://hub.example.com/nc-action/grant2?exp=1&sig=2' },
        },
        { id: 'x', label: 'Go', url: 'https://hub.example.com/nc-action/grant3?exp=1&sig=2' },
      ],
    })
    const plain = openEnvelope(built.payload.e, key.privateKey)
    expect(plain.act).toEqual([
      { t: 'RULE', c: 'grant2', title: 'Unlock', icon: 'unlock', authenticationRequired: true },
      { t: 'RULE', c: 'grant3', title: 'Go' },
    ])
    const text = JSON.stringify(plain)
    expect(text).not.toContain('sig=')
    expect(text).not.toContain('exp=')
    expect(text).not.toContain('https://')
    expect(plain.h).toBeUndefined()
  })

  it('a phone with still, GIF, live and two rule buttons fits with no media cut', async () => {
    const store = new PushDeliveryStore(() => T0)
    const built = await build(store, {
      title: 'Garden',
      body: 'Person at the gate',
      format: 'text',
      priority: 3,
      attachments: [
        { mediaType: 'image', url: `media/${DELIVERY}/still` },
        { mediaType: 'gif', url: `media/${DELIVERY}/gif` },
        { mediaType: 'live-grant', url: `live/${DELIVERY}` },
      ],
      actions: [1, 2].map((n) => ({
        id: `a${n}`,
        label: `Act ${n}`,
        url: `https://hub.example.com/nc-action/g${n}-${'z'.repeat(22)}?exp=1&sig=${'s'.repeat(43)}`,
      })),
    })
    expect(built.trimmed).toBe(false)
    expect(built.cutMedia).toEqual([])
  })
})

describe('the delivery store', () => {
  it('lives 24 hours, then says expired, and does not consume on read', () => {
    let now = T0
    const store = new PushDeliveryStore(() => now)
    store.park({ deliveryRef: DELIVERY, deviceId: 9, ownerUserId: 'alice', sealed: 'S' })
    expect(store.take({ deliveryRef: DELIVERY, deviceId: 9, userId: 'alice' })).toEqual({
      kind: 'hit',
      sealed: 'S',
    })
    expect(store.take({ deliveryRef: DELIVERY, deviceId: 9, userId: 'alice' }).kind).toBe('hit')
    now = T0 + DELIVERY_STORE_TTL_MS + 1
    expect(store.take({ deliveryRef: DELIVERY, deviceId: 9, userId: 'alice' })).toEqual({
      kind: 'miss',
      reason: 'expired',
    })
  })

  it('another person, another phone and an unknown id are refused by name', () => {
    const store = new PushDeliveryStore(() => T0)
    store.park({ deliveryRef: DELIVERY, deviceId: 9, ownerUserId: 'alice', sealed: 'S' })
    expect(store.take({ deliveryRef: DELIVERY, deviceId: 9, userId: 'bob' })).toEqual({
      kind: 'miss',
      reason: 'not-owner',
    })
    expect(store.take({ deliveryRef: DELIVERY, deviceId: 10, userId: 'alice' })).toMatchObject({
      reason: 'unknown',
    })
    expect(store.take({ deliveryRef: OTHER, deviceId: 9, userId: 'alice' })).toMatchObject({
      reason: 'unknown',
    })
  })

  it('is bounded: the oldest entry is evicted first and reads as expired', () => {
    const store = new PushDeliveryStore(() => T0)
    store.park({ deliveryRef: 'first', deviceId: 1, ownerUserId: 'a', sealed: 's' })
    for (let i = 0; i < DELIVERY_STORE_MAX; i += 1) {
      store.park({ deliveryRef: `d${i}`, deviceId: 1, ownerUserId: 'a', sealed: 's' })
    }
    expect(store.size()).toBe(DELIVERY_STORE_MAX)
    expect(store.take({ deliveryRef: 'first', deviceId: 1, userId: 'a' })).toMatchObject({
      kind: 'miss',
      reason: 'expired',
    })
    expect(store.take({ deliveryRef: 'd0', deviceId: 1, userId: 'a' }).kind).toBe('hit')
  })
})

interface Seen {
  status: number
  body: unknown
}

let server: Server | null = null
afterEach(() => {
  server?.close()
  server = null
})

async function get(
  store: PushDeliveryStore,
  logger: ReturnType<typeof spyLogger>,
  path: string,
  headers: Record<string, string>,
): Promise<Seen> {
  const handler = createPushDeliveryHandler({ store, logger })
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const { port } = server.address() as AddressInfo
  return new Promise((resolve, reject) => {
    const call = request({ host: '127.0.0.1', port, path, headers }, (res) => {
      let text = ''
      res.on('data', (chunk) => {
        text += String(chunk)
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) }))
    })
    call.on('error', reject)
    call.end()
  })
}

describe('GET push/delivery/<dlv>', () => {
  const owner = { [CALLER_USER_ID_HEADER]: 'alice', [CALLER_DEVICE_BINDING_HEADER]: '9' }

  function parked(): PushDeliveryStore {
    const store = new PushDeliveryStore(() => T0)
    store.park({ deliveryRef: DELIVERY, deviceId: 9, ownerUserId: 'alice', sealed: 'SEALED' })
    return store
  }

  it('serves the sealed blob to the owner, and logs it with the device id', async () => {
    const logger = spyLogger()
    expect(await get(parked(), logger, `/delivery/${DELIVERY}`, owner)).toEqual({
      status: 200,
      body: { e: 'SEALED' },
    })
    expect(logger.info).toHaveBeenCalledWith(
      'push delivery fetched',
      expect.objectContaining({ tags: { deviceId: 9 } }),
    )
  })

  it('refuses another person not-owner, logged with the device id', async () => {
    const logger = spyLogger()
    const seen = await get(parked(), logger, `/delivery/${DELIVERY}`, {
      ...owner,
      [CALLER_USER_ID_HEADER]: 'bob',
    })
    expect(seen).toEqual({ status: 404, body: { reason: 'unknown' } })
    expect(logger.info).toHaveBeenCalledWith(
      'push delivery refused',
      expect.objectContaining({ tags: { deviceId: 9 } }),
    )
  })

  it('refuses an unknown delivery 404, a missing caller 401, a non-device caller scope', async () => {
    const logger = spyLogger()
    expect((await get(parked(), logger, `/delivery/${OTHER}`, owner)).body).toEqual({
      reason: 'unknown',
    })
    expect(
      await get(parked(), logger, `/delivery/${DELIVERY}`, { [CALLER_DEVICE_BINDING_HEADER]: '9' }),
    ).toEqual({ status: 401, body: { reason: 'no-caller' } })
    expect(
      await get(parked(), logger, `/delivery/${DELIVERY}`, { [CALLER_USER_ID_HEADER]: 'alice' }),
    ).toEqual({ status: 403, body: { reason: 'scope' } })
  })

  it('refuses an old spelled id, no translation: only the opaque reference shape is served', async () => {
    const store = new PushDeliveryStore(() => T0)
    store.park({ deliveryRef: 'rule:track:target', deviceId: 9, ownerUserId: 'alice', sealed: 'S' })
    const logger = spyLogger()
    expect(await get(store, logger, '/delivery/rule%3Atrack%3Atarget', owner)).toEqual({
      status: 404,
      body: { reason: 'unknown' },
    })
    expect(logger.info).toHaveBeenCalledWith(
      'push delivery refused',
      expect.objectContaining({
        tags: { deviceId: 9 },
        meta: expect.objectContaining({ reason: 'not-a-reference' }),
      }),
    )
  })

  it('answers no-caller, not a 500, for a user header that does not decode', async () => {
    expect(
      await get(parked(), spyLogger(), `/delivery/${DELIVERY}`, {
        ...owner,
        [CALLER_USER_ID_HEADER]: '%E0%A4%A',
      }),
    ).toEqual({ status: 401, body: { reason: 'no-caller' } })
  })
})
