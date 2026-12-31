import {
  appTargetId,
  type CapCaller,
  type DeviceTokenMintResult,
  DeviceType,
  makeInMemoryRecords,
  type NcProduceTestMediaInput,
  type NcProduceTestMediaResult,
  PersonalDevicePushRelaySchema,
  PersonalDeviceRegisterPushInputSchema,
  PersonalDeviceSendSelfTestPushInputSchema,
  PersonalDeviceSendTestPushInputSchema,
  PersonalDeviceUpdatePushInputSchema,
} from '@dominevo/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
// The REAL producer of the test media, so the ask sent to it is judged by what it answers.
import { NcDeliveryIndex } from '../../../../../addon-post-analysis/src/notification-center/delivery-index.js'
import {
  type NcTestMediaDeps,
  produceTestMedia,
} from '../../../../../addon-post-analysis/src/notification-center/test-media.js'
import { CallPushSender } from '../call/call-push-sender.js'
import { PushDeliveryStore } from '../push/delivery-store.js'
import {
  CAMERA_ASLEEP_READ_MS,
  MAX_REVOKE_ATTEMPTS,
  NEUTRAL_BODY_REFRESH_MS,
  type PersonalPushPorts,
  PersonalPushService,
  type PushChange,
  testPushResultOf,
} from '../push/personal-push-service.js'
import { newPushActionKey } from '../push/push-action-token.js'
import { NEUTRAL_ALERT_BODY } from '../push/push-payload.js'
import { personalDevicePushRecordKinds } from '../push/push-record-kinds.js'
import { PushRegistrationStore } from '../push/push-registration-store.js'
import type { RelayClient, RelaySendOutcome } from '../push/relay-client.js'
import { SELF_TEST_PUSH_BURST, SELF_TEST_PUSH_REFILL_MS } from '../push/self-test-limiter.js'
import { buildPersonalDeviceRemovalHook } from '../removal-hook.js'
import { openEnvelope, phoneKey, spyLogger } from './push-test-support.js'

const alice: CapCaller = { userId: 'alice', isAdmin: false }
const bob: CapCaller = { userId: 'bob', isAdmin: false }
const DEVICE = 31
const INSTALLATION = 'install-1'
const CREDENTIAL = `rdc_${'c'.repeat(43)}`
const NEW_CREDENTIAL = `rdc_${'d'.repeat(43)}`
const RELAY = 'https://relay.example.com'
const HUB_ID = '5b0c2f0e-9a1c-4f55-8e0a-3d1f6a7b9c10'
const DEV_1 = '11111111-1111-4111-8111-111111111111'
const DEV_2 = '22222222-2222-4222-8222-222222222222'
const T0 = 1_800_000_000_000

const key = phoneKey()

function registerInput(
  overrides: Partial<{
    relayDeviceId: string
    sendCredential: string
    publicKeyJwk: string
  }> = {},
) {
  return {
    caller: alice,
    deviceId: DEVICE,
    installationId: INSTALLATION,
    platform: 'ios' as const,
    appId: 'app.dominevo.viewer',
    environment: 'production' as const,
    apnsToken: 'ab'.repeat(32),
    publicKeyJwk: overrides.publicKeyJwk ?? key.jwk,
    keyFingerprint: 'fingerprint-1',
    relay: {
      relayDeviceId: overrides.relayDeviceId ?? DEV_1,
      sendCredential: overrides.sendCredential ?? CREDENTIAL,
    },
  }
}

async function setup(
  groups?: PersonalPushPorts['groups'],
  extra: Partial<
    Pick<PersonalPushPorts, 'more' | 'actions' | 'credentials' | 'cameraAsleep' | 'neutralBody'>
  > = {},
) {
  const memory = makeInMemoryRecords('provider-personal-devices', { now: () => T0 })
  await memory.records.declare(personalDevicePushRecordKinds)
  const store = PushRegistrationStore.of(memory.records)
  const logger = spyLogger()
  const events: PushChange[] = []
  const calls: string[] = []
  const relay = {
    send: vi.fn<RelayClient['send']>(async () => {
      calls.push('send')
      return { kind: 'sent' } as RelaySendOutcome
    }),
    revoke: vi.fn<RelayClient['revoke']>(async () => {
      calls.push('revoke')
      return 'revoked' as const
    }),
  }
  const owners = new Map<number, string | null>([[DEVICE, 'alice']])
  const admins = new Set<string>(['root'])
  const devices = new Map<number, string>([[DEVICE, INSTALLATION]])
  const appVersions = new Map<number, string>([[DEVICE, '0.1.83']])
  const clock = { now: T0 }
  const testMedia = vi.fn(
    async (input: NcProduceTestMediaInput): Promise<NcProduceTestMediaResult> => ({
      media: input.kinds.map((kind) => ({
        kind,
        status: 'produced' as const,
        url: `https://hub.test/a/${kind}`,
      })),
    }),
  )
  const service = new PersonalPushService({
    testMedia,
    ...extra,
    ...(groups === undefined ? {} : { groups }),
    logger,
    store,
    relay,
    relayBaseUrl: RELAY,
    hubId: async () => HUB_ID,
    device: (id) => {
      const installationId = devices.get(id)
      return installationId === undefined
        ? null
        : { deviceId: id, installationId, appVersion: appVersions.get(id) ?? '' }
    },
    ownerOf: async (id) => owners.get(id) ?? null,
    ownerIsAdmin: async (userId) => admins.has(userId),
    emit: (change) => events.push(change),
    now: () => clock.now,
  })
  return {
    memory,
    store,
    logger,
    events,
    calls,
    relay,
    service,
    owners,
    admins,
    appVersions,
    devices,
    clock,
    testMedia,
  }
}

type World = Awaited<ReturnType<typeof setup>>

/** Everything a log call wrote, as one string. */
function logged(world: World): string {
  return JSON.stringify([
    world.logger.debug.mock.calls,
    world.logger.info.mock.calls,
    world.logger.warn.mock.calls,
    world.logger.error.mock.calls,
  ])
}

describe('registerPush', () => {
  let world: World
  beforeEach(async () => {
    world = await setup()
  })

  it('stores the registration, keeps the credential only in the keychain, and announces it', async () => {
    expect(await world.service.registerPush(registerInput())).toEqual({ ok: true, mediaBase: null })
    const row = await world.store.getResolved(DEVICE)
    expect(row?.sendCredential).toBe(CREDENTIAL)
    expect(row?.body).toMatchObject({
      state: 'active',
      relayDeviceId: DEV_1,
      keyFingerprint: 'fingerprint-1',
      appId: 'app.dominevo.viewer',
    })
    // The persisted row holds a marker, not the credential; neither does a log line.
    const stored = JSON.stringify([
      ...(world.memory.tables.get('push-registrations')?.values() ?? []),
    ])
    expect(stored).not.toContain(CREDENTIAL)
    expect(stored).toContain('secret://')
    expect(logged(world)).not.toContain(CREDENTIAL)
    expect(world.events).toEqual([{ deviceId: DEVICE, change: 'registered' }])
  })

  it.each([
    ['another user', { ...registerInput(), caller: bob }, 'personal-device.not-owner'],
    [
      'another installation',
      { ...registerInput(), installationId: 'other' },
      'personal-device.installation-mismatch',
    ],
    ['an unknown device', { ...registerInput(), deviceId: 99 }, 'personal-device.not-found'],
    [
      'a relay device id that is not a UUID',
      registerInput({ relayDeviceId: 'relay-dev-1' }),
      'personal-device.push-relay-invalid',
    ],
    [
      'a key that cannot seal',
      registerInput({ publicKeyJwk: '{"kty":"oct","k":"x"}' }),
      'personal-device.push-key-invalid',
    ],
  ])('refuses %s and stores nothing', async (_name, input, code) => {
    await expect(world.service.registerPush(input)).rejects.toMatchObject({
      message: expect.stringContaining(''),
    })
    await expect(world.service.registerPush(input)).rejects.toSatisfy((err: unknown) =>
      JSON.stringify(err, Object.getOwnPropertyNames(err)).includes(code),
    )
    expect(await world.store.get(DEVICE)).toBeNull()
    expect(world.events).toEqual([])
  })

  it('revokes the relay device a re-registration replaces, with its own credential', async () => {
    await world.service.registerPush(registerInput())
    await world.service.registerPush(
      registerInput({ relayDeviceId: DEV_2, sendCredential: NEW_CREDENTIAL }),
    )
    expect(world.relay.revoke).toHaveBeenCalledTimes(1)
    expect(world.relay.revoke).toHaveBeenCalledWith({
      baseUrl: RELAY,
      relayDeviceId: DEV_1,
      credential: CREDENTIAL,
    })
    expect((await world.store.getResolved(DEVICE))?.sendCredential).toBe(NEW_CREDENTIAL)
  })

  it('keeps the new registration when the replaced device cannot be revoked, and logs it', async () => {
    await world.service.registerPush(registerInput())
    world.relay.revoke.mockRejectedValueOnce(new Error('ETIMEDOUT'))
    await world.service.registerPush(
      registerInput({ relayDeviceId: DEV_2, sendCredential: NEW_CREDENTIAL }),
    )
    expect((await world.store.get(DEVICE))?.relayDeviceId).toBe(DEV_2)
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('could not be revoked'),
      expect.objectContaining({ tags: { deviceId: DEVICE } }),
    )
  })
})

