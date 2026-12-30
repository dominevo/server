/** Keep in front (planning#1636): which pushes a held notification makes quiet, and which it never may. */
import {
  makeInMemoryRecords,
  type NotificationCategory,
  type PersonalDeviceRegisterPushInputSchema,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import { PersonalPushService } from '../push/personal-push-service.js'
import type { CanonicalNotification } from '../push/push-payload.js'
import { personalDevicePushRecordKinds } from '../push/push-record-kinds.js'
import { PushRegistrationStore } from '../push/push-registration-store.js'
import type { RelayClient, RelaySendOutcome } from '../push/relay-client.js'
import { phoneKey, spyLogger } from './push-test-support.js'

const PHONE = 31
const WATCHLESS_PHONE = 32
const DOORBELL = 7
const GARDEN = 8
const T0 = 1_800_000_000_000
const MINUTE_MS = 60_000
const QUIET_LINE = 'personal device push made quiet: another notification is kept in front'

type Level = 'passive' | 'active' | 'time-sensitive'
type SentPush = Parameters<RelayClient['send']>[0]
type RegisterInput = z.input<typeof PersonalDeviceRegisterPushInputSchema>

const key = phoneKey()

function registration(
  deviceId: number,
): RegisterInput & { caller: { userId: string; isAdmin: boolean } } {
  return {
    caller: { userId: 'alice', isAdmin: false },
    deviceId,
    installationId: `install-${deviceId}`,
    platform: 'ios',
    appId: 'app.example.viewer',
    environment: 'production',
    apnsToken: 'ab'.repeat(32),
    publicKeyJwk: key.jwk,
    keyFingerprint: 'fingerprint-1',
    relay: {
      relayDeviceId: `11111111-1111-4111-8111-1111111111${deviceId}`,
      sendCredential: `rdc_${String(deviceId).repeat(22).slice(0, 43)}`,
    },
  }
}

async function phones() {
  const memory = makeInMemoryRecords('provider-personal-devices', { now: () => T0 })
  await memory.records.declare(personalDevicePushRecordKinds)
  const clock = { now: T0 }
  const answer: { next: RelaySendOutcome } = { next: { kind: 'sent' } }
  const send = vi.fn<RelayClient['send']>(async () => answer.next)
  const logger = spyLogger()
  const open = () =>
    new PersonalPushService({
      testMedia: async () => ({ media: [] }),
      logger,
      store: PushRegistrationStore.of(memory.records),
      relay: { send, revoke: async () => 'revoked' as const },
      relayBaseUrl: 'https://relay.example.com',
      hubId: async () => '5b0c2f0e-9a1c-4f55-8e0a-3d1f6a7b9c10',
      device: (deviceId) => ({
        deviceId,
        installationId: `install-${deviceId}`,
        appVersion: '0.1.83',
      }),
      ownerOf: async () => 'alice',
      ownerIsAdmin: async () => false,
      emit: () => undefined,
      now: () => clock.now,
    })
  const first = open()
  await first.registerPush(registration(PHONE))
  await first.registerPush(registration(WATCHLESS_PHONE))
  const current = { service: first }
  const push = async (notification: CanonicalNotification, phone = PHONE): Promise<SentPush> => {
    await current.service.send(phone, notification)
    const sent = send.mock.lastCall?.[0]
    if (sent === undefined) throw new Error('nothing was sent')
    return sent
  }
  const level = async (notification: CanonicalNotification, phone = PHONE): Promise<Level> =>
    levelOf(await push(notification, phone))
  return {
    clock,
    answer,
    logger,
    push,
    level,
    restart: () => {
      current.service = open()
    },
  }
}

function levelOf(sent: SentPush): Level {
  const level = sent.payload.aps['interruption-level']
  if (level === 'passive' || level === 'active' || level === 'time-sensitive') return level
  throw new Error(`no level: ${String(level)}`)
}

function said(
  ruleId: string,
  deviceId: number,
  category: NotificationCategory,
  over: Partial<CanonicalNotification> = {},
): CanonicalNotification {
  return {
    body: 'b',
    format: 'text',
    priority: 3,
    category,
    deviceId,
    metadata: { ruleId, eventKind: 'device-event' },
    ...over,
  }
}

const ring = (minutes = 2, over: Partial<CanonicalNotification> = {}) =>
  said('doorbell', DOORBELL, 'home', { keepInFront: { minutes }, ...over })
const person = (over: Partial<CanonicalNotification> = {}) =>
  said('garden', GARDEN, 'detections', {
    metadata: { ruleId: 'garden', eventKind: 'detection' },
    eventId: 'e-1',
    ...over,
  })

describe('while a notification is kept in front', () => {
  it('the others reach the same phone quietly, and none is dropped or delayed', async () => {
    const { level, push } = await phones()
    expect(await level(ring())).toBe('active')
    const quiet = await push(person({ sound: 'default' }))
    expect(levelOf(quiet)).toBe('passive')
    expect(quiet.payload.aps).not.toHaveProperty('sound')
    // 5 lets the push service wait for a good moment.
    expect(quiet.priority).toBe(10)
  })

  it('ends after its minutes, not before', async () => {
    const { level, clock } = await phones()
    await level(ring(2))
    clock.now = T0 + 2 * MINUTE_MS - 1
    expect(await level(person())).toBe('passive')
    clock.now = T0 + 2 * MINUTE_MS
    expect(await level(person())).toBe('active')
  })

  it('holds one phone, never the other phone of the same person', async () => {
    const { level } = await phones()
    await level(ring())
    expect(await level(person(), WATCHLESS_PHONE)).toBe('active')
  })

  it('without it nothing changes', async () => {
    const { level } = await phones()
    await level(said('doorbell', DOORBELL, 'home'))
    expect(await level(person())).toBe('active')
  })

  it('logs each one it made quiet, once, with its rule and the reason', async () => {
    const { level, logger } = await phones()
    await level(ring())
    await level(person())
    const lines = logger.info.mock.calls.filter(([message]) => message === QUIET_LINE)
    expect(lines).toEqual([
      [
        QUIET_LINE,
        {
          tags: { deviceId: GARDEN },
          meta: {
            phoneDeviceId: PHONE,
            ruleId: 'garden',
            heldRuleId: 'doorbell',
            leftMs: 2 * MINUTE_MS,
          },
        },
      ],
    ])
  })

  it.each([undefined, 0])('logs one about no device (%s) under the phone', async (deviceId) => {
    const { level, logger } = await phones()
    await level(ring())
    await level(person({ deviceId }))
    const line = logger.info.mock.calls.find(([message]) => message === QUIET_LINE)
    expect(line?.[1]).toMatchObject({ tags: { deviceId: PHONE }, meta: { phoneDeviceId: PHONE } })
  })

  it('is forgotten by a restart', async () => {
    const { level, restart } = await phones()
    await level(ring())
    restart()
    expect(await level(person())).toBe('active')
  })
})

describe('what is never made quiet', () => {
  const always: readonly (readonly [string, CanonicalNotification, Level])[] = [
    ['an alarm', person({ category: 'alarm' }), 'active'],
    ['a danger (smoke, water, gas)', person({ safety: true }), 'active'],
    ['priority 4', person({ priority: 4 }), 'time-sensitive'],
    ['priority 5', person({ priority: 5 }), 'time-sensitive'],
    [
      'a call: it comes without a category or a rule',
      { body: 'b', format: 'text', priority: 3, tag: 'call' },
      'active',
    ],
  ]
  it.each(always)('%s', async (_name, notification, expected) => {
    const { level } = await phones()
    await level(ring())
    expect(await level(notification)).toBe(expected)
    // It does not end the hold either.
    expect(await level(person())).toBe('passive')
  })

  it('an update of the held notification: the same rule on the same device', async () => {
    const { level } = await phones()
    await level(ring())
    expect(await level(said('doorbell', DOORBELL, 'home'))).toBe('active')
    expect(await level(said('doorbell', GARDEN, 'home'))).toBe('passive')
  })

  it('an update of the held notification: the same delivery', async () => {
    const { level } = await phones()
    const deliveryRef = `dlv_${'a'.repeat(22)}`
    await level(person({ keepInFront: { minutes: 2 }, eventId: undefined, deliveryRef }))
    expect(await level(person({ eventId: undefined, deliveryRef }))).toBe('active')
    expect(await level(person({ eventId: undefined }))).toBe('passive')
  })

  it('another one that is kept in front: it takes over', async () => {
    const { level, clock } = await phones()
    await level(ring(2))
    clock.now = T0 + MINUTE_MS
    expect(await level(person({ keepInFront: { minutes: 5 } }))).toBe('active')
    // The first one is an ordinary notification now, and the new minutes count.
    expect(await level(said('doorbell', DOORBELL, 'home'))).toBe('passive')
    clock.now = T0 + 4 * MINUTE_MS
    expect(await level(said('other', GARDEN, 'home'))).toBe('passive')
  })
})

describe('what opens no hold', () => {
  it('a notification that did not reach the phone; the one before it stays held', async () => {
    const { push, level, answer } = await phones()
    answer.next = { kind: 'rate-limited', retryAfter: 1 }
    await push(ring())
    answer.next = { kind: 'sent' }
    expect(await level(person())).toBe('active')

    await level(ring(5))
    answer.next = { kind: 'rate-limited', retryAfter: 1 }
    await push(person({ keepInFront: { minutes: 1 } }))
    answer.next = { kind: 'sent' }
    expect(await level(said('doorbell', DOORBELL, 'home'))).toBe('active')
    expect(await level(person())).toBe('passive')
  })

  it('a quiet one: with priority 1 or 2 it is not in front itself', async () => {
    const { push, level } = await phones()
    const quiet = await push(ring(2, { priority: 2 }))
    expect(levelOf(quiet)).toBe('passive')
    expect(quiet.priority).toBe(5)
    expect(await level(person())).toBe('active')
  })
})
