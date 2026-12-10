import { DOORBELL_CALL_RING_MS, type DoorbellCallEntry, makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { CallPushSender, type CallTransport } from '../call/call-push-sender.js'
import { type CallPhone, DoorbellCallService } from '../call/doorbell-call-service.js'
import type { DoorbellCallSettingRead } from '../call/doorbell-call-settings.js'
import type { PushSendResult } from '../push/personal-push-service.js'
import type { CanonicalNotification } from '../push/push-payload.js'
import { personalDevicePushRecordKinds } from '../push/push-record-kinds.js'
import { PushRegistrationStore } from '../push/push-registration-store.js'
import type { RelaySendOutcome } from '../push/relay-client.js'
import { openEnvelope, phoneKey, spyLogger } from './push-test-support.js'

const DOORBELL = 700
const CAMERA = 615
const ALICE_PHONE = 31
const ALICE_TABLET = 32
const BOB_PHONE = 41
const HUB_ID = '5b0c2f0e-9a1c-4f55-8e0a-3d1f6a7b9c10'
const T0 = 1_800_000_000_000
const key = phoneKey()

const PHONES: readonly CallPhone[] = [
  { deviceId: ALICE_PHONE, userId: 'alice', name: 'Alice phone' },
  { deviceId: ALICE_TABLET, userId: 'alice', name: 'Alice tablet' },
  { deviceId: BOB_PHONE, userId: 'bob', name: 'Bob phone' },
]

interface Timer {
  readonly at: number
  readonly run: () => Promise<void>
  cancelled: boolean
}

interface SentRing {
  readonly phone: number
  readonly ring: Record<string, unknown>
  readonly n: string
  readonly f: string
  readonly expiration: number
}

interface Options {
  readonly entries?: readonly DoorbellCallEntry[]
  readonly setting?: DoorbellCallSettingRead
  /** Phones registered WITHOUT a call token. */
  readonly noCallToken?: readonly number[]
  readonly relay?: (phone: number) => RelaySendOutcome
  readonly liveUrl?: string | null
}

async function setup(options: Options = {}) {
  const memory = makeInMemoryRecords('provider-personal-devices', {
    now: () => T0,
  })
  await memory.records.declare(personalDevicePushRecordKinds)
  const store = PushRegistrationStore.of(memory.records)
  for (const phone of PHONES) {
    await store.put(phone.deviceId, {
      installationId: `install-${phone.deviceId}`,
      platform: 'ios',
      appId: 'app.dominevo.viewer',
      environment: 'production',
      relayDeviceId: `11111111-1111-4111-8111-1111111111${phone.deviceId}`,
      sendCredential: `rdc_${String(phone.deviceId).repeat(21)}c`,
      publicKeyJwk: key.jwk,
      keyFingerprint: `fp-${phone.deviceId}`,
      apnsToken: 'ab'.repeat(32),
      ...(options.noCallToken?.includes(phone.deviceId) === true
        ? {}
        : { voipToken: 'cd'.repeat(32) }),
      state: 'active',
      registeredAt: T0,
      updatedAt: T0,
    })
  }
  const logger = spyLogger()
  const rings: SentRing[] = []
  const notifications: {
    phone: number
    notification: CanonicalNotification
  }[] = []
  const lost: number[] = []
  const clock = { now: T0 }
  const timers: Timer[] = []
  const credentialOwner = new Map(
    PHONES.map((phone) => [`rdc_${String(phone.deviceId).repeat(21)}c`, phone.deviceId]),
  )
  const transport: CallTransport = {
    send: async (request) => {
      const phone = credentialOwner.get(request.credential) ?? -1
      const outcome = options.relay?.(phone) ?? { kind: 'sent' }
      if (outcome.kind === 'sent') {
        const opened = openEnvelope(request.payload.e, key.privateKey)
        rings.push({
          phone,
          ring: Object(opened.ring),
          n: request.payload.n,
          f: request.payload.f,
          expiration: request.expiration,
        })
      }
      return outcome
    },
  }
  const sender = new CallPushSender({
    logger,
    store,
    transports: { ios: transport },
    pushLost: async (deviceId) => {
      lost.push(deviceId)
    },
  })
  let callSeq = 0
  const service = new DoorbellCallService({
    logger,
    setting: () =>
      options.setting ?? {
        kind: 'set',
        setting: {
          cameraId: CAMERA,
          entries: [...(options.entries ?? [{ recipient: 'user:alice', mode: 'call' }])],
        },
      },
    phones: () => PHONES,
    hubId: async () => HUB_ID,
    cameraName: async () => 'Front door',
    liveUrl: async () => options.liveUrl ?? null,
    sendCall: (phone, ring) => sender.send(phone, ring),
    notify: async (phone, notification): Promise<PushSendResult> => {
      notifications.push({ phone, notification })
      return { status: 'sent', trimmed: false }
    },
    schedule: (ms, run) => {
      const timer: Timer = { at: clock.now + ms, run, cancelled: false }
      timers.push(timer)
      return () => {
        timer.cancelled = true
      }
    },
    now: () => clock.now,
    newCallId: () => `call-${++callSeq}`,
  })
  /** Move the clock and fire what came due. */
  async function advance(ms: number): Promise<void> {
    clock.now += ms
    for (const timer of [...timers]) {
      if (!timer.cancelled && timer.at <= clock.now) {
        timer.cancelled = true
        await timer.run()
      }
    }
  }
  const liveTimers = (): Timer[] => timers.filter((timer) => !timer.cancelled)
  return {
    service,
    logger,
    rings,
    notifications,
    lost,
    clock,
    advance,
    liveTimers,
  }
}

type World = Awaited<ReturnType<typeof setup>>

function warned(world: World): string {
  return JSON.stringify([world.logger.info.mock.calls, world.logger.warn.mock.calls])
}

function ops(world: World, op: string): SentRing[] {
  return world.rings.filter((sent) => sent.ring.op === op)
}

describe('a doorbell press, per mode', () => {
  it('call: rings every phone of the user as a call push and sends no notification', async () => {
    const world = await setup({
      entries: [{ recipient: 'user:alice', mode: 'call' }],
    })
    await world.service.onPressed(DOORBELL)
    expect(world.rings.map((sent) => sent.phone).toSorted()).toEqual([ALICE_PHONE, ALICE_TABLET])
    expect(world.rings[0]?.ring).toEqual({
      v: 1,
      op: 'ring',
      cid: 'call-1',
      dev: CAMERA,
      nam: 'Front door',
      hub: HUB_ID,
      exp: T0 + DOORBELL_CALL_RING_MS,
    })
    const first = world.rings.find((sent) => sent.phone === ALICE_PHONE)
    expect(first?.n).toBe('call-1')
    expect(first?.f).toBe(`fp-${ALICE_PHONE}`)
    expect(first?.expiration).toBe(Math.ceil((T0 + DOORBELL_CALL_RING_MS) / 1000) + 5)
    expect(world.notifications).toEqual([])
  })

  it('notification: sends the ordinary notification and NO call push, and starts no call', async () => {
    const world = await setup({
      entries: [{ recipient: `device:${BOB_PHONE}`, mode: 'notification' }],
      liveUrl: 'https://hub.example.com/live/615',
    })
    await world.service.onPressed(DOORBELL)
    expect(world.rings).toEqual([])
    expect(world.liveTimers()).toEqual([])
    expect(world.notifications).toHaveLength(1)
    expect(world.notifications[0]?.phone).toBe(BOB_PHONE)
    expect(world.notifications[0]?.notification).toMatchObject({
      title: 'Front door',
      deviceId: CAMERA,
      attachments: [{ mediaType: 'live', url: 'https://hub.example.com/live/615' }],
    })
  })

  it('notification without a live page still goes, and says so', async () => {
    const world = await setup({
      entries: [{ recipient: 'user:bob', mode: 'notification' }],
    })
    await world.service.onPressed(DOORBELL)
    expect(world.notifications).toHaveLength(1)
    expect(world.notifications[0]?.notification.attachments).toBeUndefined()
    expect(warned(world)).toContain('goes without the live page')
  })

  it('both: the call push and the notification, once each', async () => {
    const world = await setup({
      entries: [{ recipient: `device:${BOB_PHONE}`, mode: 'both' }],
    })
    await world.service.onPressed(DOORBELL)
    expect(world.rings.map((sent) => sent.phone)).toEqual([BOB_PHONE])
    expect(world.notifications.map((sent) => sent.phone)).toEqual([BOB_PHONE])
  })

  it('decides per entry: one phone is called, another only notified, a phone named twice gets both', async () => {
    const world = await setup({
      entries: [
        { recipient: 'user:alice', mode: 'call' },
        { recipient: `device:${ALICE_TABLET}`, mode: 'notification' },
        { recipient: 'user:bob', mode: 'notification' },
      ],
    })
    await world.service.onPressed(DOORBELL)
    expect(world.rings.map((sent) => sent.phone).toSorted()).toEqual([ALICE_PHONE, ALICE_TABLET])
    expect(world.notifications.map((sent) => sent.phone).toSorted()).toEqual([
      ALICE_TABLET,
      BOB_PHONE,
    ])
  })
})

describe('a press that reaches nobody', () => {
  it('an empty list rings nobody, notifies nobody and logs why, tagged with the doorbell', async () => {
    const world = await setup({ entries: [] })
    await world.service.onPressed(DOORBELL)
    expect(world.rings).toEqual([])
    expect(world.notifications).toEqual([])
    expect(world.liveTimers()).toEqual([])
    expect(world.logger.info).toHaveBeenCalledWith(
      'doorbell press reaches nobody: empty-list',
      expect.objectContaining({ tags: { deviceId: DOORBELL } }),
    )
  })

  it('a doorbell with no stored list is the same, and a list not loaded yet is named apart', async () => {
    const none = await setup({ setting: { kind: 'none' } })
    await none.service.onPressed(DOORBELL)
    expect(none.rings).toEqual([])
    expect(warned(none)).toContain('empty-list')
    const unknown = await setup({ setting: { kind: 'unknown' } })
    await unknown.service.onPressed(DOORBELL)
    expect(unknown.rings).toEqual([])
    expect(warned(unknown)).toContain('list-not-loaded')
  })

  it('an entry whose user has no phone is logged with the recipient', async () => {
    const world = await setup({
      entries: [{ recipient: 'user:carol', mode: 'call' }],
    })
    await world.service.onPressed(DOORBELL)
    expect(world.rings).toEqual([])
    expect(world.liveTimers()).toEqual([])
    expect(world.logger.warn).toHaveBeenCalledWith(
      'doorbell call entry dropped: it reaches no phone',
      expect.objectContaining({
        tags: { deviceId: DOORBELL },
        meta: expect.objectContaining({ recipient: 'user:carol' }),
      }),
    )
  })

  it('a phone without a call token is not rung, logged by reason; the others still ring', async () => {
    const world = await setup({ noCallToken: [ALICE_TABLET] })
    await world.service.onPressed(DOORBELL)
    expect(world.rings.map((sent) => sent.phone)).toEqual([ALICE_PHONE])
    expect(world.logger.warn).toHaveBeenCalledWith(
      'doorbell call push dropped: no-call-token',
      expect.objectContaining({ tags: { deviceId: ALICE_TABLET } }),
    )
  })

  it('a relay refusal is logged by reason, and a call nobody could be rung for is over', async () => {
    const world = await setup({
      relay: () => ({ kind: 'invalid-payload', problems: ['aps is required'] }),
    })
    await world.service.onPressed(DOORBELL)
    expect(world.logger.warn).toHaveBeenCalledWith(
      'doorbell call push dropped: relay-rejected-payload',
      expect.objectContaining({
        tags: { deviceId: ALICE_PHONE },
        meta: expect.objectContaining({
          detail: 'aps is required',
          callId: 'call-1',
        }),
      }),
    )
    expect(world.liveTimers()).toEqual([])
    expect(warned(world)).toContain('nobody-rung')
    // No ring was shown, so there is no call to miss.
    await world.advance(DOORBELL_CALL_RING_MS)
    expect(world.notifications).toEqual([])
    // The next press is a NEW call.
    expect(await world.service.answer(ALICE_PHONE, 'call-1')).toEqual({
      known: false,
    })
  })

  it('a relay that no longer knows the phone ends its push', async () => {
    const world = await setup({
      relay: (phone) => (phone === ALICE_TABLET ? { kind: 'gone' } : { kind: 'sent' }),
    })
    await world.service.onPressed(DOORBELL)
    expect(world.lost).toEqual([ALICE_TABLET])
    expect(world.rings.map((sent) => sent.phone)).toEqual([ALICE_PHONE])
  })
})

describe('a second press while it rings', () => {
  it('extends the SAME call: same id, later end, one timer, no second call', async () => {
    const world = await setup({
      entries: [{ recipient: 'user:alice', mode: 'both' }],
    })
    await world.service.onPressed(DOORBELL)
    await world.advance(10_000)
    await world.service.onPressed(DOORBELL)
    expect(new Set(world.rings.map((sent) => sent.ring.cid))).toEqual(new Set(['call-1']))
    expect(world.rings).toHaveLength(4)
    expect(world.rings[3]?.ring.exp).toBe(T0 + 10_000 + DOORBELL_CALL_RING_MS)
    expect(world.liveTimers()).toHaveLength(1)
    // The notification of the first press is not repeated.
    expect(world.notifications).toHaveLength(2)
    // The first end passes: still ringing.
    await world.advance(DOORBELL_CALL_RING_MS - 10_000)
    expect(ops(world, 'cancel')).toEqual([])
    await world.advance(10_000)
    expect(ops(world, 'cancel')).toHaveLength(2)
  })

  it('two presses in the same tick make one call', async () => {
    const world = await setup()
    await Promise.all([world.service.onPressed(DOORBELL), world.service.onPressed(DOORBELL)])
    expect(new Set(world.rings.map((sent) => sent.ring.cid))).toEqual(new Set(['call-1']))
    expect(world.liveTimers()).toHaveLength(1)
  })

  it('does not ring again a phone that declined', async () => {
    const world = await setup()
    await world.service.onPressed(DOORBELL)
    await world.service.decline(ALICE_TABLET, 'call-1')
    await world.service.onPressed(DOORBELL)
    expect(world.rings.slice(2).map((sent) => sent.phone)).toEqual([ALICE_PHONE])
  })
})

describe('the end of a call', () => {
  it('answered on one phone: the others get a cancel, nobody a missed call', async () => {
    const world = await setup({
      entries: [
        { recipient: 'user:alice', mode: 'call' },
        { recipient: 'user:bob', mode: 'call' },
      ],
    })
    await world.service.onPressed(DOORBELL)
    expect(await world.service.answer(ALICE_PHONE, 'call-1')).toEqual({
      known: true,
    })
    const cancels = ops(world, 'cancel')
    expect(cancels.map((sent) => sent.phone).toSorted()).toEqual([ALICE_TABLET, BOB_PHONE])
    expect(cancels[0]?.ring).toMatchObject({
      cid: 'call-1',
      rsn: 'answered-elsewhere',
    })
    expect(world.liveTimers()).toEqual([])
    await world.advance(DOORBELL_CALL_RING_MS)
    expect(world.notifications).toEqual([])
    expect(ops(world, 'cancel')).toHaveLength(2)
    // A second answer finds no call.
    expect(await world.service.answer(BOB_PHONE, 'call-1')).toEqual({
      known: false,
    })
  })

  it('nobody answers: after 30 s every ringing phone gets a cancel and a missed call', async () => {
    const world = await setup()
    await world.service.onPressed(DOORBELL)
    await world.advance(DOORBELL_CALL_RING_MS - 1)
    expect(ops(world, 'cancel')).toEqual([])
    await world.advance(1)
    const cancels = ops(world, 'cancel')
    expect(cancels.map((sent) => sent.phone).toSorted()).toEqual([ALICE_PHONE, ALICE_TABLET])
    expect(cancels[0]?.ring).toMatchObject({ cid: 'call-1', rsn: 'timeout' })
    expect(world.notifications.map((sent) => sent.phone).toSorted()).toEqual([
      ALICE_PHONE,
      ALICE_TABLET,
    ])
    expect(world.notifications[0]?.notification).toMatchObject({
      body: 'Missed call from the doorbell',
      deviceId: CAMERA,
    })
    // The call is over: the next press is a new one.
    await world.service.onPressed(DOORBELL)
    expect(world.rings.at(-1)?.ring.cid).toBe('call-2')
  })

  it('a phone that declined gets neither the cancel nor the missed call', async () => {
    const world = await setup()
    await world.service.onPressed(DOORBELL)
    expect(await world.service.decline(ALICE_TABLET, 'call-1')).toEqual({
      known: true,
    })
    await world.advance(DOORBELL_CALL_RING_MS)
    expect(ops(world, 'cancel').map((sent) => sent.phone)).toEqual([ALICE_PHONE])
    expect(world.notifications.map((sent) => sent.phone)).toEqual([ALICE_PHONE])
  })

  it('declined on every phone: the call ends at once, with no missed call', async () => {
    const world = await setup()
    await world.service.onPressed(DOORBELL)
    await world.service.decline(ALICE_PHONE, 'call-1')
    await world.service.decline(ALICE_TABLET, 'call-1')
    expect(world.liveTimers()).toEqual([])
    await world.advance(DOORBELL_CALL_RING_MS)
    expect(world.notifications).toEqual([])
    expect(ops(world, 'cancel')).toEqual([])
  })

  it('refuses the answer of a phone the call never rang', async () => {
    const world = await setup()
    await world.service.onPressed(DOORBELL)
    expect(await world.service.answer(BOB_PHONE, 'call-1')).toEqual({
      known: false,
    })
    expect(world.liveTimers()).toHaveLength(1)
  })
})