describe('updatePush', () => {
  let world: World
  beforeEach(async () => {
    world = await setup()
    await world.service.registerPush(registerInput())
    world.events.length = 0
  })

  it('takes a new token, key and credential, remembering the previous fingerprint', async () => {
    const next = phoneKey()
    await world.service.updatePush({
      caller: alice,
      deviceId: DEVICE,
      installationId: INSTALLATION,
      apnsToken: 'cd'.repeat(32),
      publicKeyJwk: next.jwk,
      keyFingerprint: 'fingerprint-2',
      sendCredential: NEW_CREDENTIAL,
    })
    const row = await world.store.getResolved(DEVICE)
    expect(row?.sendCredential).toBe(NEW_CREDENTIAL)
    expect(row?.body).toMatchObject({
      apnsToken: 'cd'.repeat(32),
      keyFingerprint: 'fingerprint-2',
      previousKeyFingerprint: 'fingerprint-1',
      publicKeyJwk: next.jwk,
    })
    expect(world.events).toEqual([{ deviceId: DEVICE, change: 'updated' }])
    // The next push is sealed for the new key.
    await world.service.send(DEVICE, { body: 'hi', format: 'text', priority: 3 })
    const sent = world.relay.send.mock.calls[0]?.[0]
    expect(sent?.credential).toBe(NEW_CREDENTIAL)
    expect(openEnvelope(sent?.payload.e ?? '', next.privateKey)).toEqual({
      bdy: 'hi',
      exp: sent?.expiration,
      sentAt: T0,
      ttl: 900,
    })
    expect(() => openEnvelope(sent?.payload.e ?? '', key.privateKey)).toThrow()
    // f follows the key that seals, never the previous one.
    expect(sent?.payload.f).toBe('fingerprint-2')
  })

  it('keeps a lost registration lost for a token or key update, and reactivates it on a rotated credential only', async () => {
    world.relay.send.mockResolvedValueOnce({ kind: 'gone' })
    await world.service.send(DEVICE, { body: 'hi', format: 'text', priority: 3 })
    expect((await world.store.get(DEVICE))?.state).toBe('lost')
    const base = { caller: alice, deviceId: DEVICE, installationId: INSTALLATION }
    await world.service.updatePush({ ...base, apnsToken: 'cd'.repeat(32) })
    expect((await world.store.get(DEVICE))?.state).toBe('lost')
    await world.service.updatePush({ ...base, sendCredential: NEW_CREDENTIAL })
    const row = await world.store.get(DEVICE)
    expect(row?.state).toBe('active')
    expect(row?.lostReason).toBeUndefined()
  })

  it('refuses a key without its fingerprint, a stranger and a device with no registration', async () => {
    const base = { caller: alice, deviceId: DEVICE, installationId: INSTALLATION }
    await expect(world.service.updatePush({ ...base, publicKeyJwk: key.jwk })).rejects.toBeDefined()
    await expect(
      world.service.updatePush({ ...base, caller: bob, apnsToken: 'x' }),
    ).rejects.toBeDefined()
    world.owners.set(40, 'alice')
    world.devices.set(40, INSTALLATION)
    await expect(
      world.service.updatePush({ ...base, deviceId: 40, apnsToken: 'x' }),
    ).rejects.toBeDefined()
    expect(world.events).toEqual([])
  })
})

/**
 * How the phone's live view plays (planning#1756). Disarm: answer the sent value without the
 * patch -> "a store that failed"; drop the carry-over in `registerNow` -> "the same relay device".
 */
describe('liveProtocol', () => {
  let world: World
  beforeEach(async () => {
    world = await setup()
    await world.service.registerPush(registerInput())
  })

  const update = (liveProtocol?: string) =>
    world.service.updatePush({
      caller: alice,
      deviceId: DEVICE,
      installationId: INSTALLATION,
      ...(liveProtocol === undefined ? {} : { liveProtocol }),
    })

  it('is webrtc for a new registration, and the answer says what is stored', async () => {
    expect(await world.service.liveProtocolOf(DEVICE)).toBe('webrtc')
    expect(await update()).toEqual({ ok: true, liveProtocol: 'webrtc' })
    expect((await world.store.get(DEVICE))?.liveProtocol).toBeUndefined()
  })

  it('stores hub, keeps it when not sent, and stores webrtc when sent', async () => {
    expect(await update('hub')).toEqual({ ok: true, liveProtocol: 'hub' })
    expect(await update()).toEqual({ ok: true, liveProtocol: 'hub' })
    expect(await world.service.liveProtocolOf(DEVICE)).toBe('hub')
    expect(await update('webrtc')).toEqual({ ok: true, liveProtocol: 'webrtc' })
    expect((await world.store.get(DEVICE))?.liveProtocol).toBe('webrtc')
  })

  it('reads an unknown value as webrtc', async () => {
    await update('hub')
    expect(await update('carrier-pigeon')).toEqual({ ok: true, liveProtocol: 'webrtc' })
    expect(await world.service.liveProtocolOf(DEVICE)).toBe('webrtc')
  })

  it('keeps `auto` as given: it is resolved when the live view is opened', async () => {
    expect(await update('auto')).toEqual({ ok: true, liveProtocol: 'auto' })
    expect((await world.store.get(DEVICE))?.liveProtocol).toBe('auto')
    expect(await update()).toEqual({ ok: true, liveProtocol: 'auto' })
    expect(await world.service.liveProtocolOf(DEVICE)).toBe('auto')
  })

  it('a store that failed claims nothing', async () => {
    const patch = vi.spyOn(world.store, 'patch').mockRejectedValueOnce(new Error('disk full'))
    await expect(update('hub')).rejects.toThrow('disk full')
    patch.mockRestore()
    expect(await world.service.liveProtocolOf(DEVICE)).toBe('webrtc')
  })

  it('stays over a registration of the same relay device, not of a new one', async () => {
    await update('hub')
    await world.service.registerPush(registerInput())
    expect(await world.service.liveProtocolOf(DEVICE)).toBe('hub')
    await world.service.registerPush(registerInput({ relayDeviceId: DEV_2 }))
    expect(await world.service.liveProtocolOf(DEVICE)).toBe('webrtc')
  })
})

describe('relay address and hub id', () => {
  it('offers the hub constant and the anonymous hub id, and takes no address from the phone', async () => {
    const world = await setup()
    expect(await world.service.relayInfo()).toEqual({ relayBaseUrl: RELAY, hubId: HUB_ID })
    expect(Object.keys(PersonalDevicePushRelaySchema.shape)).not.toContain('baseUrl')
    expect(
      PersonalDeviceRegisterPushInputSchema.safeParse({
        ...registerInput(),
        relay: { baseUrl: 'https://evil.example.com', ...registerInput().relay },
      }).data?.relay,
    ).not.toHaveProperty('baseUrl')
  })

  it('sends and revokes to the hub constant, never to an address of the row', async () => {
    const world = await setup()
    await world.service.registerPush(registerInput())
    await world.service.send(DEVICE, { body: 'x', format: 'text', priority: 3 })
    expect(world.relay.send.mock.calls[0]?.[0].baseUrl).toBe(RELAY)
    await world.service.revokeForRemoval(DEVICE)
    expect(world.relay.revoke.mock.calls[0]?.[0].baseUrl).toBe(RELAY)
  })

  it('refuses a relay device id that is not a UUID in registerPush and keeps nothing', async () => {
    const world = await setup()
    await expect(
      world.service.registerPush(registerInput({ relayDeviceId: '../../etc' })),
    ).rejects.toBeDefined()
    expect(await world.store.get(DEVICE)).toBeNull()
  })
})

describe('registering over a row whose credential is gone', () => {
  it('overwrites it and names the orphaned relay device in an error log', async () => {
    const world = await setup()
    await world.service.registerPush(registerInput())
    await world.store.patch(DEVICE, { sendCredential: null })
    expect(await world.store.getResolved(DEVICE)).toBeNull()
    await world.service.registerPush(
      registerInput({ relayDeviceId: DEV_2, sendCredential: NEW_CREDENTIAL }),
    )
    expect(world.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('no credential'),
      expect.objectContaining({
        tags: { deviceId: DEVICE },
        meta: { relayDeviceId: DEV_1 },
      }),
    )
    expect((await world.store.getResolved(DEVICE))?.sendCredential).toBe(NEW_CREDENTIAL)
  })
})

describe('the neutral banner body is read off the push path', () => {
  const message = { body: 'Motion', title: 'Gate', format: 'text' as const, priority: 3 }
  const alertBodyOf = (world: World, index: number): string | undefined => {
    const alert = world.relay.send.mock.calls[index]?.[0].payload.aps.alert
    const body = z.object({ body: z.string() }).safeParse(alert)
    return body.success ? body.data.body : undefined
  }

  it('a failed read leaves the English line and is logged against the phone, the push still goes', async () => {
    const neutralBody = vi.fn(async () => {
      throw new Error('system info unreachable')
    })
    const world = await setup(undefined, { neutralBody })
    await world.service.registerPush(registerInput())
    expect(await world.service.send(DEVICE, message)).toEqual({ status: 'sent', trimmed: false })
    await vi.waitFor(() => expect(world.logger.warn).toHaveBeenCalled())
    expect(alertBodyOf(world, 0)).toBe(NEUTRAL_ALERT_BODY)
    expect(JSON.stringify(world.logger.warn.mock.calls)).toContain(`"deviceId":${DEVICE}`)
  })

  it('a read that never answers does not delay the push, and is not asked again meanwhile', async () => {
    const neutralBody = vi.fn(() => new Promise<string>(() => undefined))
    const world = await setup(undefined, { neutralBody })
    await world.service.registerPush(registerInput())
    expect(await world.service.send(DEVICE, message)).toEqual({ status: 'sent', trimmed: false })
    expect(await world.service.send(DEVICE, message)).toEqual({ status: 'sent', trimmed: false })
    expect(neutralBody).toHaveBeenCalledTimes(1)
    expect(alertBodyOf(world, 1)).toBe(NEUTRAL_ALERT_BODY)
  })

  it('serves the hub language from memory once read, and reads again only after the refresh window', async () => {
    const neutralBody = vi.fn(async () => 'Nuova notifica')
    const world = await setup(undefined, { neutralBody })
    await world.service.registerPush(registerInput())
    await world.service.send(DEVICE, message)
    await vi.waitFor(() => expect(neutralBody).toHaveBeenCalledTimes(1))
    await world.service.send(DEVICE, message)
    expect(alertBodyOf(world, 1)).toBe('Nuova notifica')
    expect(neutralBody).toHaveBeenCalledTimes(1)
    world.clock.now += NEUTRAL_BODY_REFRESH_MS + 1
    await world.service.send(DEVICE, message)
    await vi.waitFor(() => expect(neutralBody).toHaveBeenCalledTimes(2))
  })
})

