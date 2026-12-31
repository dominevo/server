import { DOORBELL_CALL_RING_MS, type DoorbellCallEntry, makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { ANSWERED_CALL_IDLE_MS, DISPOSE_GRANT_WAIT_MS } from '../call/call-passes.js'
import { CallPushSender, type CallTransport } from '../call/call-push-sender.js'
import {
  type CallPhone,
  DoorbellCallService,
  type TestCallStart,
} from '../call/doorbell-call-service.js'
import type { DoorbellCallSettingRead } from '../call/doorbell-call-settings.js'
import { DOORBELL_CALL_ENGLISH, type DoorbellCallTexts } from '../call/doorbell-call-texts.js'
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
  /** The call transport itself throws for these phones. */
  readonly sendThrows?: (phone: number) => boolean
  /** The hub's word on the live protocol; absent: `hub`. */
  readonly word?: () => Promise<'hub' | 'webrtc'>
  readonly texts?: () => Promise<DoorbellCallTexts>
  /** callRefusal waits for this before answering. */
  readonly refusalGate?: Promise<void>
  /** Phones whose owner may not see the doorbell, read at each press. */
  readonly blocked?: Set<number>
  readonly endGrants?: () => Promise<void>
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
  const callTokenLost: number[] = []
  const clock = { now: T0 }
  const timers: Timer[] = []
  const credentialOwner = new Map(
    PHONES.map((phone) => [`rdc_${String(phone.deviceId).repeat(21)}c`, phone.deviceId]),
  )
  const transport: CallTransport = {
    send: async (request) => {
      const phone = credentialOwner.get(request.credential) ?? -1
      if (options.sendThrows?.(phone) === true) throw new Error('socket hang up')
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
    liveProtocolDefault: options.word ?? (async () => 'hub'),
    pushLost: async (deviceId) => {
      lost.push(deviceId)
    },
    callTokenLost: async (deviceId) => {
      callTokenLost.push(deviceId)
    },
  })
  let callSeq = 0
  let grantSeq = 0
  const list = { entries: options.entries ?? [{ recipient: 'user:alice', mode: 'call' }] }
  const service = new DoorbellCallService({
    logger,
    setting: () =>
      options.setting ?? {
        kind: 'set',
        setting: {
          cameraId: CAMERA,
          entries: [...list.entries],
        },
      },
    phones: () => PHONES,
    mayRing: (_doorbell, phone) => options.blocked?.has(phone.deviceId) !== true,
    hubId: async () => HUB_ID,
    cameraName: async () => 'Front door',
    liveUrl: async () => options.liveUrl ?? null,
    texts: options.texts ?? (async () => DOORBELL_CALL_ENGLISH),
    sendCall: (phone, ring) => sender.send(phone, ring),
    callRefusal: async (phone) => {
      await options.refusalGate
      return sender.refusalOf(phone)
    },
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
    endGrants: options.endGrants ?? (async () => {}),
    newGrantRef: () => `grant-${++grantSeq}`,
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
    list,
    logger,
    rings,
    notifications,
    lost,
    callTokenLost,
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
      liveProtocolDefault: 'hub',
    })
    const first = world.rings.find((sent) => sent.phone === ALICE_PHONE)
    expect(first?.n).toBe('call-1')
    expect(first?.f).toBe(`fp-${ALICE_PHONE}`)
    expect(first?.expiration).toBe(Math.ceil((T0 + DOORBELL_CALL_RING_MS) / 1000) + 5)
    expect(world.notifications).toEqual([])
  })

  it('call: each ring carries the word of the hub at that moment', async () => {
    let word: 'hub' | 'webrtc' = 'webrtc'
    const world = await setup({
      entries: [{ recipient: 'user:alice', mode: 'call' }],
      word: async () => word,
    })
    await world.service.onPressed(DOORBELL)
    expect(world.rings.map((sent) => sent.ring.liveProtocolDefault)).toEqual(['webrtc', 'webrtc'])
    word = 'hub'
    world.clock.now = T0 + DOORBELL_CALL_RING_MS * 2
    await world.service.onPressed(DOORBELL)
    expect(world.rings.at(-1)?.ring).toMatchObject({ op: 'ring', liveProtocolDefault: 'hub' })
  })

  it('call: a word that cannot be read leaves the ring without it, and the ring leaves', async () => {
    const world = await setup({
      entries: [{ recipient: 'user:alice', mode: 'call' }],
      word: async () => {
        throw new Error('no broker')
      },
    })
    await world.service.onPressed(DOORBELL)
    expect(ops(world, 'ring')).toHaveLength(2)
    expect(world.rings[0]?.ring).not.toHaveProperty('liveProtocolDefault')
    expect(warned(world)).toContain('without the live protocol word')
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

describe('a phone rings only while its owner may see the doorbell', () => {
  it('neither rings nor notifies the phone left out, and says so once without names', async () => {
    const world = await setup({
      entries: [
        { recipient: 'user:alice', mode: 'both' },
        { recipient: 'user:bob', mode: 'both' },
      ],
      blocked: new Set([BOB_PHONE]),
    })
    await world.service.onPressed(DOORBELL)
    expect(world.rings.map((sent) => sent.phone).toSorted()).toEqual([ALICE_PHONE, ALICE_TABLET])
    expect(world.notifications.map((sent) => sent.phone).toSorted()).toEqual([
      ALICE_PHONE,
      ALICE_TABLET,
    ])
    const left = world.logger.info.mock.calls.filter(([message]) =>
      String(message).includes('left out'),
    )
    expect(left).toEqual([
      [
        'doorbell press: phones left out, their owner may not see the doorbell',
        { tags: { deviceId: DOORBELL }, meta: { reason: 'no-access', leftOut: 1 } },
      ],
    ])
  })

  it('starts no call when every phone of the list is left out', async () => {
    const world = await setup({
      entries: [{ recipient: 'user:bob', mode: 'both' }],
      blocked: new Set([BOB_PHONE]),
    })
    await world.service.onPressed(DOORBELL)
    expect(world.rings).toEqual([])
    expect(world.notifications).toEqual([])
    expect(world.liveTimers()).toEqual([])
  })

  it('rings no more, and tells no missed call to, a phone left out while the call rings', async () => {
    const blocked = new Set<number>()
    const world = await setup({ entries: [{ recipient: 'user:alice', mode: 'call' }], blocked })
    await world.service.onPressed(DOORBELL)
    blocked.add(ALICE_TABLET)
    await world.service.onPressed(DOORBELL)
    expect(ops(world, 'ring').filter((sent) => sent.phone === ALICE_TABLET)).toHaveLength(1)
    await world.advance(DOORBELL_CALL_RING_MS)
    expect(world.notifications.map((sent) => sent.phone)).toEqual([ALICE_PHONE])
    expect(ops(world, 'cancel').map((sent) => sent.phone)).toContain(ALICE_TABLET)
  })
})

describe('what the relay says about the call token', () => {
  it('a dead call token (410 voip) drops the call token only, not the phone', async () => {
    const world = await setup({
      relay: (phone) =>
        phone === ALICE_TABLET ? { kind: 'gone', tokenKind: 'voip' } : { kind: 'sent' },
    })
    await world.service.onPressed(DOORBELL)
    expect(world.callTokenLost).toEqual([ALICE_TABLET])
    expect(world.lost).toEqual([])
    expect(world.rings.map((sent) => sent.phone)).toEqual([ALICE_PHONE])
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('call-token-dead'),
      expect.objectContaining({ tags: { deviceId: ALICE_TABLET } }),
    )
  })

  it('a dead alert token on a call push (410 alert) still ends the phone push', async () => {
    const world = await setup({
      relay: (phone) =>
        phone === ALICE_TABLET ? { kind: 'gone', tokenKind: 'alert' } : { kind: 'sent' },
    })
    await world.service.onPressed(DOORBELL)
    expect(world.lost).toEqual([ALICE_TABLET])
    expect(world.callTokenLost).toEqual([])
  })

  it('a relay with no call token (422) is a logged drop for that phone only', async () => {
    const world = await setup({
      relay: (phone) => (phone === ALICE_TABLET ? { kind: 'no-voip-token' } : { kind: 'sent' }),
    })
    await world.service.onPressed(DOORBELL)
    expect(world.lost).toEqual([])
    expect(world.callTokenLost).toEqual([])
    expect(world.rings.map((sent) => sent.phone)).toEqual([ALICE_PHONE])
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('no-voip-token'),
      expect.objectContaining({ tags: { deviceId: ALICE_TABLET } }),
    )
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
    // The one timer left is the end of the answered call: the ring (and any test end) is gone.
    expect(world.liveTimers().map((timer) => timer.at)).toEqual([
      world.clock.now + ANSWERED_CALL_IDLE_MS,
    ])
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

describe('a ring that fails after the phone already rang', () => {
  const BOTH_USERS: readonly DoorbellCallEntry[] = [
    { recipient: 'user:alice', mode: 'call' },
    { recipient: 'user:bob', mode: 'call' },
  ]

  it('a failed re-ring keeps the phone in the call: it answers, and the others are cancelled', async () => {
    const relay = { busy: false }
    const world = await setup({
      entries: BOTH_USERS,
      relay: (phone) =>
        relay.busy && phone === ALICE_PHONE
          ? { kind: 'rate-limited', retryAfter: 2 }
          : { kind: 'sent' },
    })
    await world.service.onPressed(DOORBELL)
    relay.busy = true
    await world.service.onPressed(DOORBELL)
    relay.busy = false
    expect(warned(world)).toContain('a repeated ring did not leave')
    expect(await world.service.answer(ALICE_PHONE, 'call-1')).toEqual({ known: true })
    expect(
      ops(world, 'cancel')
        .map((sent) => sent.phone)
        .toSorted(),
    ).toEqual([ALICE_TABLET, BOB_PHONE])
  })

  it('a failed re-ring on every phone still ends in a cancel and a missed call for each', async () => {
    const relay = { busy: false }
    const world = await setup({
      relay: () =>
        relay.busy ? { kind: 'failed', status: null, reason: 'ECONNRESET' } : { kind: 'sent' },
    })
    await world.service.onPressed(DOORBELL)
    relay.busy = true
    await world.service.onPressed(DOORBELL)
    relay.busy = false
    expect(world.liveTimers()).toHaveLength(1)
    await world.advance(DOORBELL_CALL_RING_MS)
    expect(ops(world, 'cancel')).toHaveLength(2)
    expect(world.notifications.map((sent) => sent.phone).toSorted()).toEqual([
      ALICE_PHONE,
      ALICE_TABLET,
    ])
  })
})

describe('a call push that throws', () => {
  it('on every phone: the call is over at once, logged, and nothing is sent at the old end', async () => {
    const world = await setup({ sendThrows: () => true })
    await world.service.onPressed(DOORBELL)
    expect(world.liveTimers()).toEqual([])
    const errors = JSON.stringify(world.logger.error.mock.calls)
    expect(errors).toContain('send-failed')
    expect(errors).toContain('socket hang up')
    expect(errors).toContain(`"deviceId":${ALICE_PHONE}`)
    expect(warned(world)).toContain('nobody-rung')
    await world.advance(DOORBELL_CALL_RING_MS)
    expect(world.rings).toEqual([])
    expect(world.notifications).toEqual([])
    expect(await world.service.answer(ALICE_PHONE, 'call-1')).toEqual({ known: false })
  })

  it('on one phone: that phone leaves, the other rings and is the only one told of a missed call', async () => {
    const world = await setup({ sendThrows: (phone) => phone === ALICE_TABLET })
    await world.service.onPressed(DOORBELL)
    expect(world.rings.map((sent) => sent.phone)).toEqual([ALICE_PHONE])
    await world.advance(DOORBELL_CALL_RING_MS)
    expect(ops(world, 'cancel').map((sent) => sent.phone)).toEqual([ALICE_PHONE])
    expect(world.notifications.map((sent) => sent.phone)).toEqual([ALICE_PHONE])
  })

  it('a cancel that throws does not fail the answer', async () => {
    const failing = { on: false }
    const world = await setup({ sendThrows: (phone) => failing.on && phone === ALICE_TABLET })
    await world.service.onPressed(DOORBELL)
    failing.on = true
    expect(await world.service.answer(ALICE_PHONE, 'call-1')).toEqual({ known: true })
    expect(JSON.stringify(world.logger.error.mock.calls)).toContain('the cancel could not be sent')
  })
})

describe('a press while it rings, with a list that changed', () => {
  it('rings the new recipient into the SAME call, and its answer cancels the others', async () => {
    const world = await setup()
    await world.service.onPressed(DOORBELL)
    world.list.entries = [
      { recipient: 'user:alice', mode: 'call' },
      { recipient: 'user:bob', mode: 'both' },
    ]
    await world.service.onPressed(DOORBELL)
    const bob = world.rings.filter((sent) => sent.phone === BOB_PHONE)
    expect(bob.map((sent) => sent.ring.cid)).toEqual(['call-1'])
    expect(world.notifications.map((sent) => sent.phone)).toEqual([BOB_PHONE])
    expect(warned(world)).toContain(`"joined":[${BOB_PHONE}]`)
    // A third press does not notify Bob again.
    await world.service.onPressed(DOORBELL)
    expect(world.notifications).toHaveLength(1)
    expect(await world.service.answer(BOB_PHONE, 'call-1')).toEqual({ known: true })
    expect(
      ops(world, 'cancel')
        .map((sent) => sent.phone)
        .toSorted(),
    ).toEqual([ALICE_PHONE, ALICE_TABLET])
  })

  it('a new recipient that cannot be rung does not join, and is logged', async () => {
    const world = await setup({ noCallToken: [BOB_PHONE] })
    await world.service.onPressed(DOORBELL)
    world.list.entries = [
      { recipient: 'user:alice', mode: 'call' },
      { recipient: 'user:bob', mode: 'call' },
    ]
    await world.service.onPressed(DOORBELL)
    expect(warned(world)).toContain('no-call-token')
    expect(await world.service.answer(BOB_PHONE, 'call-1')).toEqual({ known: false })
  })
})

describe('the addon stops while a call rings', () => {
  it('cancels the ringing phones, sends no missed call and leaves no timer', async () => {
    const world = await setup()
    await world.service.onPressed(DOORBELL)
    await world.service.decline(ALICE_TABLET, 'call-1')
    await world.service.dispose()
    expect(ops(world, 'cancel').map((sent) => sent.phone)).toEqual([ALICE_PHONE])
    expect(world.liveTimers()).toEqual([])
    expect(world.notifications).toEqual([])
    expect(warned(world)).toContain('addon-stopping')
    expect(await world.service.answer(ALICE_PHONE, 'call-1')).toEqual({ known: false })
  })

  it('a cancel that cannot leave is logged and does not fail the stop', async () => {
    const failing = { on: false }
    const world = await setup({ sendThrows: () => failing.on })
    await world.service.onPressed(DOORBELL)
    failing.on = true
    await expect(world.service.dispose()).resolves.toBeUndefined()
    expect(JSON.stringify(world.logger.error.mock.calls)).toContain('send-failed')
  })
})

describe('the addon stops and a grant is out', () => {
  const settle = () => new Promise((resolve) => setImmediate(resolve))

  async function stopping(endGrants: () => Promise<void>) {
    const world = await setup({ endGrants })
    await world.service.onPressed(DOORBELL)
    expect(world.service.grantFor(ALICE_PHONE, 'call-1')).not.toBeNull()
    const state = { stopped: false }
    const stop = world.service.dispose().then(() => {
      state.stopped = true
    })
    // Past the cancels, so that only the grants are left to wait for.
    await vi.waitFor(() => expect(ops(world, 'cancel')).toHaveLength(2))
    for (let i = 0; i < 20; i += 1) await settle()
    return { world, state, stop }
  }

  it('waits for the grants of a ringing call to be ended', async () => {
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const { state, stop } = await stopping(() => gate)
    expect(state.stopped).toBe(false)
    open()
    await stop
    expect(state.stopped).toBe(true)
  })

  it('does not wait past its bound', async () => {
    const { world, state, stop } = await stopping(() => new Promise<void>(() => {}))
    expect(state.stopped).toBe(false)
    await world.advance(DISPOSE_GRANT_WAIT_MS)
    await stop
    expect(state.stopped).toBe(true)
  })
})

describe('the notification texts', () => {
  const ITALIAN: DoorbellCallTexts = {
    title: 'Campanello',
    pressBody: 'Qualcuno è alla porta',
    missedBody: 'Chiamata persa dal campanello',
  }

  it('come in the language the hub serves', async () => {
    const world = await setup({
      entries: [{ recipient: 'device:31', mode: 'both' }],
      texts: async () => ITALIAN,
    })
    await world.service.onPressed(DOORBELL)
    await world.advance(DOORBELL_CALL_RING_MS)
    expect(world.notifications.map((sent) => sent.notification.body)).toEqual([
      ITALIAN.pressBody,
      ITALIAN.missedBody,
    ])
  })

  it('a language that cannot be read never holds the notification: English goes', async () => {
    const world = await setup({
      entries: [{ recipient: 'device:31', mode: 'notification' }],
      texts: async () => {
        throw new Error('hub unreachable')
      },
    })
    await world.service.onPressed(DOORBELL)
    expect(world.notifications[0]?.notification.body).toBe('Someone is at the door')
  })
})

describe('whether a phone can be rung, for the form', () => {
  it('is yes with a call token and a transport, no without the token or the registration', async () => {
    const memory = makeInMemoryRecords('provider-personal-devices', { now: () => T0 })
    await memory.records.declare(personalDevicePushRecordKinds)
    const store = PushRegistrationStore.of(memory.records)
    const base = {
      installationId: 'install',
      appId: 'app.dominevo.viewer',
      environment: 'production',
      relayDeviceId: '11111111-1111-4111-8111-111111111131',
      sendCredential: `rdc_${'31'.repeat(21)}c`,
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      apnsToken: 'ab'.repeat(32),
      state: 'active',
      registeredAt: T0,
      updatedAt: T0,
    } as const
    await store.put(31, { ...base, platform: 'ios', voipToken: 'cd'.repeat(32) })
    await store.put(32, { ...base, platform: 'ios' })
    await store.put(33, { ...base, platform: 'android', voipToken: 'cd'.repeat(32) })
    const sender = new CallPushSender({
      logger: spyLogger(),
      store,
      transports: { ios: { send: async () => ({ kind: 'sent' }) } },
      liveProtocolDefault: async () => 'hub',
      pushLost: async () => undefined,
      callTokenLost: async () => undefined,
    })
    expect(await sender.canRing(31)).toBe(true)
    expect(await sender.canRing(32)).toBe(false)
    expect(await sender.canRing(33)).toBe(false)
    expect(await sender.canRing(99)).toBe(false)
  })
})

describe('a test call (planning#1236)', () => {
  const start = (over: Partial<TestCallStart> = {}): TestCallStart => ({
    phoneDeviceId: ALICE_PHONE,
    cameraId: CAMERA,
    logDeviceId: CAMERA,
    ringMs: DOORBELL_CALL_RING_MS,
    delayMs: 0,
    ...over,
  })

  it('rings only the asked phone with the ring a press sends, for the camera', async () => {
    const world = await setup()
    const out = await world.service.startTestCall(start())
    expect(out).toEqual({ status: 'sent', callId: 'call-1' })
    expect(world.rings.map((sent) => sent.phone)).toEqual([ALICE_PHONE])
    expect(world.rings[0]?.ring).toMatchObject({ op: 'ring', cid: 'call-1', dev: CAMERA })
    expect(world.rings[0]?.ring.exp).toBe(T0 + DOORBELL_CALL_RING_MS)
  })

  it('refuses a phone with no call token, and sends nothing', async () => {
    const world = await setup({ noCallToken: [ALICE_PHONE] })
    const out = await world.service.startTestCall(start())
    expect(out).toEqual({ status: 'refused', reason: 'no-call-token' })
    expect(world.rings).toEqual([])
    expect(warned(world)).toContain('no-call-token')
  })

  it('a delay schedules the ring, and sends nothing until it is due', async () => {
    const world = await setup()
    const out = await world.service.startTestCall(start({ delayMs: 10_000 }))
    expect(out).toEqual({ status: 'scheduled', callId: 'call-1', startsAtMs: T0 + 10_000 })
    expect(world.rings).toEqual([])
    await world.advance(10_000)
    expect(ops(world, 'ring').map((sent) => sent.phone)).toEqual([ALICE_PHONE])
  })

  it('the addon stopping cancels a delayed test call', async () => {
    const world = await setup()
    await world.service.startTestCall(start({ delayMs: 10_000 }))
    await world.service.dispose()
    expect(world.liveTimers()).toEqual([])
    await world.advance(10_000)
    expect(world.rings).toEqual([])
  })

  it('the ring time is the test call own, and an unanswered one ends as a missed call', async () => {
    const world = await setup()
    await world.service.startTestCall(start({ ringMs: 8_000 }))
    expect(world.rings[0]?.ring.exp).toBe(T0 + 8_000)
    await world.advance(8_000)
    expect(ops(world, 'cancel')[0]?.ring).toMatchObject({ rsn: 'timeout' })
    expect(world.notifications.map((n) => n.phone)).toEqual([ALICE_PHONE])
  })

  it.each([
    ['answered-elsewhere', 'answered-elsewhere'],
    ['withdrawn', 'timeout'],
  ] as const)('a simulated end %s sends the cancel after N s', async (kind, wire) => {
    const world = await setup()
    await world.service.startTestCall(start({ end: { kind, afterMs: 5_000 } }))
    await world.advance(4_999)
    expect(ops(world, 'cancel')).toEqual([])
    await world.advance(1)
    expect(ops(world, 'cancel').map((sent) => sent.ring.rsn)).toEqual([wire])
    // the call is over: the ring timer does not fire a missed call later
    await world.advance(DOORBELL_CALL_RING_MS)
    expect(ops(world, 'cancel')).toHaveLength(1)
    expect(world.notifications).toEqual([])
  })

  it('an answer cancels the simulated end', async () => {
    const world = await setup()
    await world.service.startTestCall(start({ end: { kind: 'withdrawn', afterMs: 5_000 } }))
    expect((await world.service.answer(ALICE_PHONE, 'call-1')).known).toBe(true)
    // The one timer left is the end of the answered call: the ring (and any test end) is gone.
    expect(world.liveTimers().map((timer) => timer.at)).toEqual([
      world.clock.now + ANSWERED_CALL_IDLE_MS,
    ])
    await world.advance(30_000)
    expect(ops(world, 'cancel')).toEqual([])
  })

  it('a decline cancels the simulated end', async () => {
    const world = await setup()
    await world.service.startTestCall(start({ end: { kind: 'withdrawn', afterMs: 5_000 } }))
    await world.service.decline(ALICE_PHONE, 'call-1')
    expect(world.liveTimers()).toEqual([])
  })

  it('refuses a camera that already has a ringing call', async () => {
    const world = await setup()
    await world.service.onPressed(DOORBELL)
    const out = await world.service.startTestCall(start())
    expect(out).toEqual({ status: 'refused', reason: 'camera-busy' })
  })

  it('a real press during a test call ends the test and rings normally, with no simulated end', async () => {
    const world = await setup({ entries: [{ recipient: 'user:alice', mode: 'call' }] })
    await world.service.startTestCall(
      start({ ringMs: 8_000, end: { kind: 'withdrawn', afterMs: 5_000 } }),
    )
    await world.service.onPressed(DOORBELL)
    // the test phone was told to stop, then rung by the real call (ids differ)
    const cancels = ops(world, 'cancel')
    expect(cancels.map((sent) => [sent.phone, sent.ring.cid])).toEqual([[ALICE_PHONE, 'call-1']])
    const rings = ops(world, 'ring').filter((sent) => sent.ring.cid === 'call-2')
    expect(rings.map((sent) => sent.phone).toSorted()).toEqual([ALICE_PHONE, ALICE_TABLET])
    expect(rings[0]?.ring.exp).toBe(T0 + DOORBELL_CALL_RING_MS)
    // the test's end (5 s) must not cancel the real call
    await world.advance(5_000)
    expect(ops(world, 'cancel')).toHaveLength(1)
    expect((await world.service.answer(ALICE_PHONE, 'call-2')).known).toBe(true)
    // ending the test sent no missed notification
    expect(world.notifications).toEqual([])
  })

  it('nothing rings when the addon stops while the phone is still being checked', async () => {
    let release: () => void = () => undefined
    const refusalGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const world = await setup({ refusalGate })
    const pending = world.service.startTestCall(start())
    await world.service.dispose()
    release()
    expect(await pending).toEqual({ status: 'refused', reason: 'not-sent' })
    expect(world.rings).toEqual([])
    expect(warned(world)).toContain('addon-stopping')
  })

  it('a dropped press (it reaches nobody) leaves the ringing test call ringing', async () => {
    const world = await setup({ entries: [{ recipient: 'user:nobody', mode: 'call' }] })
    await world.service.startTestCall(start({ end: { kind: 'withdrawn', afterMs: 5_000 } }))
    await world.service.onPressed(DOORBELL)
    expect(ops(world, 'cancel')).toEqual([])
    expect((await world.service.answer(ALICE_PHONE, 'call-1')).known).toBe(true)
  })
})
