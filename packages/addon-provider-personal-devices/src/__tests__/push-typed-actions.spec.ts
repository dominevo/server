/**
 * planning#1263: typed push actions. A snooze button is `{t:'SNOOZE', v}` plus ONE capability
 * `k` and the hub `h`, instead of a signed URL per button. Disarm: build the URL form for a
 * typed action, or drop `h`/`k`, and the size and shape rows fail; accept a token for another
 * notification or person and the token rows fail.
 */
import type { AddonHttpReply, IAddonHttpRoute, NcPushActionResult } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { TYPED_ACTIONS_MIN_APP_VERSION, appAnswersTypedActions } from '../push/app-media-support.js'
import { pushActionRoutes } from '../push/push-action-route.js'
import {
  newPushActionKey,
  signPushActionToken,
  verifyPushActionToken,
} from '../push/push-action-token.js'
import {
  type CanonicalNotification,
  RELAY_PAYLOAD_BUDGET_BYTES,
  buildRelayPush,
  shrinkingPlaintexts,
} from '../push/push-payload.js'
import { openEnvelope, phoneKey, spyLogger } from './push-test-support.js'

const phone = phoneKey()
const HUB = 'https://hub.example.com:4443'
const NOW_SEC = 1_800_000_000
const KEY = newPushActionKey()

function claims(over: Partial<{ n: string; userId: string; deviceId: number; at: number }> = {}) {
  return {
    n: over.n ?? 'rule:track:target',
    userId: over.userId ?? 'user-1',
    deviceId: over.deviceId ?? 9,
    expiresAtSec: over.at ?? NOW_SEC + 3600,
  }
}

describe('the capability k', () => {
  it('round-trips the person, the phone and the expiry', () => {
    const k = signPushActionToken(KEY, claims())
    const checked = verifyPushActionToken(KEY, 'rule:track:target', k, NOW_SEC)
    expect(checked).toEqual({ ok: true, claims: claims() })
  })
  it('is refused for another notification, another key, a tampered person or expiry', () => {
    const k = signPushActionToken(KEY, claims())
    expect(verifyPushActionToken(KEY, 'other', k, NOW_SEC)).toMatchObject({ reason: 'bad-signature' })
    expect(verifyPushActionToken(newPushActionKey(), 'rule:track:target', k, NOW_SEC)).toMatchObject({
      reason: 'bad-signature',
    })
    const parts = k.split('.')
    const swapUser = [...parts]
    swapUser[3] = Buffer.from('user-2').toString('base64url')
    expect(
      verifyPushActionToken(KEY, 'rule:track:target', swapUser.join('.'), NOW_SEC),
    ).toMatchObject({ reason: 'bad-signature' })
    const later = [...parts]
    later[1] = (NOW_SEC + 999_999).toString(36)
    expect(
      verifyPushActionToken(KEY, 'rule:track:target', later.join('.'), NOW_SEC),
    ).toMatchObject({ reason: 'bad-signature' })
  })
  it('refuses a second spelling of the same claims (leading zeros, upper case, signs, spaces)', () => {
    const k = signPushActionToken(KEY, claims())
    const parts = k.split('.')
    const respell = (index: number, text: string): string => {
      const copy = [...parts]
      copy[index] = text
      return copy.join('.')
    }
    expect(verifyPushActionToken(KEY, 'rule:track:target', k, NOW_SEC).ok).toBe(true)
    for (const bad of [respell(2, '09'), respell(2, '+9'), respell(2, '9.0'), respell(2, ' 9')]) {
      expect(verifyPushActionToken(KEY, 'rule:track:target', bad, NOW_SEC)).toMatchObject({
        reason: 'malformed',
      })
    }
    for (const bad of [
      respell(1, `0${parts[1]}`),
      respell(1, (parts[1] ?? '').toUpperCase()),
      respell(1, `-${parts[1]}`),
      respell(1, ''),
    ]) {
      expect(verifyPushActionToken(KEY, 'rule:track:target', bad, NOW_SEC)).toMatchObject({
        reason: 'malformed',
      })
    }
  })
  it('expires, and garbage is malformed, never a throw', () => {
    const k = signPushActionToken(KEY, claims({ at: NOW_SEC - 1 }))
    expect(verifyPushActionToken(KEY, 'rule:track:target', k, NOW_SEC)).toMatchObject({
      reason: 'expired',
    })
    expect(verifyPushActionToken(KEY, 'n', 'nonsense', NOW_SEC)).toMatchObject({
      reason: 'malformed',
    })
    expect(verifyPushActionToken(KEY, 'n', 'v1.zz.x.!!.@@', NOW_SEC)).toMatchObject({
      ok: false,
    })
  })
})