describe('send', () => {
  let world: World
  beforeEach(async () => {
    world = await setup()
  })
  const message = { body: 'Motion', title: 'Gate', format: 'text' as const, priority: 3 }

  it('seals for the phone and posts with its credential', async () => {
    await world.service.registerPush(registerInput())
    expect(await world.service.send(DEVICE, message)).toEqual({ status: 'sent', trimmed: false })
    const request = world.relay.send.mock.calls[0]?.[0]
    expect(request).toMatchObject({ baseUrl: RELAY, credential: CREDENTIAL, priority: 10 })
    expect(openEnvelope(request?.payload.e ?? '', key.privateKey)).toEqual({
      exp: request?.expiration,
      sentAt: T0,
      ttl: 900,
      tit: 'Gate',
      bdy: 'Motion',
    })
    expect(JSON.stringify(request?.payload)).not.toContain('Motion')
    expect(request?.payload.f).toBe('fingerprint-1')
  })

  it('an explicit face (a notification group) is what the push wears, over its category (planning#1259)', async () => {
    await world.service.registerPush(registerInput())
    await world.service.send(
      DEVICE,
      { ...message, category: 'detections' },
      {
        id: 'group:grp-1',
        name: 'Famiglia',
        glyph: 'home',
        color: '#8B5CF6',
      },
    )
    const request = world.relay.send.mock.calls[0]?.[0]
    const opened = openEnvelope(request?.payload.e ?? '', key.privateKey)
    expect(opened).toMatchObject({
      bid: 'group:grp-1',
      bn: 'Famiglia',
      bi: 'glyph:home',
      bc: '#8B5CF6',
    })
    expect(request?.payload.aps['thread-id']).toBe('group:grp-1')
  })

  it('a face with an image says bi = artifact:<id>, over its glyph; without one it stays glyph:<name> (planning#1281)', async () => {
    await world.service.registerPush(registerInput())
    const face = { id: 'group:grp-1', name: 'Famiglia', glyph: 'home', color: '#8B5CF6' } as const
    await world.service.send(DEVICE, message, {
      ...face,
      image: { artifactId: 'art_AAAAAAAAAAAAAAAAAAAAAA' },
    })
    await world.service.send(DEVICE, message, face)
    const [withImage, withoutImage] = world.relay.send.mock.calls.map((call) =>
      openEnvelope(call[0].payload.e, key.privateKey),
    )
    expect(withImage).toMatchObject({
      bid: 'group:grp-1',
      bi: 'artifact:art_AAAAAAAAAAAAAAAAAAAAAA',
    })
    expect(withoutImage).toMatchObject({ bi: 'glyph:home' })
  })

  it('a face whose image is an artifact says bi = artifact:<id>, never asset: (planning#1259 S2.3c)', async () => {
    await world.service.registerPush(registerInput())
    await world.service.send(DEVICE, message, {
      id: 'group:grp-1',
      name: 'Famiglia',
      glyph: 'home',
      color: '#8B5CF6',
      image: { artifactId: 'art_AAAAAAAAAAAAAAAAAAAAAA' },
    })
    const [opened] = world.relay.send.mock.calls.map((call) =>
      openEnvelope(call[0].payload.e, key.privateKey),
    )
    expect(opened).toMatchObject({ bi: 'artifact:art_AAAAAAAAAAAAAAAAAAAAAA' })
  })

  it.each([
    'system',
    'home',
    'detections',
    'media',
    'alarm',
  ] as const)('a per-phone %s push with no face passed carries no sender identity (planning#1259)', async (category) => {
    await world.service.registerPush(registerInput())
    await world.service.send(DEVICE, { ...message, category })
    const request = world.relay.send.mock.calls[0]?.[0]
    const opened = openEnvelope(request?.payload.e ?? '', key.privateKey)
    expect(opened).toMatchObject({ tit: 'Gate' })
    for (const field of ['bid', 'bn', 'bi', 'bc'] as const) {
      expect(opened).not.toHaveProperty(field)
    }
  })

  it('sends the expiry, the collapse id and the camera thread, and seals the expiry for the phone', async () => {
    await world.service.registerPush(registerInput())
    await world.service.send(DEVICE, {
      ...message,
      deviceId: 12,
      eventId: 'evt-5',
      metadata: { eventKind: 'detection', ruleId: '7' },
    })
    const request = world.relay.send.mock.calls[0]?.[0]
    const expiration = Math.floor(T0 / 1000) + 300
    expect(request?.expiration).toBe(expiration)
    expect(request?.collapseId).toBe('7:12:evt-5')
    expect(request?.payload.aps['thread-id']).toBe('device-12')
    expect(openEnvelope(request?.payload.e ?? '', key.privateKey)).toMatchObject({
      exp: expiration,
    })
  })

  it('drops with a reason and a deviceId tag when the phone has no registration', async () => {
    expect(await world.service.send(DEVICE, message)).toEqual({ status: 'no-registration' })
    expect(world.relay.send).not.toHaveBeenCalled()
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('no push registration'),
      expect.objectContaining({ tags: { deviceId: DEVICE } }),
    )
  })

  it.each([
    [{ kind: 'credential-lost', reason: 'revoked' }, 'revoked'],
    [{ kind: 'credential-lost', reason: 'unknown-credential' }, 'unknown-credential'],
    [{ kind: 'gone' }, 'gone'],
  ] as const)('marks push lost on %j, tells the bus, and stops sending', async (outcome, reason) => {
    await world.service.registerPush(registerInput())
    world.events.length = 0
    world.relay.send.mockResolvedValueOnce(outcome)
    expect(await world.service.send(DEVICE, message)).toEqual({ status: 'push-lost', reason })
    expect(world.events).toEqual([{ deviceId: DEVICE, change: 'lost', reason }])
    expect(await world.service.send(DEVICE, message)).toEqual({ status: 'push-lost', reason })
    expect(world.relay.send).toHaveBeenCalledTimes(1)
    expect(logged(world)).not.toContain(CREDENTIAL)
  })

  it('answers a disabled relay with a typed reason and logs it once, without a crash', async () => {
    await world.service.registerPush(registerInput())
    world.relay.send.mockResolvedValue({ kind: 'relay-disabled' })
    expect(await world.service.send(DEVICE, message)).toEqual({ status: 'relay-disabled' })
    expect(await world.service.send(DEVICE, message)).toEqual({ status: 'relay-disabled' })
    const disabledLogs = world.logger.warn.mock.calls.filter(([text]) =>
      String(text).includes('relay is disabled'),
    )
    expect(disabledLogs).toHaveLength(1)
    expect((await world.store.get(DEVICE))?.state).toBe('active')
  })

  it('logs the disabled relay again for a phone after one of its sends succeeded, and per phone', async () => {
    await world.service.registerPush(registerInput())
    const disabled = () =>
      world.logger.warn.mock.calls.filter(([text]) => String(text).includes('relay is disabled'))
        .length
    world.relay.send.mockResolvedValueOnce({ kind: 'relay-disabled' })
    await world.service.send(DEVICE, message)
    world.relay.send.mockResolvedValueOnce({ kind: 'sent' })
    await world.service.send(DEVICE, message)
    world.relay.send.mockResolvedValueOnce({ kind: 'relay-disabled' })
    await world.service.send(DEVICE, message)
    expect(disabled()).toBe(2)
  })

  it('reports a rate limit and a refusal without ending push', async () => {
    await world.service.registerPush(registerInput())
    world.relay.send.mockResolvedValueOnce({ kind: 'rate-limited', retryAfter: 12 })
    expect(await world.service.send(DEVICE, message)).toEqual({
      status: 'rate-limited',
      retryAfter: 12,
    })
    world.relay.send.mockResolvedValueOnce({ kind: 'refused', reason: 'hub-blocked' })
    expect(await world.service.send(DEVICE, message)).toEqual({
      status: 'refused',
      reason: 'hub-blocked',
    })
    expect((await world.store.get(DEVICE))?.state).toBe('active')
  })

  it('a failed send carries the cause and the never-left mark, and the warning prints the cause', async () => {
    await world.service.registerPush(registerInput())
    world.relay.send.mockResolvedValueOnce({
      kind: 'failed',
      status: null,
      reason: 'fetch failed: ECONNREFUSED connect ECONNREFUSED',
      neverLeft: true,
    })
    expect(await world.service.send(DEVICE, message)).toEqual({
      status: 'failed',
      reason: 'fetch failed: ECONNREFUSED connect ECONNREFUSED',
      neverLeft: true,
    })
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('failed at the relay'),
      expect.objectContaining({
        tags: { deviceId: DEVICE },
        meta: expect.objectContaining({
          reason: 'fetch failed: ECONNREFUSED connect ECONNREFUSED',
        }),
      }),
    )
  })

  it('a failed send of unknown outcome carries no never-left mark', async () => {
    await world.service.registerPush(registerInput())
    world.relay.send.mockResolvedValueOnce({ kind: 'failed', status: 502, reason: 'failed' })
    expect(await world.service.send(DEVICE, message)).toEqual({
      status: 'failed',
      reason: 'failed',
    })
  })

  it('does not send when the stored key cannot seal', async () => {
    await world.service.registerPush(registerInput())
    await world.store.patch(DEVICE, { publicKeyJwk: '{"kty":"oct"}' })
    expect(await world.service.send(DEVICE, message)).toEqual({
      status: 'not-sendable',
      reason: 'key-invalid',
    })
    expect(world.relay.send).not.toHaveBeenCalled()
  })
})

describe('media on every app push (planning#1285)', () => {
  const media = [
    { mediaType: 'image' as const, url: 'media/rule:1/still' },
    { mediaType: 'gif' as const, url: 'media/rule:1/gif' },
    { mediaType: 'video' as const, url: 'media/rule:1/clip' },
    { mediaType: 'audio' as const, url: 'media/rule:1/audio' },
    { mediaType: 'image' as const, url: 'media/rule:1/still/1' },
    { mediaType: 'live-grant' as const, url: 'live/17/rule:1' },
  ]
  const message = { body: 'Motion', format: 'text' as const, priority: 3, attachments: media }

  it.each([
    '',
    '0.1.82',
    '0.1.83',
  ])('app version %j gets every entry as an id path', async (version) => {
    const world = await setup()
    world.appVersions.set(DEVICE, version)
    await world.service.registerPush(registerInput())
    await world.service.send(DEVICE, message)
    const request = world.relay.send.mock.calls[0]?.[0]
    const plain = openEnvelope(String(request?.payload.e), key.privateKey)
    expect(plain.att).toEqual([
      'IMAGE:media/rule:1/still',
      'GIF:media/rule:1/gif',
      'VIDEO:media/rule:1/clip',
      'AUDIO:media/rule:1/audio',
      'IMAGE:media/rule:1/still/1',
      'LIVE_GRANT:live/17/rule:1',
    ])
    expect(logged(world)).not.toContain('withheld')
  })
})

describe('a GIF still being made', () => {
  it('is not in a push to a phone whose app would not ask for it again', async () => {
    const world = await setup()
    await world.service.registerPush(registerInput())
    await world.service.send(DEVICE, {
      body: 'Rang',
      format: 'text',
      priority: 3,
      attachments: [
        { mediaType: 'image', artifactId: `art_${'s'.repeat(22)}` },
        { mediaType: 'gif', artifactId: `art_${'g'.repeat(22)}`, pending: true },
      ],
    })
    const request = world.relay.send.mock.calls[0]?.[0]
    expect(openEnvelope(String(request?.payload.e), key.privateKey).att).toEqual([
      `IMAGE:artifact:art_${'s'.repeat(22)}`,
    ])
  })

  it('is left out for a registered Android phone, and an unregistered one says nothing', async () => {
    const world = await setup()
    expect(await world.service.lateMediaOf(DEVICE)).toBeUndefined()
    await world.service.registerPush(registerInput())
    expect(await world.service.lateMediaOf(DEVICE)).toBeUndefined()
    await world.store.patch(DEVICE, { platform: 'android' })
    expect(await world.service.lateMediaOf(DEVICE)).toBe('left-out')
  })
})

