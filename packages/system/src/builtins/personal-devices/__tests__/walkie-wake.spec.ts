import type { WalkieWake } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { PushRegistrationBody } from '../push/push-record-kinds.js'
import type { RelayWakeRequest } from '../push/relay-client.js'
import { WalkieWakeSender, buildWalkieWakePush } from '../walkie/walkie-wake.js'
import { openEnvelope, phoneKey, spyLogger } from './push-test-support.js'

const WAKE: WalkieWake = {
  v: 1,
  kind: 'walkie',
  sessionId: 'sess-1',
  from: { deviceId: 4, name: 'Kitchen phone' },
  target: { kind: 'device' },
  listenUrl: 'https://hub.example.com/addon/p/walkie/sess-1/listen',
  listenToken: 'lt',
  codec: 'g711-ulaw-8k',
  frameMs: 20,
  startedAt: 1_800_000_000_000,
}

function rig(options: { platform?: string; ptt?: boolean; watch?: boolean } = {}) {
  const phone = phoneKey()
  const watch = phoneKey()
  const body: PushRegistrationBody = {
    installationId: 'i',
    platform: options.platform ?? 'ios',
    appId: 'app',
    environment: 'production',
    relayDeviceId: 'r',
    publicKeyJwk: phone.jwk,
    keyFingerprint: 'fp-phone',
    apnsToken: 't',
    ...(options.ptt === false ? {} : { pttToken: 'ptt' }),
    ...(options.watch === true
      ? {
          watchVoipToken: 'wv',
          watchPublicKeyJwk: watch.jwk,
          watchKeyFingerprint: 'fp-watch',
        }
      : {}),
    state: 'active',
    registeredAt: 1,
    updatedAt: 1,
  }
  const sent: Omit<RelayWakeRequest, 'baseUrl'>[] = []
  const logger = spyLogger()
  const sender = new WalkieWakeSender({
    logger,
    store: { getResolved: async () => ({ body, sendCredential: 'rdc_x' }) },
    sendWake: async (request) => {
      sent.push(request)
      return { kind: 'sent' }
    },
    now: () => 1_800_000_000_000,
    pushLost: vi.fn(async () => undefined),
    walkieTokenLost: vi.fn(async () => undefined),
  })
  return { sender, sent, phone, watch, logger }
}

