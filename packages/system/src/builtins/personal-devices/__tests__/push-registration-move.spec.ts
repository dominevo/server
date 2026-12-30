/**
 * Moving a push registration from a duplicate phone record onto the survivor (planning#1301): the
 * survivor holds a working registration before the duplicate is removed, and the removal hook never
 * revokes the relay device the survivor now uses.
 */
import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { PersonalPushService, type PushChange } from '../push/personal-push-service.js'
import {
  personalDevicePushRecordKinds,
  type PushRegistrationBody,
} from '../push/push-record-kinds.js'
import { PushRegistrationStore } from '../push/push-registration-store.js'
import type { RelayClient } from '../push/relay-client.js'
import { spyLogger } from './push-test-support.js'

const FROM = 31
const TO = 32
const T0 = 1_800_000_000_000
const RELAY_A = '11111111-1111-4111-8111-111111111111'
const RELAY_B = '22222222-2222-4222-8222-222222222222'
const CRED_A = `rdc_${'a'.repeat(43)}`
const CRED_B = `rdc_${'b'.repeat(43)}`

function body(
  relayDeviceId: string,
  sendCredential: string,
  updatedAt: number,
  state: PushRegistrationBody['state'] = 'active',
): PushRegistrationBody {
  return {
    installationId: 'install-1',
    platform: 'ios' as const,
    appId: 'app.dominevo.viewer',
    environment: 'production' as const,
    relayDeviceId,
    sendCredential,
    publicKeyJwk: '{}',
    keyFingerprint: `fp-${relayDeviceId.slice(0, 2)}`,
    apnsToken: 'ab'.repeat(32),
    voipToken: 'voip-token',
    state,
    registeredAt: T0,
    updatedAt,
  }
}

async function setup() {
  const memory = makeInMemoryRecords('provider-personal-devices', { now: () => T0 })
  await memory.records.declare(personalDevicePushRecordKinds)
  const store = PushRegistrationStore.of(memory.records)
  const events: PushChange[] = []
  const relay = {
    send: vi.fn<RelayClient['send']>(async () => ({ kind: 'sent' as const })),
    revoke: vi.fn<RelayClient['revoke']>(async () => 'revoked' as const),
  }
  const service = new PersonalPushService({
    logger: spyLogger(),
    store,
    relay,
    relayBaseUrl: 'https://relay.example.com',
    hubId: async () => 'hub',
    device: (id) => ({ deviceId: id, installationId: 'install-1', appVersion: '' }),
    ownerOf: async () => 'alice',
    ownerIsAdmin: async () => false,
    emit: (change) => events.push(change),
    now: () => T0 + 10,
  })
  return { store, relay, service, events }
}

describe('moving a push registration onto the survivor', () => {
  it('copies the duplicate row, credential included, and keeps it until the move is finished', async () => {
    const w = await setup()
    await w.store.put(FROM, body(RELAY_A, CRED_A, T0 + 5))
    expect(await w.service.moveRegistration(FROM, TO)).toBe('moved')
    const moved = await w.store.getResolved(TO)
    expect(moved?.sendCredential).toBe(CRED_A)
    expect(moved?.body).toMatchObject({ relayDeviceId: RELAY_A, voipToken: 'voip-token' })
    expect(await w.store.get(FROM)).not.toBeNull()
    expect(w.relay.revoke).not.toHaveBeenCalled()
  })

  it('finishing drops the duplicate row WITHOUT revoking the relay device the survivor now uses', async () => {
    const w = await setup()
    await w.store.put(FROM, body(RELAY_A, CRED_A, T0 + 5))
    await w.service.moveRegistration(FROM, TO)
    await w.service.finishMove(FROM, TO)
    expect(await w.store.get(FROM)).toBeNull()
    expect((await w.store.getResolved(TO))?.sendCredential).toBe(CRED_A)
    expect(w.relay.revoke).not.toHaveBeenCalled()
    expect(w.events).toContainEqual({ deviceId: FROM, change: 'revoked', reason: 'merged' })
    // The removal hook that follows finds nothing to revoke.
    expect(await w.service.revokeForRemoval(FROM)).toBe(0)
    expect(w.relay.revoke).not.toHaveBeenCalled()
  })

  it('a removal in the window between the move and its finish revokes nothing the survivor uses', async () => {
    const w = await setup()
    await w.store.put(FROM, body(RELAY_A, CRED_A, T0 + 5))
    await w.service.moveRegistration(FROM, TO)
    expect(await w.service.revokeForRemoval(FROM)).toBe(1)
    expect(w.relay.revoke).not.toHaveBeenCalled()
    expect(await w.store.get(FROM)).toBeNull()
    expect((await w.store.getResolved(TO))?.sendCredential).toBe(CRED_A)
    // The survivor's own removal, with nobody else holding the relay device, still revokes it.
    expect(await w.service.revokeForRemoval(TO)).toBe(1)
    expect(w.relay.revoke).toHaveBeenCalledTimes(1)
  })

  it('an interrupted move is completed by the next one', async () => {
    const w = await setup()
    await w.store.put(FROM, body(RELAY_A, CRED_A, T0 + 5))
    await w.service.moveRegistration(FROM, TO)
    expect(await w.service.moveRegistration(FROM, TO)).toBe('already-moved')
    await w.service.finishMove(FROM, TO)
    await w.service.finishMove(FROM, TO)
    expect(await w.store.get(FROM)).toBeNull()
  })

  it('revokes the survivor older relay device with its own credential when the duplicate row is newer', async () => {
    const w = await setup()
    await w.store.put(TO, body(RELAY_B, CRED_B, T0 + 1))
    await w.store.put(FROM, body(RELAY_A, CRED_A, T0 + 5))
    expect(await w.service.moveRegistration(FROM, TO)).toBe('moved')
    expect(w.relay.revoke).toHaveBeenCalledTimes(1)
    expect(w.relay.revoke.mock.calls[0]?.[0]).toMatchObject({
      relayDeviceId: RELAY_B,
      credential: CRED_B,
    })
    expect((await w.store.getResolved(TO))?.body.relayDeviceId).toBe(RELAY_A)
  })

  it('keeps the survivor row when it is the newer one, and leaves the duplicate to the removal hook', async () => {
    const w = await setup()
    await w.store.put(TO, body(RELAY_B, CRED_B, T0 + 9))
    await w.store.put(FROM, body(RELAY_A, CRED_A, T0 + 5))
    expect(await w.service.moveRegistration(FROM, TO)).toBe('kept-survivor')
    await w.service.finishMove(FROM, TO)
    expect(await w.store.get(FROM)).not.toBeNull()
    expect(await w.service.revokeForRemoval(FROM)).toBe(1)
    expect(w.relay.revoke.mock.calls[0]?.[0]).toMatchObject({ relayDeviceId: RELAY_A })
    expect((await w.store.getResolved(TO))?.body.relayDeviceId).toBe(RELAY_B)
  })

  it('a lost survivor row never wins over a working duplicate one', async () => {
    const w = await setup()
    await w.store.put(TO, body(RELAY_B, CRED_B, T0 + 9, 'lost'))
    await w.store.put(FROM, body(RELAY_A, CRED_A, T0 + 5))
    expect(await w.service.moveRegistration(FROM, TO)).toBe('moved')
    expect((await w.store.getResolved(TO))?.body).toMatchObject({
      relayDeviceId: RELAY_A,
      state: 'active',
    })
  })

  it('says none when the duplicate has no registration', async () => {
    const w = await setup()
    expect(await w.service.moveRegistration(FROM, TO)).toBe('none')
  })
})