describe('revoking', () => {
  let world: World
  beforeEach(async () => {
    world = await setup()
    await world.service.registerPush(registerInput())
    world.events.length = 0
  })

  it('unregisterPush revokes at the relay BEFORE forgetting the row', async () => {
    world.relay.revoke.mockImplementationOnce(async () => {
      // The credential must still be readable while the relay is being asked.
      expect((await world.store.getResolved(DEVICE))?.sendCredential).toBe(CREDENTIAL)
      return 'revoked'
    })
    expect(await world.service.unregisterPush({ caller: alice, deviceId: DEVICE })).toEqual({
      revoked: true,
    })
    expect(await world.store.get(DEVICE)).toBeNull()
    expect(world.events).toEqual([{ deviceId: DEVICE, change: 'revoked', reason: 'unregistered' }])
  })

  it('keeps the row and the credential when the relay cannot be reached, so the retry still works', async () => {
    world.relay.revoke.mockRejectedValueOnce(new Error('ETIMEDOUT'))
    await expect(world.service.revokeForRemoval(DEVICE)).rejects.toThrow('ETIMEDOUT')
    expect((await world.store.getResolved(DEVICE))?.sendCredential).toBe(CREDENTIAL)
    expect(world.events).toEqual([])
    expect(await world.service.revokeForRemoval(DEVICE)).toBe(1)
    expect(await world.store.get(DEVICE)).toBeNull()
  })

  it('gives up after a bound of failed attempts, forgets the row and names the relay device', async () => {
    world.relay.revoke.mockRejectedValue(new Error('HTTP 503'))
    for (let attempt = 1; attempt < MAX_REVOKE_ATTEMPTS; attempt++) {
      await expect(world.service.revokeForRemoval(DEVICE)).rejects.toThrow('HTTP 503')
      expect(await world.store.get(DEVICE)).not.toBeNull()
    }
    expect(await world.service.revokeForRemoval(DEVICE)).toBe(1)
    expect(await world.store.get(DEVICE)).toBeNull()
    expect(world.relay.revoke).toHaveBeenCalledTimes(MAX_REVOKE_ATTEMPTS)
    expect(world.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('gave up'),
      expect.objectContaining({
        tags: { deviceId: DEVICE },
        meta: expect.objectContaining({ relayDeviceId: DEV_1 }),
      }),
    )
  })

  it('treats a 400 (the relay rejecting the id) as final: forgets the row at once and warns', async () => {
    world.relay.revoke.mockResolvedValueOnce('rejected')
    expect(await world.service.revokeForRemoval(DEVICE)).toBe(1)
    expect(await world.store.get(DEVICE)).toBeNull()
    expect(world.relay.revoke).toHaveBeenCalledTimes(1)
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('did not revoke'),
      expect.objectContaining({ meta: { relayDeviceId: DEV_1, outcome: 'rejected' } }),
    )
  })

  it('warns, naming the relay device, when the relay answers 404 to a revoke', async () => {
    world.relay.revoke.mockResolvedValueOnce('not-found')
    await world.service.revokeForRemoval(DEVICE)
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('did not revoke'),
      expect.objectContaining({ meta: { relayDeviceId: DEV_1, outcome: 'not-found' } }),
    )
  })

  it.each([
    'not-found',
    'gone',
    'unauthorized',
  ] as const)('forgets the row when the relay answers %s', async (answer) => {
    world.relay.revoke.mockResolvedValueOnce(answer)
    expect(await world.service.revokeForRemoval(DEVICE)).toBe(1)
    expect(await world.store.get(DEVICE)).toBeNull()
  })

  it('answers 0 for a device with no registration, and is idempotent', async () => {
    expect(await world.service.revokeForRemoval(DEVICE)).toBe(1)
    expect(await world.service.revokeForRemoval(DEVICE)).toBe(0)
    expect(world.relay.revoke).toHaveBeenCalledTimes(1)
  })

  it('refuses unregisterPush from a stranger and leaves the registration', async () => {
    await expect(
      world.service.unregisterPush({ caller: bob, deviceId: DEVICE }),
    ).rejects.toBeDefined()
    expect(await world.store.get(DEVICE)).not.toBeNull()
    expect(world.relay.revoke).not.toHaveBeenCalled()
  })
})

describe('the removal hook', () => {
  it('revokes the relay device when the device is removed, then drops the row', async () => {
    const world = await setup()
    await world.service.registerPush(registerInput())
    const hook = buildPersonalDeviceRemovalHook(
      world.logger,
      world.service,
      {
        cancelForPhone: () => 0,
      },
      { revoke: () => 0, forget: () => undefined },
      { removeDevice: async () => 0 },
    )
    const removed = {
      deviceId: DEVICE,
      deletedAt: T0,
      providerAddonId: 'provider-personal-devices',
    }
    const result = await hook.onDeviceRemoved(removed)
    expect(result.counts['push-registrations']).toBe(1)
    expect(world.relay.revoke).toHaveBeenCalledWith({
      baseUrl: RELAY,
      relayDeviceId: DEV_1,
      credential: CREDENTIAL,
    })
    expect(await world.store.get(DEVICE)).toBeNull()
  })

  it('throws on a network error so the tombstone reconcile retries, naming the device', async () => {
    const world = await setup()
    await world.service.registerPush(registerInput())
    world.relay.revoke.mockRejectedValueOnce(new Error('ECONNRESET'))
    const hook = buildPersonalDeviceRemovalHook(
      world.logger,
      world.service,
      {
        cancelForPhone: () => 0,
      },
      { revoke: () => 0, forget: () => undefined },
      { removeDevice: async () => 0 },
    )
    const removed = {
      deviceId: DEVICE,
      deletedAt: T0,
      providerAddonId: 'provider-personal-devices',
    }
    await expect(hook.onDeviceRemoved(removed)).rejects.toThrow('ECONNRESET')
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('will be retried'),
      expect.objectContaining({ tags: { deviceId: DEVICE } }),
    )
    expect(await world.store.get(DEVICE)).not.toBeNull()
  })
})

describe('sendTest (the admin sendTestPush)', () => {
  it('answers no-registration for an unknown device and sends nothing', async () => {
    const world = await setup()
    const out = await world.service.sendTest({
      deviceId: 999,
      notification: { body: 'x', format: 'text', priority: 3 },
    })
    expect(out).toEqual({ status: 'no-registration' })
    expect(world.relay.send).not.toHaveBeenCalled()
  })

  it('reaches the relay with the live page sealed for a registered device', async () => {
    const world = await setup()
    await world.service.registerPush(registerInput())
    const out = await world.service.sendTest({
      deviceId: DEVICE,
      notification: {
        body: 'x',
        format: 'text',
        priority: 3,
        attachments: [{ mediaType: 'live', url: 'https://hub.test/live/1' }],
      },
    })
    expect(out.status).toBe('sent')
    const payload = world.relay.send.mock.calls[0]?.[0].payload
    expect(openEnvelope(String(payload?.e), key.privateKey).att).toEqual([
      'LIVE:https://hub.test/live/1',
    ])
  })
})