describe('walkie wake payload', () => {
  it('seals the wake for the key it is built for: {e,n,f}, n = the session id, no aps', async () => {
    const key = phoneKey()
    const payload = await buildWalkieWakePush({
      wake: WAKE,
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-1',
    })
    expect(Object.keys(payload).toSorted()).toEqual(['e', 'f', 'n'])
    expect(payload.n).toBe('sess-1')
    expect(payload.f).toBe('fp-1')
    expect(openEnvelope(payload.e, key.privateKey)).toEqual(WAKE)
  })

  it('wakes the iPhone as pushtotalk, sealed for the phone key', async () => {
    const { sender, sent, phone } = rig()
    expect(await sender.wake(4, WAKE)).toEqual({ status: 'woken', endpoints: ['pushtotalk'] })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.target).toBe('pushtotalk')
    expect(sent[0]?.payload.f).toBe('fp-phone')
    expect(openEnvelope(sent[0]?.payload.e ?? '', phone.privateKey)).toEqual(WAKE)
  })

  it('wakes the Watch as watch-voip, sealed for the WATCH key and not the phone key', async () => {
    const { sender, sent, phone, watch } = rig({ ptt: false, watch: true })
    expect(await sender.wake(4, WAKE)).toEqual({ status: 'woken', endpoints: ['watch-voip'] })
    expect(sent[0]?.target).toBe('watch-voip')
    expect(sent[0]?.payload.f).toBe('fp-watch')
    expect(openEnvelope(sent[0]?.payload.e ?? '', watch.privateKey)).toEqual(WAKE)
    expect(() => openEnvelope(sent[0]?.payload.e ?? '', phone.privateKey)).toThrow()
  })

  it('wakes both endpoints of a phone with a paired watch', async () => {
    const { sender, sent } = rig({ watch: true })
    expect(await sender.wake(4, WAKE)).toEqual({
      status: 'woken',
      endpoints: ['pushtotalk', 'watch-voip'],
    })
    expect(sent.map((request) => request.target)).toEqual(['pushtotalk', 'watch-voip'])
  })

  it('skips Android and a phone with no walkie token as no-transport, logged with its device', async () => {
    for (const options of [{ platform: 'android' }, { ptt: false }]) {
      const { sender, sent, logger } = rig(options)
      expect(await sender.wake(4, WAKE)).toEqual({ status: 'skipped', reason: 'no-transport' })
      expect(sent).toHaveLength(0)
      expect(logger.info).toHaveBeenCalledWith(
        'walkie wake skipped: no push path to this device',
        expect.objectContaining({ tags: { deviceId: 4 } }),
      )
    }
  })

  it('forgets only the token the relay declared dead (410 pushtotalk)', async () => {
    const lost = vi.fn(async () => undefined)
    const pushLost = vi.fn(async () => undefined)
    const dead = new WalkieWakeSender({
      logger: spyLogger(),
      store: {
        getResolved: async () => ({
          body: {
            installationId: 'i',
            platform: 'ios',
            appId: 'a',
            environment: 'production',
            relayDeviceId: 'r',
            publicKeyJwk: phoneKey().jwk,
            keyFingerprint: 'f',
            apnsToken: 't',
            pttToken: 'ptt',
            state: 'active',
            registeredAt: 1,
            updatedAt: 1,
          },
          sendCredential: 'rdc_x',
        }),
      },
      sendWake: async () => ({ kind: 'gone', tokenKind: 'pushtotalk' }),
      now: () => 1,
      pushLost,
      walkieTokenLost: lost,
    })
    expect(await dead.wake(4, WAKE)).toEqual({ status: 'skipped', reason: 'no-transport' })
    expect(lost).toHaveBeenCalledWith(4, 'pushtotalk')
    expect(pushLost).not.toHaveBeenCalled()
  })

  function senderAnswering(
    kind: 'no-ptt-token' | 'no-watch-token' | 'invalid-token-kind' | 'rate-limited',
    ports: { lost: ReturnType<typeof vi.fn>; withWatch?: boolean },
  ) {
    const watch = phoneKey()
    return new WalkieWakeSender({
      logger: spyLogger(),
      store: {
        getResolved: async () => ({
          body: {
            installationId: 'i',
            platform: 'ios',
            appId: 'a',
            environment: 'production',
            relayDeviceId: 'r',
            publicKeyJwk: phoneKey().jwk,
            keyFingerprint: 'f',
            apnsToken: 't',
            ...(ports.withWatch === true
              ? { watchVoipToken: 'wv', watchPublicKeyJwk: watch.jwk, watchKeyFingerprint: 'fw' }
              : { pttToken: 'ptt' }),
            state: 'active',
            registeredAt: 1,
            updatedAt: 1,
          },
          sendCredential: 'rdc_x',
        }),
      },
      sendWake: async () =>
        kind === 'rate-limited' ? { kind, retryAfter: 5 } : { kind },
      now: () => 1,
      pushLost: vi.fn(async () => undefined),
      walkieTokenLost: async (deviceId, target) => void ports.lost(deviceId, target),
    })
  }

  it('clears the hub-side token the relay says it does not have (422 no-ptt-token / no-watch-token)', async () => {
    const lost = vi.fn()
    expect(await senderAnswering('no-ptt-token', { lost }).wake(4, WAKE)).toEqual({
      status: 'skipped',
      reason: 'no-transport',
    })
    expect(lost).toHaveBeenCalledWith(4, 'pushtotalk')
    const watchLost = vi.fn()
    await senderAnswering('no-watch-token', { lost: watchLost, withWatch: true }).wake(4, WAKE)
    expect(watchLost).toHaveBeenCalledWith(4, 'watch-voip')
  })

  it('an invalid token kind is dropped without forgetting anything', async () => {
    const lost = vi.fn()
    expect(await senderAnswering('invalid-token-kind', { lost }).wake(4, WAKE)).toEqual({
      status: 'skipped',
      reason: 'no-transport',
    })
    expect(lost).not.toHaveBeenCalled()
  })

  it('the relay walkie budget is the skip reason rate-limited, not no-transport', async () => {
    const lost = vi.fn()
    expect(await senderAnswering('rate-limited', { lost }).wake(4, WAKE)).toEqual({
      status: 'skipped',
      reason: 'rate-limited',
    })
    expect(lost).not.toHaveBeenCalled()
  })
})
