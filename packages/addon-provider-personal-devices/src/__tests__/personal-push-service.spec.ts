import { type CapCaller, makeInMemoryRecords } from '@dominevo/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PersonalPushService, type PushChange } from '../push/personal-push-service.js'
import { personalDevicePushRecordKinds } from '../push/push-record-kinds.js'
import { PushRegistrationStore } from '../push/push-registration-store.js'
import type { RelayClient, RelaySendOutcome } from '../push/relay-client.js'
import { buildPersonalDeviceRemovalHook } from '../removal-hook.js'
import { openEnvelope, phoneKey, spyLogger } from './push-test-support.js'

const alice: CapCaller = { userId: 'alice', isAdmin: false }
const bob: CapCaller = { userId: 'bob', isAdmin: false }
const DEVICE = 31
const INSTALLATION = 'install-1'
const CREDENTIAL = `rdc_${'c'.repeat(43)}`
const NEW_CREDENTIAL = `rdc_${'d'.repeat(43)}`
const RELAY = 'https://relay.example.com'
const T0 = 1_800_000_000_000

const key = phoneKey()

function registerInput(
  overrides: Partial<{
    relayDeviceId: string
    sendCredential: string
    baseUrl: string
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
      baseUrl: overrides.baseUrl ?? RELAY,
      relayDeviceId: overrides.relayDeviceId ?? 'relay-dev-1',
      sendCredential: overrides.sendCredential ?? CREDENTIAL,
    },
  }
}

async function setup() {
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
  const devices = new Map<number, string>([[DEVICE, INSTALLATION]])
  const service = new PersonalPushService({
    logger,
    store,
    relay,
    device: (id) => {
      const installationId = devices.get(id)
      return installationId === undefined ? null : { deviceId: id, installationId }
    },
    ownerOf: async (id) => owners.get(id) ?? null,
    emit: (change) => events.push(change),
    now: () => T0,
  })
  return { memory, store, logger, events, calls, relay, service, owners, devices }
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
    expect(await world.service.registerPush(registerInput())).toEqual({ ok: true })
    const row = await world.store.getResolved(DEVICE)
    expect(row?.sendCredential).toBe(CREDENTIAL)
    expect(row?.body).toMatchObject({
      state: 'active',
      relayDeviceId: 'relay-dev-1',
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
      'a plain http relay',
      registerInput({ baseUrl: 'http://relay.example.com' }),
      'personal-device.push-relay-invalid',
    ],
    [
      'a loopback relay',
      registerInput({ baseUrl: 'https://127.0.0.1' }),
      'personal-device.push-relay-invalid',
    ],
    [
      'a local-name relay',
      registerInput({ baseUrl: 'https://nas.local' }),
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
      registerInput({ relayDeviceId: 'relay-dev-2', sendCredential: NEW_CREDENTIAL }),
    )
    expect(world.relay.revoke).toHaveBeenCalledTimes(1)
    expect(world.relay.revoke).toHaveBeenCalledWith({
      baseUrl: RELAY,
      relayDeviceId: 'relay-dev-1',
      credential: CREDENTIAL,
    })
    expect((await world.store.getResolved(DEVICE))?.sendCredential).toBe(NEW_CREDENTIAL)
  })

  it('keeps the new registration when the replaced device cannot be revoked, and logs it', async () => {
    await world.service.registerPush(registerInput())
    world.relay.revoke.mockRejectedValueOnce(new Error('ETIMEDOUT'))
    await world.service.registerPush(
      registerInput({ relayDeviceId: 'relay-dev-2', sendCredential: NEW_CREDENTIAL }),
    )
    expect((await world.store.get(DEVICE))?.relayDeviceId).toBe('relay-dev-2')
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
    expect(openEnvelope(sent?.payload.e ?? '', next.privateKey)).toEqual({ bdy: 'hi' })
    expect(() => openEnvelope(sent?.payload.e ?? '', key.privateKey)).toThrow()
  })

  it('reactivates a lost registration the phone has just proved again', async () => {
    world.relay.send.mockResolvedValueOnce({ kind: 'gone' })
    await world.service.send(DEVICE, { body: 'hi', format: 'text', priority: 3 })
    expect((await world.store.get(DEVICE))?.state).toBe('lost')
    await world.service.updatePush({
      caller: alice,
      deviceId: DEVICE,
      installationId: INSTALLATION,
      apnsToken: 'cd'.repeat(32),
    })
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
      tit: 'Gate',
      bdy: 'Motion',
    })
    expect(JSON.stringify(request?.payload)).not.toContain('Motion')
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
    const hook = buildPersonalDeviceRemovalHook(world.logger, world.service)
    const removed = {
      deviceId: DEVICE,
      deletedAt: T0,
      providerAddonId: 'provider-personal-devices',
    }
    const result = await hook.onDeviceRemoved(removed)
    expect(result.counts['push-registrations']).toBe(1)
    expect(world.relay.revoke).toHaveBeenCalledWith({
      baseUrl: RELAY,
      relayDeviceId: 'relay-dev-1',
      credential: CREDENTIAL,
    })
    expect(await world.store.get(DEVICE)).toBeNull()
  })

  it('throws on a network error so the tombstone reconcile retries, naming the device', async () => {
    const world = await setup()
    await world.service.registerPush(registerInput())
    world.relay.revoke.mockRejectedValueOnce(new Error('ECONNRESET'))
    const hook = buildPersonalDeviceRemovalHook(world.logger, world.service)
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