describe('sendSelfTest (the owner sendSelfTestPush)', () => {
  const LIVE = {
    body: 'x',
    format: 'text' as const,
    priority: 3,
    attachments: [{ mediaType: 'live' as const, url: 'https://hub.test/live/1' }],
  }
  let world: World
  beforeEach(async () => {
    world = await setup()
    await world.service.registerPush(registerInput())
  })

  it('sends to the owner, with or without the installation, exactly as the admin test does', async () => {
    const own = await world.service.sendSelfTest({
      caller: alice,
      deviceId: DEVICE,
      installationId: INSTALLATION,
      notification: LIVE,
    })
    const admin = await world.service.sendTest({
      deviceId: DEVICE,
      notification: LIVE,
    })
    expect(own).toEqual({ status: 'sent', trimmed: false })
    expect(own).toEqual(admin)
    const [first, second] = world.relay.send.mock.calls.map(([call]) => call)
    expect(first?.credential).toBe(CREDENTIAL)
    expect(first?.priority).toBe(second?.priority)
    expect(openEnvelope(String(first?.payload.e), key.privateKey)).toEqual(
      openEnvelope(String(second?.payload.e), key.privateKey),
    )
    const bare = await world.service.sendSelfTest({
      caller: alice,
      deviceId: DEVICE,
      notification: LIVE,
    })
    expect(bare.status).toBe('sent')
  })

  it("refuses another user's device with not-owner, logs it and sends nothing", async () => {
    await expect(
      world.service.sendSelfTest({
        caller: bob,
        deviceId: DEVICE,
        notification: LIVE,
      }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.not-owner' })
    const admin: CapCaller = { userId: 'root', isAdmin: true }
    await expect(
      world.service.sendSelfTest({
        caller: admin,
        deviceId: DEVICE,
        notification: LIVE,
      }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.not-owner' })
    await expect(
      world.service.sendSelfTest({
        caller: alice,
        deviceId: 999,
        notification: LIVE,
      }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.not-found' })
    expect(world.relay.send).not.toHaveBeenCalled()
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('not the owner'),
      expect.objectContaining({ tags: { deviceId: DEVICE } }),
    )
  })

  it('refuses an installation that is not the one the device is registered for', async () => {
    await expect(
      world.service.sendSelfTest({
        caller: alice,
        deviceId: DEVICE,
        installationId: 'install-2',
        notification: LIVE,
      }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.installation-mismatch' })
    expect(world.relay.send).not.toHaveBeenCalled()
  })

  it('allows a small burst, then refuses with rate-limited and the wait, logs it and sends nothing more', async () => {
    const call = () =>
      world.service.sendSelfTest({
        caller: alice,
        deviceId: DEVICE,
        notification: LIVE,
      })
    for (let n = 0; n < SELF_TEST_PUSH_BURST; n += 1) {
      expect((await call()).status).toBe('sent')
    }
    await expect(call()).rejects.toMatchObject({
      i18nCode: 'personal-device.rate-limited',
      i18nParams: { id: DEVICE, retryAfter: 10 },
    })
    expect(world.relay.send).toHaveBeenCalledTimes(SELF_TEST_PUSH_BURST)
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('self test push refused: rate limit'),
      expect.objectContaining({ tags: { deviceId: DEVICE } }),
    )
    world.clock.now += SELF_TEST_PUSH_REFILL_MS - 1
    await expect(call()).rejects.toMatchObject({ i18nParams: { retryAfter: 1 } })
    world.clock.now += 1
    expect((await call()).status).toBe('sent')
    await expect(call()).rejects.toMatchObject({ i18nCode: 'personal-device.rate-limited' })
    expect(world.relay.send).toHaveBeenCalledTimes(SELF_TEST_PUSH_BURST + 1)
  })

  it('admitSelfTest: the owner gate and the SAME bucket, answered as values (the test call)', async () => {
    expect(await world.service.checkSelfTestOwner(DEVICE, bob)).toBe('not-own-device')
    expect(await world.service.checkSelfTestOwner(999, alice)).toBe('not-own-device')
    expect(await world.service.checkSelfTestOwner(DEVICE, alice, 'another-install')).toBe(
      'installation-mismatch',
    )
    expect(await world.service.checkSelfTestOwner(DEVICE, alice, INSTALLATION)).toBe('owner')
    await world.service.sendSelfTest({ caller: alice, deviceId: DEVICE, notification: LIVE })
    await world.service.sendSelfTest({ caller: alice, deviceId: DEVICE, notification: LIVE })
    expect(world.service.admitSelfTest(DEVICE, alice)).toEqual({ kind: 'admitted' })
    expect(world.service.admitSelfTest(DEVICE, alice)).toEqual({
      kind: 'rate-limited',
      retryAfter: 10,
    })
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('self test refused: rate limit'),
      expect.objectContaining({ tags: { deviceId: DEVICE } }),
    )
  })

  it('sends a default notification when the app names none', async () => {
    const out = await world.service.sendSelfTest({ caller: alice, deviceId: DEVICE })
    expect(out.status).toBe('sent')
    const payload = world.relay.send.mock.calls[0]?.[0].payload
    expect(openEnvelope(String(payload?.e), key.privateKey)).toMatchObject({
      tit: 'Dominevo',
      bdy: 'Test notification',
    })
  })

  it('counts per user and device: a refused stranger and another phone spend nothing', async () => {
    const OTHER = 32
    world.devices.set(OTHER, 'install-9')
    world.owners.set(OTHER, 'alice')
    for (let n = 0; n < SELF_TEST_PUSH_BURST; n += 1) {
      await expect(
        world.service.sendSelfTest({
          caller: bob,
          deviceId: DEVICE,
          notification: LIVE,
        }),
      ).rejects.toMatchObject({ i18nCode: 'personal-device.not-owner' })
      await world.service.sendSelfTest({
        caller: alice,
        deviceId: OTHER,
        notification: LIVE,
      })
    }
    const out = await world.service.sendSelfTest({
      caller: alice,
      deviceId: DEVICE,
      notification: LIVE,
    })
    expect(out.status).toBe('sent')
  })

  it('leaves the admin test unlimited', async () => {
    for (let n = 0; n < SELF_TEST_PUSH_BURST + 2; n += 1) {
      expect((await world.service.sendTest({ deviceId: DEVICE, notification: LIVE })).status).toBe(
        'sent',
      )
    }
  })
})

describe('isOwnInstallation (the question of callPass)', () => {
  let world: World
  const admin: CapCaller = { userId: 'root', isAdmin: true }
  beforeEach(async () => {
    world = await setup()
  })

  it("the caller's phone running as this installation", async () => {
    expect(await world.service.isOwnInstallation(DEVICE, INSTALLATION, alice)).toBe(true)
  })

  it('not another installation, not even one of another phone of the same person', async () => {
    world.devices.set(32, 'install-2')
    world.owners.set(32, 'alice')
    expect(await world.service.isOwnInstallation(DEVICE, 'install-2', alice)).toBe(false)
    expect(await world.service.isOwnInstallation(32, INSTALLATION, alice)).toBe(false)
  })

  it("not another person's phone, and an unknown device is nobody's", async () => {
    expect(await world.service.isOwnInstallation(DEVICE, INSTALLATION, bob)).toBe(false)
    expect(await world.service.isOwnInstallation(999, INSTALLATION, alice)).toBe(false)
  })

  it('an administrator needs the ownership too', async () => {
    expect(await world.service.isOwnInstallation(DEVICE, INSTALLATION, admin)).toBe(false)
  })

  it('an owner that is unknown or cannot be read is never a yes', async () => {
    world.owners.set(DEVICE, null)
    expect(await world.service.isOwnInstallation(DEVICE, INSTALLATION, alice)).toBe(false)
    vi.spyOn(world.owners, 'get').mockImplementation(() => {
      throw new Error('registry busy')
    })
    await expect(world.service.isOwnInstallation(DEVICE, INSTALLATION, alice)).rejects.toThrow(
      'registry busy',
    )
  })
})

describe('testPushResultOf', () => {
  it('answers the admin test with the status and the reason, nothing else', () => {
    expect(testPushResultOf({ status: 'sent', trimmed: true })).toEqual({
      status: 'sent',
      trimmed: true,
    })
    expect(testPushResultOf({ status: 'no-registration' })).toEqual({ status: 'no-registration' })
    expect(testPushResultOf({ status: 'refused', reason: 'bad key' })).toEqual({
      status: 'refused',
      reason: 'bad key',
    })
    expect(testPushResultOf({ status: 'rate-limited', retryAfter: 7 })).toEqual({
      status: 'rate-limited',
      reason: 'retry after 7s',
    })
  })
})

describe('the call token (D1160)', () => {
  it('is stored with the registration, in the keychain, and never logged', async () => {
    const world = await setup()
    await world.service.registerPush({
      ...registerInput(),
      voipToken: 'ef'.repeat(32),
    })
    expect((await world.store.getResolved(DEVICE))?.body.voipToken).toBe('ef'.repeat(32))
    expect(logged(world)).not.toContain('ef'.repeat(32))
    // The persisted row holds a marker in place of the token, as it does for the credential.
    const stored = JSON.stringify([
      ...(world.memory.tables.get('push-registrations')?.values() ?? []),
    ])
    expect(stored).not.toContain('ef'.repeat(32))
    expect(stored).toMatch(/"voipToken":\{"\$secret":"secret:\/\//)
  })

  it('a registration without one has none', async () => {
    const world = await setup()
    await world.service.registerPush(registerInput())
    expect((await world.store.getResolved(DEVICE))?.body.voipToken).toBeUndefined()
  })

  it('updatePush sets it, leaves it when absent and withdraws it on null', async () => {
    const world = await setup()
    await world.service.registerPush(registerInput())
    const base = {
      caller: alice,
      deviceId: DEVICE,
      installationId: INSTALLATION,
    }
    await world.service.updatePush({ ...base, voipToken: 'aa'.repeat(32) })
    expect((await world.store.getResolved(DEVICE))?.body.voipToken).toBe('aa'.repeat(32))
    await world.service.updatePush({ ...base, apnsToken: 'bb'.repeat(32) })
    expect((await world.store.getResolved(DEVICE))?.body.voipToken).toBe('aa'.repeat(32))
    await world.service.updatePush({ ...base, voipToken: null })
    expect((await world.store.getResolved(DEVICE))?.body.voipToken).toBeUndefined()
  })

  it('assertOwnInstallation refuses a stranger and another installation', async () => {
    const world = await setup()
    await expect(world.service.assertOwnInstallation(DEVICE, INSTALLATION, alice)).resolves.toBe(
      undefined,
    )
    await expect(world.service.assertOwnInstallation(DEVICE, INSTALLATION, bob)).rejects.toThrow()
    await expect(world.service.assertOwnInstallation(DEVICE, 'other', alice)).rejects.toThrow()
  })

  it('a device credential acts only for its own device (planning#1305)', async () => {
    const world = await setup()
    const phone: CapCaller = { ...alice, deviceBinding: DEVICE }
    await expect(world.service.assertOwnInstallation(DEVICE, INSTALLATION, phone)).resolves.toBe(
      undefined,
    )
    // The same owner's OTHER device (the paired watch's phone, a second phone): refused by name,
    // before any ownership read.
    await expect(
      world.service.assertOwnInstallation(DEVICE + 1, INSTALLATION, phone),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.not-this-device' })
    // A signed-in session keeps the owner check alone: a binding-less caller is unaffected.
    await expect(world.service.assertOwnInstallation(DEVICE, INSTALLATION, alice)).resolves.toBe(
      undefined,
    )
  })
})

describe('a dead call token, end to end through the call sender', () => {
  async function sendRing(world: World, outcome: RelaySendOutcome) {
    const sender = new CallPushSender({
      logger: world.logger,
      store: world.store,
      transports: { ios: { send: async () => outcome } },
      liveProtocolDefault: async () => 'hub',
      pushLost: (id, reason) => world.service.pushLost(id, reason),
      callTokenLost: (id) => world.service.callTokenLost(id),
    })
    const ring = {
      operation: 'ring' as const,
      callId: 'call-1',
      cameraId: 7,
      displayName: 'Front door',
      hubId: HUB_ID,
      expiresAtMs: T0 + 30_000,
    }
    return { sender, result: await sender.send(DEVICE, ring) }
  }

  it('forgets the call token, keeps the device active and its alerts working', async () => {
    const world = await setup()
    await world.service.registerPush({ ...registerInput(), voipToken: 'cd'.repeat(32) })
    world.events.length = 0
    const { sender, result } = await sendRing(world, { kind: 'gone', tokenKind: 'voip' })
    expect(result).toMatchObject({ status: 'dropped', reason: 'call-token-dead' })
    const row = await world.store.getResolved(DEVICE)
    expect(row?.body.state).toBe('active')
    expect(row?.body.voipToken).toBeUndefined()
    expect(await sender.canRing(DEVICE)).toBe(false)
    expect(world.events).toEqual([{ deviceId: DEVICE, change: 'updated' }])
    // The alert path still reaches the relay.
    expect(
      await world.service.send(DEVICE, { body: 'hi', format: 'text', priority: 3 }),
    ).toMatchObject({ status: 'sent' })
    expect(world.relay.send).toHaveBeenCalledTimes(1)
  })

  it('an old relay (410 without tokenKind) keeps ending the whole phone push', async () => {
    const world = await setup()
    await world.service.registerPush({ ...registerInput(), voipToken: 'cd'.repeat(32) })
    await sendRing(world, { kind: 'gone' })
    expect((await world.store.get(DEVICE))?.state).toBe('lost')
  })
})

describe('test push media (mediaKinds + cameraDeviceId)', () => {
  const CAMERA = 615
  const TEXT = { body: 'x', format: 'text' as const, priority: 3 }
  let world: World
  beforeEach(async () => {
    world = await setup()
    await world.service.registerPush(registerInput())
  })

  /** The plaintext the phone would open, of the n-th relay send. */
  function sealed(index: number): Record<string, unknown> {
    const payload = world.relay.send.mock.calls[index]?.[0].payload
    return openEnvelope(String(payload?.e), key.privateKey)
  }

  it('without kinds answers exactly what it answered before, and asks no producer', async () => {
    const before = await world.service.sendTest({
      deviceId: DEVICE,
      notification: TEXT,
    })
    const empty = await world.service.sendTest({
      deviceId: DEVICE,
      notification: TEXT,
      mediaKinds: [],
      cameraDeviceId: CAMERA,
    })
    const own = await world.service.sendSelfTest({
      caller: alice,
      deviceId: DEVICE,
      mediaKinds: [],
      cameraDeviceId: null,
    })
    expect(before).toStrictEqual({ status: 'sent', trimmed: false })
    expect(empty).toStrictEqual(before)
    expect(own).toStrictEqual(before)
    expect(JSON.stringify(empty)).toBe(JSON.stringify(before))
    expect(world.testMedia).not.toHaveBeenCalled()
    expect(sealed(1)).toEqual(sealed(0))
    expect(sealed(0).att).toBeUndefined()
  })

  it('attaches a link per produced kind after the notification own attachments', async () => {
    const out = await world.service.sendTest({
      deviceId: DEVICE,
      notification: {
        ...TEXT,
        attachments: [{ mediaType: 'live', url: 'https://hub.test/live/1' }],
      },
      mediaKinds: ['image', 'video'],
      cameraDeviceId: CAMERA,
    })
    expect(out).toEqual({
      status: 'sent',
      trimmed: false,
      media: [
        { kind: 'image', status: 'attached' },
        { kind: 'video', status: 'attached' },
      ],
    })
    expect(sealed(0).att).toEqual([
      'LIVE:https://hub.test/live/1',
      'IMAGE:https://hub.test/a/image',
      'VIDEO:https://hub.test/a/video',
    ])
    expect(world.testMedia).toHaveBeenCalledWith({
      cameraDeviceId: CAMERA,
      kinds: ['image', 'video'],
      audienceUserId: 'alice',
    })
  })

  it('sends with the kinds that worked, names each refusal and says them in one line with the device tag', async () => {
    world.testMedia.mockResolvedValueOnce({
      media: [
        { kind: 'image', status: 'produced', url: 'https://hub.test/a/image' },
        { kind: 'gif', status: 'refused', reason: 'no-clip-ring' },
        { kind: 'live', status: 'refused', reason: 'not-supported' },
      ],
    })
    const out = await world.service.sendTest({
      deviceId: DEVICE,
      notification: TEXT,
      mediaKinds: ['image', 'gif', 'live'],
      cameraDeviceId: CAMERA,
    })
    expect(out).toEqual({
      status: 'sent',
      trimmed: false,
      media: [
        { kind: 'image', status: 'attached' },
        { kind: 'gif', status: 'refused', reason: 'no-clip-ring' },
        { kind: 'live', status: 'refused', reason: 'not-supported' },
      ],
    })
    expect(sealed(0).att).toEqual(['IMAGE:https://hub.test/a/image'])
    const said = [...world.logger.warn.mock.calls, ...world.logger.info.mock.calls].filter(
      ([message]) => String(message).includes('test push media'),
    )
    expect(said).toEqual([
      [
        'test push media: 1 of 3 kinds on the push',
        {
          tags: { deviceId: DEVICE },
          meta: {
            cameraDeviceId: CAMERA,
            refused: [
              { kind: 'gif', reason: 'no-clip-ring' },
              { kind: 'live', reason: 'not-supported' },
            ],
          },
        },
      ],
    ])
    expect(world.logger.warn.mock.calls.map(([message]) => message)).toContain(
      'test push media: 1 of 3 kinds on the push',
    )
  })

  it('keeps the summary at info when every refusal is an expected one', async () => {
    world.testMedia.mockResolvedValueOnce({
      media: [
        { kind: 'image', status: 'refused', reason: 'busy' },
        { kind: 'live', status: 'refused', reason: 'not-supported' },
      ],
    })
    await world.service.sendTest({
      deviceId: DEVICE,
      notification: TEXT,
      mediaKinds: ['image', 'live'],
      cameraDeviceId: CAMERA,
    })
    expect(world.logger.info).toHaveBeenCalledWith('test push media: 0 of 2 kinds on the push', {
      tags: { deviceId: DEVICE },
      meta: {
        cameraDeviceId: CAMERA,
        refused: [
          { kind: 'image', reason: 'busy' },
          { kind: 'live', reason: 'not-supported' },
        ],
      },
    })
    expect(
      world.logger.warn.mock.calls.filter(([message]) =>
        String(message).includes('test push media'),
      ),
    ).toEqual([])
  })

  it('names no audience when the owner running the self test is an admin', async () => {
    world.owners.set(DEVICE, 'root')
    const out = await world.service.sendSelfTest({
      caller: { userId: 'root', isAdmin: true },
      deviceId: DEVICE,
      mediaKinds: ['image'],
      cameraDeviceId: CAMERA,
    })
    expect(out.media).toEqual([{ kind: 'image', status: 'attached' }])
    expect(world.testMedia).toHaveBeenCalledTimes(1)
    expect(world.testMedia).toHaveBeenCalledWith({
      cameraDeviceId: CAMERA,
      kinds: ['image'],
      liveUserId: 'root',
    })
  })

  const testWithImage = () =>
    world.service.sendTest({
      deviceId: DEVICE,
      notification: TEXT,
      mediaKinds: ['image'],
      cameraDeviceId: CAMERA,
    })

  it('names no audience when the tested phone belongs to an administrator', async () => {
    world.owners.set(DEVICE, 'root')
    await testWithImage()
    expect(world.testMedia).toHaveBeenCalledWith({
      cameraDeviceId: CAMERA,
      kinds: ['image'],
      liveUserId: 'root',
    })
  })

  it('attaches every kind the real producer makes to an administrator phone', async () => {
    world.owners.set(DEVICE, 'root')
    const deliveryIndex = new NcDeliveryIndex(() => T0)
    let stored = 0
    const deps: NcTestMediaDeps = {
      logger: spyLogger(),
      now: () => T0,
      deviceIdentity: () => ({
        deviceId: CAMERA,
        type: DeviceType.Camera,
        name: 'Gate',
        isCamera: true,
      }),
      getSnapshot: async () => ({
        base64: Buffer.from('jpeg').toString('base64'),
        contentType: 'image/jpeg',
      }),
      renderEventMedia: async () => ({ mp4: new Uint8Array([1]), gif: new Uint8Array([2]) }),
      publishArtifact: async () => `art_${String(++stored).repeat(22)}`,
      ringRetentionSec: () => 30,
      inFlight: new Set<string>(),
      deliveryIndex,
    }
    world.testMedia.mockImplementation((input) => produceTestMedia(deps, input))
    const out = await world.service.sendTest({
      deviceId: DEVICE,
      notification: TEXT,
      mediaKinds: ['image', 'gif', 'video', 'live'],
      cameraDeviceId: CAMERA,
    })
    expect(out.media).toEqual([
      { kind: 'image', status: 'attached' },
      { kind: 'gif', status: 'attached' },
      { kind: 'video', status: 'attached' },
      { kind: 'live', status: 'attached' },
    ])
    const ref = deliveryIndex.refOf(`test-${T0}`) ?? ''
    expect(deliveryIndex.lookup(ref, 'root')).toMatchObject({ ok: true })
  })

  it('names the owner as audience when the owner role cannot be read', async () => {
    world.owners.set(DEVICE, 'root')
    vi.spyOn(world.admins, 'has').mockImplementation(() => {
      throw new Error('users unreadable')
    })
    await testWithImage()
    expect(world.testMedia).toHaveBeenCalledWith({
      cameraDeviceId: CAMERA,
      kinds: ['image'],
      audienceUserId: 'root',
    })
  })

  it('reports no-access on the admin test when the owner may not see the camera', async () => {
    world.testMedia.mockResolvedValueOnce({
      media: [{ kind: 'image', status: 'refused', reason: 'no-access' }],
    })
    const out = await testWithImage()
    expect(out.media).toEqual([{ kind: 'image', status: 'refused', reason: 'no-access' }])
    expect(sealed(0).att).toBeUndefined()
  })

  it.each([
    ['an unowned phone', (w: World) => void w.owners.set(DEVICE, null)],
    [
      'an unreadable owner',
      (w: World) =>
        void vi.spyOn(w.owners, 'get').mockImplementationOnce(() => {
          throw new Error('device unreadable')
        }),
    ],
  ])('attaches no camera media for %s: the text alone goes out', async (_name, arrange) => {
    arrange(world)
    const out = await testWithImage()
    expect(out).toEqual({
      status: 'sent',
      trimmed: false,
      media: [{ kind: 'image', status: 'refused', reason: 'no-access' }],
    })
    expect(world.testMedia).not.toHaveBeenCalled()
    expect(sealed(0).att).toBeUndefined()
    expect(world.logger.warn).toHaveBeenCalledWith(
      'test push media withheld: the phone has no readable owner',
      expect.objectContaining({ tags: { deviceId: DEVICE } }),
    )
  })

  it('still sends the text when every kind is refused, or the producer does not answer', async () => {
    world.testMedia.mockResolvedValueOnce({
      media: [{ kind: 'image', status: 'refused', reason: 'no-snapshot' }],
    })
    const refused = await world.service.sendTest({
      deviceId: DEVICE,
      notification: TEXT,
      mediaKinds: ['image'],
      cameraDeviceId: CAMERA,
    })
    expect(refused).toEqual({
      status: 'sent',
      trimmed: false,
      media: [{ kind: 'image', status: 'refused', reason: 'no-snapshot' }],
    })
    world.testMedia.mockRejectedValueOnce(new Error('No procedure found on path'))
    const down = await world.service.sendTest({
      deviceId: DEVICE,
      notification: TEXT,
      mediaKinds: ['image', 'gif'],
      cameraDeviceId: CAMERA,
    })
    expect(down).toEqual({
      status: 'sent',
      trimmed: false,
      media: [
        { kind: 'image', status: 'refused', reason: 'producer-unavailable' },
        { kind: 'gif', status: 'refused', reason: 'producer-unavailable' },
      ],
    })
    expect(world.relay.send).toHaveBeenCalledTimes(2)
    expect(sealed(0).att).toBeUndefined()
    expect(sealed(1).att).toBeUndefined()
  })

  it('answers a kind the producer left out as producer-unavailable, never as attached', async () => {
    world.testMedia.mockResolvedValueOnce({ media: [] })
    const out = await world.service.sendTest({
      deviceId: DEVICE,
      notification: TEXT,
      mediaKinds: ['image'],
      cameraDeviceId: CAMERA,
    })
    expect(out.media).toEqual([
      { kind: 'image', status: 'refused', reason: 'producer-unavailable' },
    ])
  })

  it('says trimmed per kind when the links did not fit the relay budget', async () => {
    world.testMedia.mockResolvedValueOnce({
      media: [
        {
          kind: 'image',
          status: 'produced',
          url: `https://hub.test/a/${'i'.repeat(3000)}`,
        },
        { kind: 'gif', status: 'refused', reason: 'clip-empty' },
      ],
    })
    const out = await world.service.sendTest({
      deviceId: DEVICE,
      notification: TEXT,
      mediaKinds: ['image', 'gif'],
      cameraDeviceId: CAMERA,
    })
    expect(out).toEqual({
      status: 'sent',
      trimmed: true,
      media: [
        { kind: 'image', status: 'refused', reason: 'trimmed' },
        { kind: 'gif', status: 'refused', reason: 'clip-empty' },
      ],
    })
    expect(sealed(0).att).toBeUndefined()
  })

  it('says not-sent for a produced kind when the push itself did not go out', async () => {
    world.owners.set(999, 'alice')
    const out = await world.service.sendTest({
      deviceId: 999,
      notification: TEXT,
      mediaKinds: ['image'],
      cameraDeviceId: CAMERA,
    })
    expect(out).toEqual({
      status: 'no-registration',
      media: [{ kind: 'image', status: 'refused', reason: 'not-sent' }],
    })
  })

  it('carries a produced live link as a live-grant attachment, like a rule notification', async () => {
    world.testMedia.mockResolvedValueOnce({
      media: [{ kind: 'live', status: 'produced', url: 'https://hub.test/live#g1' }],
    })
    const out = await world.service.sendSelfTest({
      caller: alice,
      deviceId: DEVICE,
      mediaKinds: ['live'],
      cameraDeviceId: CAMERA,
    })
    expect(out.media).toEqual([{ kind: 'live', status: 'attached' }])
    expect(sealed(0).att).toEqual(['LIVE_GRANT:https://hub.test/live#g1'])
  })

  it('names the owner as the audience on the self test and on the admin test', async () => {
    await world.service.sendSelfTest({
      caller: alice,
      deviceId: DEVICE,
      mediaKinds: ['image'],
      cameraDeviceId: CAMERA,
    })
    expect(world.testMedia).toHaveBeenLastCalledWith({
      cameraDeviceId: CAMERA,
      kinds: ['image'],
      audienceUserId: 'alice',
      liveUserId: 'alice',
    })
    await world.service.sendTest({
      deviceId: DEVICE,
      notification: TEXT,
      mediaKinds: ['image'],
      cameraDeviceId: CAMERA,
    })
    expect(world.testMedia).toHaveBeenLastCalledWith({
      cameraDeviceId: CAMERA,
      kinds: ['image'],
      audienceUserId: 'alice',
    })
  })

  it('passes the producer no-access through, per kind, and still sends the text', async () => {
    world.testMedia.mockResolvedValueOnce({
      media: [
        { kind: 'image', status: 'refused', reason: 'no-access' },
        { kind: 'video', status: 'refused', reason: 'no-access' },
      ],
    })
    const out = await world.service.sendSelfTest({
      caller: alice,
      deviceId: DEVICE,
      mediaKinds: ['image', 'video'],
      cameraDeviceId: CAMERA,
    })
    expect(out).toEqual({
      status: 'sent',
      trimmed: false,
      media: [
        { kind: 'image', status: 'refused', reason: 'no-access' },
        { kind: 'video', status: 'refused', reason: 'no-access' },
      ],
    })
    expect(sealed(0).att).toBeUndefined()
  })

  it('produces nothing for a caller the owner gate refuses', async () => {
    await expect(
      world.service.sendSelfTest({
        caller: bob,
        deviceId: DEVICE,
        mediaKinds: ['image'],
        cameraDeviceId: CAMERA,
      }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.not-owner' })
    expect(world.testMedia).not.toHaveBeenCalled()
  })

  it('the input schemas require the camera only when a kind is asked', () => {
    const base = { deviceId: DEVICE, notification: TEXT }
    expect(PersonalDeviceSendTestPushInputSchema.safeParse(base).success).toBe(true)
    expect(
      PersonalDeviceSendTestPushInputSchema.safeParse({
        ...base,
        mediaKinds: [],
      }).success,
    ).toBe(true)
    expect(
      PersonalDeviceSendTestPushInputSchema.safeParse({
        ...base,
        mediaKinds: ['image'],
      }).success,
    ).toBe(false)
    expect(
      PersonalDeviceSendSelfTestPushInputSchema.safeParse({
        deviceId: DEVICE,
        mediaKinds: ['gif'],
        cameraDeviceId: null,
      }).success,
    ).toBe(false)
    expect(
      PersonalDeviceSendSelfTestPushInputSchema.safeParse({
        deviceId: DEVICE,
        mediaKinds: ['live'],
        cameraDeviceId: CAMERA,
      }).success,
    ).toBe(true)
    expect(
      PersonalDeviceSendTestPushInputSchema.safeParse({
        ...base,
        mediaKinds: ['audio'],
        cameraDeviceId: CAMERA,
      }).success,
    ).toBe(false)
  })
})

describe('sendSelfTest as a group post (planning#1259)', () => {
  const member = (targetId: string) => ({ targetId })
  const group = (id: string, config: Record<string, unknown>) => ({
    id,
    name: `Group ${id}`,
    config,
  })
  const rows = [
    group('fam', {
      glyph: 'home',
      color: '#112233',
      members: [member(appTargetId(DEVICE))],
    }),
    group('others', { glyph: 'alarm', members: [member(appTargetId(999))] }),
    group('plain', { members: [member(appTargetId(DEVICE))] }),
  ]
  const groups: NonNullable<PersonalPushPorts['groups']> = {
    get: async (id) => rows.find((row) => row.id === id) ?? null,
  }
  let world: World
  beforeEach(async () => {
    world = await setup(groups)
    await world.service.registerPush(registerInput())
  })
  const plain = (index: number) =>
    openEnvelope(String(world.relay.send.mock.calls[index]?.[0].payload.e), key.privateKey)

  it('seals the face a real post of the group carries, with no asset reference', async () => {
    await world.service.sendSelfTest({
      caller: alice,
      deviceId: DEVICE,
      groupId: 'fam',
    })
    expect(plain(0)).toMatchObject({
      bn: 'Group fam',
      bi: 'glyph:home',
      bc: '#112233',
    })
    expect(plain(0)).not.toHaveProperty('sub')
  })

  it('an administrator may test a group this phone is not a member of; anyone else may not', async () => {
    world.owners.set(DEVICE, 'root')
    const admin = { userId: 'root', isAdmin: true }
    await world.service.sendSelfTest({
      caller: admin,
      deviceId: DEVICE,
      groupId: 'others',
    })
    expect(plain(0)).toMatchObject({ bn: 'Group others' })
    world.owners.set(DEVICE, 'alice')
    await expect(
      world.service.sendSelfTest({
        caller: alice,
        deviceId: DEVICE,
        groupId: 'others',
      }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.group-not-found' })
  })

  it('a refused ask spends no rate-limit token', async () => {
    await expect(
      world.service.sendSelfTest({
        caller: alice,
        deviceId: DEVICE,
        groupId: 'others',
      }),
    ).rejects.toMatchObject({ i18nCode: 'personal-device.group-not-found' })
    for (let n = 0; n < SELF_TEST_PUSH_BURST; n += 1) {
      expect((await world.service.sendSelfTest({ caller: alice, deviceId: DEVICE })).status).toBe(
        'sent',
      )
    }
  })

  it('refuses a group the caller cannot use, and a missing one, sending nothing', async () => {
    for (const groupId of ['others', 'nope']) {
      await expect(
        world.service.sendSelfTest({
          caller: alice,
          deviceId: DEVICE,
          groupId,
        }),
      ).rejects.toMatchObject({ i18nCode: 'personal-device.group-not-found' })
    }
    expect(world.relay.send).not.toHaveBeenCalled()
  })

  it('a group with no look sends the plain test', async () => {
    await world.service.sendSelfTest({
      caller: alice,
      deviceId: DEVICE,
      groupId: 'plain',
    })
    expect(plain(0)).not.toHaveProperty('bid')
  })

  it('without a groupId the payload is the plain test, as before', async () => {
    await world.service.sendSelfTest({ caller: alice, deviceId: DEVICE })
    expect(plain(0)).not.toHaveProperty('bid')
    expect(plain(0)).toMatchObject({
      tit: 'Dominevo',
      bdy: 'Test notification',
    })
  })
})

describe('typed actions or URL buttons (planning#1263)', () => {
  const snooze = {
    id: 'snooze-30',
    label: 'Snooze 30m',
    url: 'https://hub.test/nc-action/snooze-30',
    mode: 'background' as const,
    typed: { t: 'SNOOZE' as const, v: 30 },
  }
  const message = {
    body: 'Person',
    format: 'text' as const,
    priority: 3,
    deliveryRef: 'dlv_Aa0Bb1Cc2Dd3Ee4Ff5Gg6H',
    actions: [snooze],
  }
  const HUB_URL = 'https://hub.example.com:4443'

  interface Setup {
    hub?: string | null
    key?: string | null
    deliveryRef?: boolean
  }
  async function actFor(
    over: Setup,
  ): Promise<{ plain: ReturnType<typeof openEnvelope>; world: World }> {
    const world = await setup(undefined, {
      more: {
        store: new PushDeliveryStore(() => T0),
        baseUrl: async () => (over.hub === undefined ? HUB_URL : over.hub),
      },
      actions: { key: async () => (over.key === undefined ? newPushActionKey() : over.key) },
    })
    await world.service.registerPush(registerInput())
    const { deliveryRef: _unused, ...rest } = message
    await world.service.send(DEVICE, over.deliveryRef === false ? rest : message)
    const request = world.relay.send.mock.calls[0]?.[0]
    return { plain: openEnvelope(String(request?.payload.e), key.privateKey), world }
  }

  it('an app at the minimum with a hub, an owner, a key and a delivery id gets typed entries', async () => {
    const { plain, world } = await actFor({})
    expect(plain.act).toEqual([{ t: 'SNOOZE', v: 30 }, { t: 'DELETE' }])
    expect(plain.h).toBe(HUB_URL)
    expect(typeof plain.k).toBe('string')
    expect(logged(world)).not.toContain('sent as rule buttons')
  })

  it.each([
    ['no-hub-address', { hub: null }],
    ['no-hub-address', { hub: 'http://hub.example.com' }],
    ['no-key', { key: null }],
  ] as const)('%s: URL buttons and the logged reason', async (reason, over) => {
    const { plain, world } = await actFor(over)
    expect(plain.act).toEqual([expect.objectContaining({ t: 'RULE', c: 'snooze-30' })])
    expect(JSON.stringify(plain.act)).not.toContain('https://')
    expect(plain.h).toBeUndefined()
    expect(plain.k).toBeUndefined()
    const line = world.logger.info.mock.calls.find((c) => String(c[0]).includes('as rule buttons'))
    expect(line?.[1]).toMatchObject({ tags: { deviceId: DEVICE }, meta: { reason } })
  })

  it('no delivery id: URL buttons, nothing to address', async () => {
    const { plain } = await actFor({ deliveryRef: false })
    expect(plain.act).toEqual([expect.objectContaining({ t: 'RULE', c: 'snooze-30' })])
    expect(plain.k).toBeUndefined()
  })
})

describe('the extension credential (planning#1285)', () => {
  const TOKEN = 'eyJ.device.token-secret'

  function credentials(results: DeviceTokenMintResult[]) {
    const minted: { deviceId: number; ownerUserId: string; force: boolean }[] = []
    const revoked: number[] = []
    return {
      minted,
      revoked,
      port: {
        mint: async (input: { deviceId: number; ownerUserId: string; force: boolean }) => {
          minted.push(input)
          return results.shift() ?? { status: 'fresh' as const, expiresAt: T0 + 1 }
        },
        revoke: async (deviceId: number) => {
          revoked.push(deviceId)
          return 1
        },
      },
    }
  }

  it('registerPush returns the minted credential, for the caller, forced on a first registration', async () => {
    const creds = credentials([{ status: 'ok', token: TOKEN, expiresAt: T0 + 5 }])
    const world = await setup(undefined, { credentials: creds.port })
    expect(await world.service.registerPush(registerInput())).toEqual({
      ok: true,
      mediaBase: null,
      extensionCredential: { token: TOKEN, expiresAt: T0 + 5 },
    })
    expect(creds.minted).toEqual([{ deviceId: DEVICE, ownerUserId: 'alice', force: true }])
  })

  it('a re-registration on the same relay device asks without force and gets none while fresh', async () => {
    const creds = credentials([
      { status: 'ok', token: TOKEN, expiresAt: T0 + 5 },
      { status: 'fresh', expiresAt: T0 + 5 },
    ])
    const world = await setup(undefined, { credentials: creds.port })
    await world.service.registerPush(registerInput())
    expect(await world.service.registerPush(registerInput())).toEqual({ ok: true, mediaBase: null })
    expect(creds.minted[1]?.force).toBe(false)
  })

  it('an app that reports its slot empty gets a forced mint on a live, over-half-life credential', async () => {
    const creds = credentials([
      { status: 'ok', token: TOKEN, expiresAt: T0 + 5 },
      { status: 'ok', token: `${TOKEN}-2`, expiresAt: T0 + 9 },
    ])
    const world = await setup(undefined, { credentials: creds.port })
    await world.service.registerPush(registerInput())
    expect(
      await world.service.registerPush({ ...registerInput(), extensionCredential: 'missing' }),
    ).toEqual({
      ok: true,
      mediaBase: null,
      extensionCredential: { token: `${TOKEN}-2`, expiresAt: T0 + 9 },
    })
    expect(creds.minted[1]?.force).toBe(true)
  })

  it('a refusal or a throw never fails the registration, and the token never reaches a log', async () => {
    const world = await setup(undefined, {
      credentials: {
        mint: async () => ({ status: 'refused', reason: 'no-access' }),
        revoke: async () => 0,
      },
    })
    expect(await world.service.registerPush(registerInput())).toEqual({ ok: true, mediaBase: null })
    const throwing = await setup(undefined, {
      credentials: {
        mint: async () => {
          throw new Error('hub down')
        },
        revoke: async () => 0,
      },
    })
    expect(await throwing.service.registerPush(registerInput())).toEqual({
      ok: true,
      mediaBase: null,
    })
    const ok = credentials([{ status: 'ok', token: TOKEN, expiresAt: T0 + 5 }])
    const logging = await setup(undefined, { credentials: ok.port })
    await logging.service.registerPush(registerInput())
    expect(logged(logging)).not.toContain(TOKEN)
    for (const call of world.logger.warn.mock.calls) {
      expect(call[1]).toMatchObject({ tags: { deviceId: DEVICE } })
    }
  })

  it('unregisterPush and the removal hook end the credential, even with no push row', async () => {
    const creds = credentials([])
    const world = await setup(undefined, { credentials: creds.port })
    await world.service.revokeForRemoval(DEVICE)
    expect(creds.revoked).toEqual([DEVICE])
    await world.service.registerPush(registerInput())
    await world.service.unregisterPush({ caller: alice, deviceId: DEVICE })
    expect(creds.revoked).toEqual([DEVICE, DEVICE])
  })
})

describe('registerPush mediaBase (planning#1285)', () => {
  const withBase = (baseUrl: () => Promise<string | null>) =>
    setup(undefined, { more: { store: new PushDeliveryStore(() => T0), baseUrl } })

  it('answers the https public endpoint', async () => {
    const world = await withBase(async () => 'https://hub.example.com:4443')
    expect(await world.service.registerPush(registerInput())).toEqual({
      ok: true,
      mediaBase: 'https://hub.example.com:4443',
    })
  })

  it('answers null for an http-only public endpoint', async () => {
    const world = await withBase(async () => 'http://192.0.2.10:4443')
    expect(await world.service.registerPush(registerInput())).toEqual({
      ok: true,
      mediaBase: null,
    })
  })

  it('answers null when no public endpoint resolves', async () => {
    const world = await withBase(async () => null)
    expect(await world.service.registerPush(registerInput())).toEqual({
      ok: true,
      mediaBase: null,
    })
  })

  it('a failed read of the addresses answers null, warns with the deviceId and still registers', async () => {
    const world = await withBase(async () => {
      throw new Error('local-network down')
    })
    expect(await world.service.registerPush(registerInput())).toEqual({
      ok: true,
      mediaBase: null,
    })
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('unreadable'),
      expect.objectContaining({ tags: { deviceId: DEVICE } }),
    )
  })
})

describe('asleep on a camera push (planning#1282 P4)', () => {
  const message = { body: 'Motion', format: 'text' as const, priority: 3, deviceId: 12 }

  async function sealed(world: World): Promise<Record<string, unknown>> {
    const request = world.relay.send.mock.calls[0]?.[0]
    return openEnvelope(request?.payload.e ?? '', key.privateKey)
  }

  it('carries asleep when the camera port answers, true and false alike', async () => {
    for (const asleep of [true, false]) {
      const world = await setup(undefined, { cameraAsleep: async () => asleep })
      await world.service.registerPush(registerInput())
      await world.service.send(DEVICE, message)
      expect(await sealed(world)).toMatchObject({ asleep })
    }
  })

  it('asks about the camera the notification is about, not the phone', async () => {
    const asked: number[] = []
    const world = await setup(undefined, {
      cameraAsleep: async (id) => {
        asked.push(id)
        return true
      },
    })
    await world.service.registerPush(registerInput())
    await world.service.send(DEVICE, message)
    expect(asked).toEqual([12])
  })

  it('sends no asleep for a notification with no camera, or when the port does not know', async () => {
    const world = await setup(undefined, { cameraAsleep: async () => undefined })
    await world.service.registerPush(registerInput())
    await world.service.send(DEVICE, message)
    expect(await sealed(world)).not.toHaveProperty('asleep')
    const other = await setup(undefined, { cameraAsleep: async () => true })
    await other.service.registerPush(registerInput())
    await other.service.send(DEVICE, { body: 'System', format: 'text', priority: 3 })
    expect(await sealed(other)).not.toHaveProperty('asleep')
  })

  it('goes without asleep, and says so against the camera, when the read fails', async () => {
    const world = await setup(undefined, {
      cameraAsleep: async () => {
        throw new Error('aggregate unavailable')
      },
    })
    await world.service.registerPush(registerInput())
    expect(await world.service.send(DEVICE, message)).toEqual({ status: 'sent', trimmed: false })
    expect(await sealed(world)).not.toHaveProperty('asleep')
    expect(world.logger.info).toHaveBeenCalledWith(
      expect.stringContaining('sleep state is unknown'),
      expect.objectContaining({ tags: { deviceId: 12 } }),
    )
  })

  it('stops waiting after the bound, sends without asleep and logs the timeout against the camera', async () => {
    vi.useFakeTimers()
    try {
      const world = await setup(undefined, { cameraAsleep: () => new Promise<boolean>(() => {}) })
      await world.service.registerPush(registerInput())
      const sending = world.service.send(DEVICE, message)
      await vi.advanceTimersByTimeAsync(CAMERA_ASLEEP_READ_MS)
      expect(await sending).toEqual({ status: 'sent', trimmed: false })
      expect(await sealed(world)).not.toHaveProperty('asleep')
      expect(world.logger.info).toHaveBeenCalledWith(
        expect.stringContaining('sleep state is unknown'),
        expect.objectContaining({
          tags: { deviceId: 12 },
          meta: expect.objectContaining({ reason: 'timeout' }),
        }),
      )
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the walkie tokens (planning#1305)', () => {
  const WATCH = { voipToken: 'wv'.repeat(32), publicKeyJwk: key.jwk, keyFingerprint: 'fp-watch' }

  it('registerPush keeps the call token and the watch token + key, in the keychain, never logged', async () => {
    const world = await setup()
    await world.service.registerPush({
      ...registerInput(),
      voipToken: 'pt'.repeat(32),
      watch: WATCH,
    })
    const row = await world.store.getResolved(DEVICE)
    expect(row?.body.voipToken).toBe('pt'.repeat(32))
    expect(row?.body.watchVoipToken).toBe(WATCH.voipToken)
    expect(row?.body.watchKeyFingerprint).toBe('fp-watch')
    expect(logged(world)).not.toContain('pt'.repeat(32))
    expect(logged(world)).not.toContain(WATCH.voipToken)
  })

  it('updatePush sets, keeps and withdraws them on null', async () => {
    const world = await setup()
    await world.service.registerPush(registerInput())
    const base = { caller: alice, deviceId: DEVICE, installationId: INSTALLATION }
    await world.service.updatePush({ ...base, voipToken: 'aa'.repeat(32), watch: WATCH })
    await world.service.updatePush({ ...base, apnsToken: 'bb'.repeat(32) })
    const kept = await world.store.getResolved(DEVICE)
    expect(kept?.body.voipToken).toBe('aa'.repeat(32))
    expect(kept?.body.watchVoipToken).toBe(WATCH.voipToken)
    await world.service.updatePush({ ...base, voipToken: null, watch: null })
    const gone = await world.store.getResolved(DEVICE)
    expect(gone?.body.voipToken).toBeUndefined()
    expect(gone?.body.watchVoipToken).toBeUndefined()
    expect(gone?.body.watchPublicKeyJwk).toBeUndefined()
  })

  it('a watch key that cannot seal is refused', async () => {
    const world = await setup()
    await expect(
      world.service.registerPush({
        ...registerInput(),
        watch: { ...WATCH, publicKeyJwk: '{"kty":"oct"}' },
      }),
    ).rejects.toThrow()
  })

  it('walkieTokenLost drops only the named token: watch-voip takes its key, voip is the call token', async () => {
    const world = await setup()
    await world.service.registerPush({
      ...registerInput(),
      voipToken: 'pt'.repeat(32),
      watch: WATCH,
    })
    await world.service.walkieTokenLost(DEVICE, 'watch-voip')
    const afterWatch = await world.store.getResolved(DEVICE)
    expect(afterWatch?.body.watchVoipToken).toBeUndefined()
    expect(afterWatch?.body.watchPublicKeyJwk).toBeUndefined()
    expect(afterWatch?.body.voipToken).toBe('pt'.repeat(32))
    await world.service.walkieTokenLost(DEVICE, 'voip')
    const afterVoip = await world.store.getResolved(DEVICE)
    expect(afterVoip?.body.voipToken).toBeUndefined()
    expect(afterVoip?.body.state).toBe('active')
  })

  it('a client that still sends pttToken (null) is not rejected: the field is ignored', () => {
    const parsed = PersonalDeviceUpdatePushInputSchema.parse({
      deviceId: DEVICE,
      installationId: INSTALLATION,
      pttToken: null,
    })
    expect('pttToken' in parsed).toBe(false)
  })
})