function snoozeNotification(): CanonicalNotification {
  const long = 'u'.repeat(380)
  return {
    title: 'Garden',
    body: 'Person',
    format: 'text',
    priority: 3,
    deliveryId: 'rule:track:target',
    actions: [10, 30, 60].map((v) => ({
      id: `snooze-${v}`,
      label: `Snooze ${v}`,
      url: `https://hub.example.com/addon/post-analysis/a/${long}${v}`,
      mode: 'background' as const,
      typed: { t: 'SNOOZE' as const, v },
    })),
  }
}

async function build(typed: boolean, notification = snoozeNotification()) {
  const k = signPushActionToken(KEY, claims())
  return buildRelayPush({
    notification,
    publicKeyJwk: phone.jwk,
    keyFingerprint: 'fp',
    threadId: 'device-9',
    nowMs: NOW_SEC * 1000,
    notificationId: notification.deliveryId,
    ...(typed ? { typed: { hub: HUB, k } } : {}),
  })
}

describe('the sealed payload', () => {
  it('carries compact typed entries with h and k, no URL, no title', async () => {
    const built = await build(true)
    const plain = openEnvelope(built.payload.e, phone.privateKey)
    expect(plain.act).toEqual([
      { t: 'SNOOZE', v: 10 },
      { t: 'SNOOZE', v: 30 },
      { t: 'SNOOZE', v: 60 },
      { t: 'DELETE' },
    ])
    expect(plain.h).toBe(HUB)
    expect(typeof plain.k).toBe('string')
    expect(built.payload.n).toBe('rule:track:target')
    expect(built.trimmed).toBe(false)
  })
  it('is far smaller than the same snoozes as signed URLs', async () => {
    const typed = await build(true)
    const urls = await build(false)
    const size = (b: Awaited<ReturnType<typeof build>>) =>
      Buffer.byteLength(JSON.stringify(b.payload), 'utf8')
    expect(size(typed)).toBeLessThan(RELAY_PAYLOAD_BUDGET_BYTES)
    expect(size(typed)).toBeLessThan(size(urls) - 800)
    const plain = openEnvelope(urls.payload.e, phone.privateKey)
    expect(plain.h).toBeUndefined()
    expect(plain.k).toBeUndefined()
  })
  it('a trimmed step that sheds the typed entries sheds h and k with them', async () => {
    const big = snoozeNotification()
    const huge = {
      ...big,
      attachments: [1, 2, 3, 4, 5, 6].map((i) => ({
        mediaType: 'image' as const,
        url: `https://hub.example.com/a/${'p'.repeat(700)}${i}.jpg`,
      })),
    }
    const built = await build(true, huge)
    const plain = openEnvelope(built.payload.e, phone.privateKey)
    if (plain.act === undefined) {
      expect(plain.h).toBeUndefined()
      expect(plain.k).toBeUndefined()
    } else {
      expect(plain.h).toBe(HUB)
    }
    expect(Buffer.byteLength(JSON.stringify(built.payload), 'utf8')).toBeLessThanOrEqual(
      RELAY_PAYLOAD_BUDGET_BYTES,
    )
  })
})

