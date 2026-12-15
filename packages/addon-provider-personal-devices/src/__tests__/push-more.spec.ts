/**
 * planning#1261: a push that has to be trimmed parks its full content for the phone to fetch once.
 * Disarm: drop the `more` key from the trimmed steps, the parking, or the one-shot take, and the
 * matching row fails.
 */
import type { AddonHttpReply, IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { moreRoutes } from '../push/more-route.js'
import { MORE_MAX_ENTRIES, MORE_MAX_TTL_MS, MoreStore, newMoreRef } from '../push/more-store.js'
import {
  type CanonicalNotification,
  MORE_URL_PREFIX,
  RELAY_PAYLOAD_BUDGET_BYTES,
  buildRelayPush,
} from '../push/push-payload.js'
import { openEnvelope, phoneKey, spyLogger } from './push-test-support.js'

const key = phoneKey()
const BASE = 'https://hub.example.com:4443'
const T0 = 1_800_000_000_000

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
      url: `https://hub.example.com/act/${n}/${pad}`,
      mode: 'background' as const,
    })),
    ...extra,
  }
}

function build(store: MoreStore, notification: CanonicalNotification, baseUrl: string | null) {
  return buildRelayPush({
    notification,
    publicKeyJwk: key.jwk,
    keyFingerprint: 'fp',
    threadId: 'device-9',
    nowMs: T0,
    more: { store, deviceId: 9, baseUrl },
  })
}

describe('the full-content fallback of a trimmed push', () => {
  it('a push that fits has no more key and parks nothing', async () => {
    const store = new MoreStore(() => T0)
    const built = await build(store, { body: 'hi', format: 'text', priority: 3 }, BASE)
    expect(built.trimmed).toBe(false)
    expect(openEnvelope(built.payload.e, key.privateKey).more).toBeUndefined()
    expect(store.size()).toBe(0)
    expect(built.fallback).toEqual({ parked: false, reason: 'not-trimmed' })
  })

  it('a trimmed push names the fetch url, fits the budget, and parks the full plaintext', async () => {
    const store = new MoreStore(() => T0)
    const built = await build(store, camera(), BASE)
    expect(built.trimmed).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(built.payload), 'utf8')).toBeLessThanOrEqual(
      RELAY_PAYLOAD_BUDGET_BYTES,
    )
    const trimmed = openEnvelope(built.payload.e, key.privateKey)
    const more = String(trimmed.more)
    expect(more.startsWith(`${BASE}${MORE_URL_PREFIX}`)).toBe(true)
    const ref = more.slice(`${BASE}${MORE_URL_PREFIX}`.length)
    expect(Buffer.from(ref, 'base64url').length).toBeGreaterThanOrEqual(16)
    const taken = store.take(ref)
    if (taken.kind !== 'hit') throw new Error('the full content must be parked')
    expect(taken.deviceId).toBe(9)
    const full = openEnvelope(taken.sealed, key.privateKey)
    expect(full.more).toBeUndefined()
    expect(full.att).toHaveLength(2)
    expect(full.act).toHaveLength(3)
  })

  it('without a publicEndpoint base it is a plain trim: no more, nothing parked', async () => {
    const store = new MoreStore(() => T0)
    const built = await build(store, camera(), null)
    expect(built.trimmed).toBe(true)
    expect(openEnvelope(built.payload.e, key.privateKey).more).toBeUndefined()
    expect(store.size()).toBe(0)
    expect(built.fallback).toEqual({ parked: false, reason: 'no-base' })
  })

  it('a link too big for any step falls back to the plain trim, never a drop', async () => {
    const store = new MoreStore(() => T0)
    const huge = `${BASE}/${'h'.repeat(3600)}`
    const built = await build(store, camera(), huge)
    expect(built.trimmed).toBe(true)
    expect(openEnvelope(built.payload.e, key.privateKey).more).toBeUndefined()
    expect(store.size()).toBe(0)
    expect(built.fallback).toEqual({ parked: false, reason: 'too-big-with-link' })
  })

  it('an entry lives for the push expiry, capped at 15 minutes', async () => {
    let now = T0
    const store = new MoreStore(() => now)
    const built = await build(store, camera(), BASE)
    const more = String(openEnvelope(built.payload.e, key.privateKey).more)
    now = T0 + MORE_MAX_TTL_MS + 1
    const ref = more.slice(more.lastIndexOf('/') + 1)
    expect(store.take(ref)).toMatchObject({ kind: 'miss', reason: 'expired' })
  })

  it('the store is bounded: the oldest entry is evicted', () => {
    const store = new MoreStore(() => T0)
    const first = newMoreRef()
    store.park(first, { deviceId: 1, sealed: 's', expiresAtMs: T0 + 1000 })
    for (let i = 0; i < MORE_MAX_ENTRIES; i += 1) {
      store.park(newMoreRef(), {
        deviceId: 1,
        sealed: 's',
        expiresAtMs: T0 + 1000,
      })
    }
    expect(store.size()).toBe(MORE_MAX_ENTRIES)
    expect(store.take(first)).toMatchObject({
      kind: 'miss',
      reason: 'unknown',
    })
  })
})

interface Seen {
  status?: number
  type?: string
  headers: Record<string, string>
  body?: unknown
}

async function get(store: MoreStore, logger: IScopedLogger, ref: string): Promise<Seen> {
  const route = moreRoutes(store, logger)[0]
  const seen: Seen = { headers: {} }
  const reply: AddonHttpReply = {
    status: (code) => {
      seen.status = code
      return reply
    },
    code: (code) => {
      seen.status = code
      return reply
    },
    type: (mime) => {
      seen.type = mime
      return reply
    },
    header: (name, value) => {
      seen.headers[name] = value
      return reply
    },
    send: (data) => {
      seen.body = data
    },
    redirect: () => undefined,
  }
  await route?.handler({ params: { ref }, query: {}, body: undefined, headers: {} }, reply)
  return seen
}

describe('GET /more/:ref', () => {
  it('is public, serves the sealed blob once with no-store, then 404', async () => {
    const store = new MoreStore(() => T0)
    const logger = spyLogger()
    expect(moreRoutes(store, logger)[0]).toMatchObject({
      method: 'GET',
      path: '/more/:ref',
      access: 'public',
    })
    const ref = newMoreRef()
    store.park(ref, {
      deviceId: 9,
      sealed: 'SEALED',
      expiresAtMs: T0 + 60_000,
    })
    const first = await get(store, logger, ref)
    expect(first.status).toBe(200)
    expect(first.type).toBe('application/json')
    expect(first.headers['cache-control']).toBe('no-store')
    expect(first.body).toEqual({ e: 'SEALED' })
    const second = await get(store, logger, ref)
    expect(second.status).toBe(404)
    expect(second.headers['cache-control']).toBe('no-store')
    expect(logger.info).toHaveBeenCalledWith(
      'personal device push: full content fetched',
      expect.objectContaining({ tags: { deviceId: 9 } }),
    )
    expect(logger.info).toHaveBeenCalledWith(
      'personal device push: full content fetch missed',
      expect.objectContaining({ meta: { reason: 'already-served' } }),
    )
  })

  it('an expired ref and another ref are 404', async () => {
    let now = T0
    const store = new MoreStore(() => now)
    const logger = spyLogger()
    const ref = newMoreRef()
    store.park(ref, { deviceId: 9, sealed: 'SEALED', expiresAtMs: T0 + 1000 })
    expect((await get(store, logger, newMoreRef())).status).toBe(404)
    now = T0 + 2000
    expect((await get(store, logger, ref)).status).toBe(404)
  })
})
