/**
 * A doorbell call reaches an Android phone (D1337, planning#1756): the phone registers for calls
 * only. It can be rung and its ring withdrawn; nothing else is ever pushed to it, and it does not
 * count as a phone that gets notifications.
 */
import {
  type CapCaller,
  makeInMemoryRecords,
  PersonalDeviceRegisterPushInputSchema,
  PersonalDeviceUpdatePushInputSchema,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { CallPushSender, relayCallTransports } from '../call/call-push-sender.js'
import type { RingRequest } from '../call/call-wire.js'
import { buildDoorbellCallProvider } from '../call/doorbell-call-provider.js'
import { DoorbellCallService } from '../call/doorbell-call-service.js'
import { DOORBELL_CALL_ENGLISH } from '../call/doorbell-call-texts.js'
import { SelfTestCallService } from '../call/self-test-call.js'
import { PersonalPushService } from '../push/personal-push-service.js'
import { personalDevicePushRecordKinds } from '../push/push-record-kinds.js'
import { PushRegistrationStore } from '../push/push-registration-store.js'
import { RelayClient, type RelayFetch, type RelaySendOutcome } from '../push/relay-client.js'
import { WalkieWakeSender } from '../walkie/walkie-wake.js'
import { WidgetReloadSender } from '../widgets/widget-reload-sender.js'
import { openEnvelope, phoneKey, spyLogger } from './push-test-support.js'

const alice: CapCaller = { userId: 'alice', isAdmin: false }
const PHONE = 31
const CAMERA = 615
const DOORBELL = 700
const T0 = 1_800_000_000_000
const RELAY = 'https://relay.example.com'
const HUB_ID = '5b0c2f0e-9a1c-4f55-8e0a-3d1f6a7b9c10'
const DEV_1 = '11111111-1111-4111-8111-111111111111'
const CREDENTIAL = `rdc_${'c'.repeat(43)}`
const FCM_TOKEN = `fcm-${'f'.repeat(60)}`
const key = phoneKey()

const androidInput = {
  deviceId: PHONE,
  installationId: 'install-1',
  platform: 'android' as const,
  appId: 'app.dominevo.viewer',
  environment: 'production' as const,
  publicKeyJwk: key.jwk,
  keyFingerprint: 'fingerprint-1',
  relay: { relayDeviceId: DEV_1, sendCredential: CREDENTIAL },
  callPush: true,
}

const iphoneInput = {
  deviceId: PHONE,
  installationId: 'install-1',
  appId: 'app.dominevo.viewer',
  environment: 'production' as const,
  apnsToken: 'ab'.repeat(32),
  publicKeyJwk: key.jwk,
  keyFingerprint: 'fingerprint-1',
  relay: { relayDeviceId: DEV_1, sendCredential: CREDENTIAL },
}

const ringOf = (operation: 'ring' | 'cancel'): RingRequest => ({
  operation,
  callId: 'call-1',
  cameraId: CAMERA,
  hubId: HUB_ID,
  expiresAtMs: T0 + 30_000,
})

async function world(answer: () => RelaySendOutcome = () => ({ kind: 'sent' })) {
  const memory = makeInMemoryRecords('provider-personal-devices', { now: () => T0 })
  await memory.records.declare(personalDevicePushRecordKinds)
  const store = PushRegistrationStore.of(memory.records)
  const logger = spyLogger()
  const relay = {
    send: vi.fn(async (): Promise<RelaySendOutcome> => ({ kind: 'sent' })),
    revoke: vi.fn(async () => 'revoked' as const),
  }
  const mint = vi.fn(async () => ({ status: 'ok' as const, token: 'device-token', expiresAt: 9 }))
  const push = new PersonalPushService({
    logger,
    store,
    relay,
    relayBaseUrl: RELAY,
    hubId: async () => HUB_ID,
    device: () => ({ deviceId: PHONE, installationId: 'install-1', appVersion: '1.0.0' }),
    ownerOf: async () => 'alice',
    ownerIsAdmin: async () => false,
    emit: () => {},
    now: () => T0,
    credentials: { mint, revoke: async () => 0 },
  })
  const sent: {
    payload: { e: string; n: string }
    expiration: number
    op: unknown
    word: unknown
  }[] = []
  const transport = vi.fn(
    async (request: {
      readonly credential: string
      readonly payload: { readonly e: string; readonly n: string; readonly f: string }
      readonly expiration: number
    }): Promise<RelaySendOutcome> => {
      const opened = openEnvelope(request.payload.e, key.privateKey)
      sent.push({
        payload: request.payload,
        expiration: request.expiration,
        op: Object(opened.ring).op,
        word: Object(opened.ring).liveProtocolDefault,
      })
      return answer()
    },
  )
  const sender = new CallPushSender({
    logger,
    store,
    transports: relayCallTransports(transport),
    liveProtocolDefault: async () => 'hub',
    pushLost: (id, reason) => push.pushLost(id, reason),
    callTokenLost: (id) => push.callTokenLost(id),
  })
  const logged = (): string =>
    JSON.stringify([
      logger.debug.mock.calls,
      logger.info.mock.calls,
      logger.warn.mock.calls,
      logger.error.mock.calls,
    ])
  const register = () =>
    push.registerPush({
      ...PersonalDeviceRegisterPushInputSchema.parse({ ...androidInput, fcmToken: FCM_TOKEN }),
      caller: alice,
    })
  return { memory, store, logger, relay, push, sender, sent, transport, mint, logged, register }
}

describe('the registration shapes', () => {
  it('an iPhone registration without a platform is an iPhone one, as before', () => {
    expect(PersonalDeviceRegisterPushInputSchema.parse(iphoneInput)).toEqual(iphoneInput)
  })

  it('an Android registration needs no APNs token and never carries the FCM token', () => {
    const parsed = PersonalDeviceRegisterPushInputSchema.parse({
      ...androidInput,
      fcmToken: FCM_TOKEN,
    })
    expect(parsed).toEqual(androidInput)
  })

  it.each([
    ['an APNs token', { apnsToken: 'ab' }],
    ['an iPhone call token', { voipToken: 'cd' }],
    ['a widget push', { widgetPush: true }],
    [
      'a watch',
      { watch: { publicKeyJwk: key.jwk, keyFingerprint: 'fingerprint-w', voipToken: 'ef' } },
    ],
  ])('an Android registration with %s is refused', (_what, extra) => {
    expect(
      PersonalDeviceRegisterPushInputSchema.safeParse({ ...androidInput, ...extra }).success,
    ).toBe(false)
  })

  it('an iPhone registration keeps needing its APNs token and takes no Android flag', () => {
    const { apnsToken: _apnsToken, ...without } = iphoneInput
    expect(PersonalDeviceRegisterPushInputSchema.safeParse(without).success).toBe(false)
    expect(
      PersonalDeviceRegisterPushInputSchema.safeParse({ ...iphoneInput, callPush: true }).success,
    ).toBe(false)
  })
})

describe('registering an Android phone', () => {
  it('answers that it gets calls only, with the device credential, and stores no token', async () => {
    const w = await world()
    expect(await w.register()).toEqual({
      ok: true,
      callsOnly: true,
      mediaBase: null,
      extensionCredential: { token: 'device-token', expiresAt: 9 },
    })
    const row = await w.store.getResolved(PHONE)
    expect(row?.body).toMatchObject({ platform: 'android', callPush: true, state: 'active' })
    expect(row?.body.apnsToken).toBeUndefined()
    expect(row?.body.voipToken).toBeUndefined()
    const everything = w.logged() + JSON.stringify([...w.memory.tables.entries()])
    expect(everything).not.toContain(FCM_TOKEN)
    expect(w.logged()).not.toContain(CREDENTIAL)
  })

  it('an iPhone answer says nothing about calls only', async () => {
    const w = await world()
    const out = await w.push.registerPush({
      ...PersonalDeviceRegisterPushInputSchema.parse(iphoneInput),
      caller: alice,
    })
    expect(out).not.toHaveProperty('callsOnly')
    expect((await w.store.get(PHONE))?.platform).toBe('ios')
  })

  it('takes the call flag on an update, and refuses an iPhone token by name', async () => {
    const w = await world()
    await w.register()
    const update = (extra: Record<string, unknown>) =>
      w.push.updatePush({
        ...PersonalDeviceUpdatePushInputSchema.parse({
          deviceId: PHONE,
          installationId: 'install-1',
          ...extra,
        }),
        caller: alice,
      })
    await update({ platform: 'android', callPush: false })
    expect(await w.sender.refusalOf(PHONE)).toBe('no-call-token')
    await update({ callPush: true })
    expect(await w.sender.refusalOf(PHONE)).toBeNull()
    for (const extra of [{ apnsToken: 'ab' }, { voipToken: 'cd' }, { platform: 'ios' }]) {
      await expect(update(extra)).rejects.toThrow(/platform/)
    }
  })

  it('refuses the Android flag on an iPhone registration', async () => {
    const w = await world()
    await w.push.registerPush({
      ...PersonalDeviceRegisterPushInputSchema.parse(iphoneInput),
      caller: alice,
    })
    await expect(
      w.push.updatePush({
        deviceId: PHONE,
        installationId: 'install-1',
        callPush: true,
        caller: alice,
      }),
    ).rejects.toThrow(/platform/)
  })
})

describe('an Android phone gets calls only', () => {
  it('no alert is tried: the drop is named and tagged with the phone', async () => {
    const w = await world()
    await w.register()
    const notification = { title: 't', body: 'b', format: 'text' as const, priority: 3 as const }
    expect(await w.push.send(PHONE, notification)).toEqual({
      status: 'refused',
      reason: 'calls-only',
    })
    expect(await w.push.sendTest({ deviceId: PHONE, notification })).toEqual({
      status: 'refused',
      reason: 'calls-only',
    })
    expect(await w.push.sendSelfTest({ deviceId: PHONE, caller: alice })).toEqual({
      status: 'refused',
      reason: 'calls-only',
    })
    expect(w.relay.send).not.toHaveBeenCalled()
    expect(w.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('calls only'),
      expect.objectContaining({ tags: { deviceId: PHONE } }),
    )
  })

  it('a test push is refused before it spends the rate limit the test call shares', async () => {
    const w = await world()
    await w.register()
    for (let ask = 0; ask < 20; ask++) {
      expect(await w.push.sendSelfTest({ deviceId: PHONE, caller: alice })).toEqual({
        status: 'refused',
        reason: 'calls-only',
      })
    }
    expect(w.push.admitSelfTest(PHONE, alice)).toEqual({ kind: 'admitted' })
  })

  it('is not a phone that gets notifications, and the pages are told it gets calls only', async () => {
    const w = await world()
    await w.register()
    expect(await w.push.alertRegistrations()).toEqual([])
    const summary = {
      deviceId: PHONE,
      installationId: 'install-1',
      name: 'Phone',
      kind: 'phone' as const,
      model: 'model',
      lastReportAt: null,
    }
    expect(await w.push.withCallsOnly([summary])).toEqual([{ ...summary, callsOnly: true }])
  })

  it('an iPhone stays a phone that gets notifications, with no new field', async () => {
    const w = await world()
    await w.push.registerPush({
      ...PersonalDeviceRegisterPushInputSchema.parse(iphoneInput),
      caller: alice,
    })
    expect(await w.push.alertRegistrations()).toEqual([PHONE])
    expect(await w.push.withCallsOnly([{ deviceId: PHONE }])).toEqual([{ deviceId: PHONE }])
  })

  it('the doorbell list says the phone and its user get calls only', async () => {
    const w = await world()
    await w.register()
    const provider = buildDoorbellCallProvider({
      logger: w.logger,
      phonesNotBack: async () => false,
      store: {
        read: () => ({ kind: 'none' }),
        write: async () => {},
        exclusive: (_id, task) => task(),
        readLoaded: async () => [],
      },
      cameraOf: async () => CAMERA,
      phones: () => [{ deviceId: PHONE, userId: 'alice', name: 'Phone' }],
      ownerOf: async () => null,
      boundCaps: async () => ['doorbell'],
      usersWhoSeeDevice: async () => [],
      users: async () => [{ userId: 'alice', label: 'Alice' }],
      canRing: (id) => w.sender.canRing(id),
      callsOnly: (id) => w.push.callsOnly(id),
    })
    const options = await provider.getOptions({ deviceId: DOORBELL })
    expect(options.candidates.map((c) => [c.recipient, c.canBeCalled, c.callsOnly])).toEqual([
      ['user:alice', true, true],
      [`device:${PHONE}`, true, true],
    ])
  })

  it('a widget reload is refused by name, before the relay', async () => {
    const w = await world()
    await w.register()
    const send = vi.fn(async (): Promise<RelaySendOutcome> => ({ kind: 'sent' }))
    const widgets = new WidgetReloadSender({
      logger: w.logger,
      store: w.store,
      transports: { ios: { send }, android: { send } },
      pushLost: async () => {},
      widgetTokenLost: async () => {},
    })
    expect(await widgets.send(PHONE)).toEqual({ status: 'dropped', reason: 'calls-only' })
    expect(send).not.toHaveBeenCalled()
  })

  it('a walkie wake, to the phone or its watch, is refused by name before the relay', async () => {
    const w = await world()
    await w.register()
    const sendWake = vi.fn(async (): Promise<RelaySendOutcome> => ({ kind: 'sent' }))
    for (const form of ['phone', 'watch'] as const) {
      const waker = new WalkieWakeSender({
        logger: w.logger,
        store: w.store,
        sendWake,
        now: () => T0,
        pushLost: async () => {},
        walkieTokenLost: async () => {},
        routeOf: () => ({ form, registrationDeviceId: PHONE }),
      })
      expect(await waker.canWake(PHONE)).toBe(false)
      await waker.wake(PHONE, { sessionId: 's1' } as Parameters<WalkieWakeSender['wake']>[1])
    }
    expect(sendWake).not.toHaveBeenCalled()
    expect(w.logger.info).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        tags: { deviceId: PHONE },
        meta: expect.objectContaining({ reason: 'calls-only' }),
      }),
    )
  })
})