describe('Delete rides with every typed push', () => {
  const MORE = 'https://hub.example.com/m/ref'
  const withMedia = (): CanonicalNotification => ({
    ...snoozeNotification(),
    attachments: [1, 2].map((i) => ({
      mediaType: 'image' as const,
      url: `https://hub.example.com/a/${i}.jpg`,
    })),
  })
  const typedAccess = { hub: HUB, k: signPushActionToken(KEY, claims()) }
  it('is the last entry, and the LAST action the shrink steps give up (after every media)', () => {
    const steps = shrinkingPlaintexts(withMedia(), undefined, undefined, MORE, typedAccess)
    expect(steps[0]?.act?.at(-1)).toEqual({ t: 'DELETE' })
    expect(steps[0]?.more).toBeUndefined()
    // The first cut is media, with every rule button and Delete still there, and links the full content.
    expect(steps[1]?.att?.length).toBeLessThan(steps[0]?.att?.length ?? 0)
    expect(steps[1]?.act).toEqual(steps[0]?.act)
    expect(steps[1]?.more).toBe(MORE)
    // No step that still carries media has lost Delete.
    for (const step of steps) {
      if ((step.att ?? []).length > 0) expect(step.act?.at(-1)).toEqual({ t: 'DELETE' })
    }
    // Delete outlives the rule buttons: a typed-only step exists, then none.
    const typedOnly = steps.find((s) => JSON.stringify(s.act) === JSON.stringify([{ t: 'DELETE' }]))
    expect(typedOnly).toBeDefined()
    expect(steps.findIndex((s) => s === typedOnly)).toBeLessThan(
      steps.findIndex((s) => s.act === undefined),
    )
  })
  it('a push over the budget keeps Delete and drops media, and names the step', async () => {
    const huge = {
      ...snoozeNotification(),
      attachments: [1, 2, 3, 4, 5, 6].map((i) => ({
        mediaType: 'image' as const,
        url: `https://hub.example.com/a/${'p'.repeat(700)}${i}.jpg`,
      })),
    }
    const built = await build(true, huge)
    const plain = openEnvelope(built.payload.e, phone.privateKey)
    expect(JSON.stringify(plain.act)).toContain('{"t":"DELETE"}')
    expect(built.step.name).not.toBe('full')
    expect(built.step.dropped.length).toBeGreaterThan(0)
  })
  it('is not offered to a phone that gets URL buttons, nor without a rule button', () => {
    const urlSteps = shrinkingPlaintexts(withMedia())
    expect(JSON.stringify(urlSteps)).not.toContain('DELETE')
    const bare = { ...withMedia(), actions: [] }
    expect(JSON.stringify(shrinkingPlaintexts(bare, undefined, undefined, undefined, typedAccess))).not.toContain(
      'DELETE',
    )
  })
})

describe('which phones get typed actions', () => {
  it('an old or unreported app does not (its extension drops what it cannot parse)', () => {
    expect(appAnswersTypedActions('')).toBe(false)
    expect(appAnswersTypedActions('0.1.104')).toBe(false)
    expect(appAnswersTypedActions(TYPED_ACTIONS_MIN_APP_VERSION)).toBe(true)
    expect(appAnswersTypedActions('0.2.0')).toBe(true)
  })
})

interface Sent {
  status: number
  body: unknown
  headers: Record<string, string>
}

async function post(
  route: IAddonHttpRoute,
  body: unknown,
): Promise<Sent> {
  const sent: Sent = { status: 0, body: undefined, headers: {} }
  const reply: AddonHttpReply = {
    status: (c) => {
      sent.status = c
      return reply
    },
    code: (c) => {
      sent.status = c
      return reply
    },
    send: (d) => {
      sent.body = d
    },
    redirect: () => undefined,
    header: (n, v) => {
      sent.headers[n] = v
      return reply
    },
    type: () => reply,
  }
  await route.handler({ params: {}, query: {}, headers: {}, body }, reply)
  return sent
}

function routeWith(over: {
  key?: string | null
  owner?: string | null
  result?: NcPushActionResult
}) {
  const apply = vi.fn(async (): Promise<NcPushActionResult> => over.result ?? { ok: true })
  const logger = spyLogger()
  const [route] = pushActionRoutes({
    logger,
    now: () => NOW_SEC * 1000,
    key: async () => (over.key === undefined ? KEY : over.key),
    ownerOf: async () => (over.owner === undefined ? 'user-1' : over.owner),
    apply,
  })
  if (route === undefined) throw new Error('no route')
  return { route, apply, logger }
}

const N = 'rule:track:target'
const goodK = () => signPushActionToken(KEY, claims())

describe('POST /action', () => {
  it('is public, rate limited, and never cached', async () => {
    const { route } = routeWith({})
    expect(route).toMatchObject({ method: 'POST', access: 'public', rateLimit: 'auth' })
    const sent = await post(route, { n: N, k: goodK(), t: 'DELETE' })
    expect(sent.headers['cache-control']).toBe('no-store')
  })
  it('applies a verified action as the person k names', async () => {
    const { route, apply } = routeWith({})
    const sent = await post(route, { n: N, k: goodK(), t: 'SNOOZE', v: 30 })
    expect(sent).toMatchObject({ status: 200, body: { ok: true } })
    expect(apply).toHaveBeenCalledWith({ n: N, userId: 'user-1', type: 'SNOOZE', value: 30 })
  })
  it('400 for a malformed body, 401 for a bad or missing key, never calls the centre', async () => {
    const { route, apply } = routeWith({})
    expect((await post(route, { n: N })).status).toBe(400)
    expect((await post(route, 'x')).status).toBe(400)
    expect((await post(route, { n: N, k: 'v1.a.b.c.d', t: 'DELETE' })).status).toBe(401)
    expect((await post(route, { n: 'other', k: goodK(), t: 'DELETE' })).status).toBe(401)
    expect((await post(routeWith({ key: null }).route, { n: N, k: goodK(), t: 'DELETE' })).status).toBe(
      401,
    )
    expect(apply).not.toHaveBeenCalled()
  })
  it('an expired token is 200 expired', async () => {
    const { route, apply } = routeWith({})
    const k = signPushActionToken(KEY, claims({ at: NOW_SEC - 5 }))
    expect(await post(route, { n: N, k, t: 'DELETE' })).toMatchObject({
      status: 200,
      body: { ok: false, reason: 'expired' },
    })
    expect(apply).not.toHaveBeenCalled()
  })
  it('a type the hub does not know, or a client-only one, is not-allowed (never 404)', async () => {
    const { route, apply } = routeWith({})
    for (const t of ['WEBHOOK', 'nonsense', 'OPEN_NOTIFICATION']) {
      expect(await post(route, { n: N, k: goodK(), t })).toMatchObject({
        status: 200,
        body: { ok: false, reason: 'not-allowed' },
      })
    }
    expect(apply).not.toHaveBeenCalled()
  })
  it('a phone that changed hands or was removed cannot act', async () => {
    for (const owner of ['user-2', null]) {
      const { route, apply } = routeWith({ owner })
      expect(await post(route, { n: N, k: goodK(), t: 'DELETE' })).toMatchObject({
        body: { ok: false, reason: 'not-allowed' },
      })
      expect(apply).not.toHaveBeenCalled()
    }
  })
  it('relays the centre refusals as 200 with their reason, logged against the phone', async () => {
    for (const reason of ['unknown-notification', 'bad-value', 'not-allowed'] as const) {
      const { route, logger } = routeWith({ result: { ok: false, reason } })
      expect(await post(route, { n: N, k: goodK(), t: 'SNOOZE', v: 5 })).toMatchObject({
        status: 200,
        body: { ok: false, reason },
      })
      const refused = logger.info.mock.calls.find((c) => String(c[0]).includes('refused'))
      expect(refused?.[1]).toMatchObject({ tags: { deviceId: 9 } })
      expect(JSON.stringify(logger.info.mock.calls)).not.toContain(goodK())
    }
  })
  it('500 when the centre throws', async () => {
    const [route] = pushActionRoutes({
      logger: spyLogger(),
      now: () => NOW_SEC * 1000,
      key: async () => KEY,
      ownerOf: async () => 'user-1',
      apply: async () => {
        throw new Error('down')
      },
    })
    expect((await post(route as IAddonHttpRoute, { n: N, k: goodK(), t: 'DELETE' })).status).toBe(500)
  })
})