describe('ringing an Android phone', () => {
  it('rings it, with an end after which the ring is not delivered', async () => {
    const w = await world()
    await w.register()
    expect(await w.sender.canRing(PHONE)).toBe(true)
    expect(await w.sender.send(PHONE, ringOf('ring'))).toEqual({ status: 'sent' })
    expect(w.sent.map((s) => [s.op, s.payload.n, s.expiration])).toEqual([
      ['ring', 'call-1', (T0 + 30_000) / 1000 + 5],
    ])
  })

  it('a cancel right after a ring that is still being prepared leaves after it', async () => {
    const w = await world()
    await w.register()
    const read = w.store.getResolved.bind(w.store)
    let slow = true
    vi.spyOn(w.store, 'getResolved').mockImplementation(async (deviceId) => {
      if (slow) {
        slow = false
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      return read(deviceId)
    })
    await Promise.all([
      w.sender.send(PHONE, ringOf('ring')),
      w.sender.send(PHONE, ringOf('cancel')),
    ])
    expect(w.sent.map((s) => s.op)).toEqual(['ring', 'cancel'])
  })

  it.each([
    ['calls-only', { kind: 'calls-only' }],
    ['fcm-unavailable', { kind: 'fcm-unavailable' }],
    ['fcm-failed', { kind: 'fcm-failed' }],
  ] as const)('a %s answer is a named drop, sent once, nothing forgotten', async (reason, out) => {
    const w = await world(() => out)
    await w.register()
    expect(await w.sender.send(PHONE, ringOf('ring'))).toEqual({ status: 'dropped', reason })
    expect(w.transport).toHaveBeenCalledTimes(1)
    expect(await w.sender.canRing(PHONE)).toBe(true)
    expect((await w.store.get(PHONE))?.state).toBe('active')
  })

  it('a 410 for the call token forgets only the call token', async () => {
    const w = await world(() => ({ kind: 'gone', tokenKind: 'voip' }))
    await w.register()
    await w.sender.send(PHONE, ringOf('ring'))
    expect(await w.sender.refusalOf(PHONE)).toBe('no-call-token')
    const row = await w.store.getResolved(PHONE)
    expect(row?.body.state).toBe('active')
    expect(row?.sendCredential).toBe(CREDENTIAL)
  })

  it('the self test call works', async () => {
    const w = await world()
    await w.register()
    const startTestCall = vi.fn(async () => ({ status: 'sent' as const, callId: 'c1' }))
    const selfTest = new SelfTestCallService({
      logger: w.logger,
      checkOwner: (id, caller, installationId) =>
        w.push.checkSelfTestOwner(id, caller, installationId),
      admit: (id, caller) => w.push.admitSelfTest(id, caller),
      ringRefusal: (id) => w.sender.refusalOf(id),
      doorbellCameras: () => [CAMERA],
      allCameras: async () => [CAMERA],
      canView: async () => true,
      calls: { startTestCall },
    })
    expect(await selfTest.send({ deviceId: PHONE, caller: alice })).toMatchObject({
      status: 'sent',
    })
  })

  it('the ringing Android phone is given the pass of its call', async () => {
    const w = await world()
    await w.register()
    const service = new DoorbellCallService({
      mayRing: () => true,
      logger: w.logger,
      setting: () => ({
        kind: 'set',
        setting: { cameraId: CAMERA, entries: [{ recipient: 'user:alice', mode: 'call' }] },
      }),
      phones: () => [{ deviceId: PHONE, userId: 'alice', name: 'Phone' }],
      hubId: async () => HUB_ID,
      cameraName: async () => 'Front door',
      liveUrl: async () => null,
      texts: async () => DOORBELL_CALL_ENGLISH,
      sendCall: (id, ring) => w.sender.send(id, ring),
      callRefusal: (id) => w.sender.refusalOf(id),
      notify: async () => ({ status: 'refused', reason: 'calls-only' }),
      schedule: () => () => {},
      now: () => T0,
      newCallId: () => 'call-1',
      newGrantRef: () => 'grant-1',
      endGrants: async () => {},
    })
    await service.onPressed(DOORBELL)
    expect(w.sent.map((s) => s.op)).toEqual(['ring'])
    expect(w.sent.map((s) => s.word)).toEqual(['hub'])
    expect(service.standingOf(PHONE, 'call-1')).toMatchObject({ kind: 'ringing', cameraId: CAMERA })
    expect(service.grantFor(PHONE, 'call-1')).toBe('grant-1')
  })
})

describe('what the relay answers a ring for an FCM phone', () => {
  const clientAnswering = (status: number, body: unknown) => {
    const doFetch: RelayFetch = async () => ({ status, text: async () => JSON.stringify(body) })
    return new RelayClient(doFetch).sendCall({
      baseUrl: RELAY,
      credential: CREDENTIAL,
      payload: { e: 'e', n: 'n', f: 'f' },
      expiration: 1,
    })
  }

  it.each([
    [422, { status: 'calls-only' }, { kind: 'calls-only' }],
    [503, { status: 'fcm-unavailable' }, { kind: 'fcm-unavailable' }],
    [502, { message: { status: 'fcm-failed' } }, { kind: 'fcm-failed' }],
    [410, { status: 'gone', tokenKind: 'voip' }, { kind: 'gone', tokenKind: 'voip' }],
  ])('%s %j', async (status, body, outcome) => {
    expect(await clientAnswering(status, body)).toEqual(outcome)
  })

  it('a bare 503 from something in front of the relay stays a plain failure', async () => {
    expect(await clientAnswering(503, {})).toEqual({
      kind: 'failed',
      status: 503,
      reason: 'HTTP 503',
    })
  })
})
