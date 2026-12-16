/**
 * The bucket fan-out (planning#1042): recipients, the mute, camera visibility, the sealed identity
 * and the outbox-retry rule (a phone that got it is never pushed twice).
 */
import {
  type BucketUserState,
  type Notification,
  type NotificationBucket,
  SYSTEM_BUCKET_IDS,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { BucketPushIdentity } from '../push/push-payload.js'
import type { PushSendResult } from '../push/personal-push-service.js'
import { BucketFanout, type BucketFanoutPorts } from '../buckets/bucket-fanout.js'
import { spyLogger } from './push-test-support.js'

const base = { glyph: 'home', color: '#112233', createdAt: 1, updatedAt: 1 } as const
const family: NotificationBucket = {
  ...base,
  id: 'fam',
  name: 'Family',
  system: false,
  ownerUserId: 'ann',
  grants: [
    { userId: 'bob', level: 'receive' },
    { userId: 'cat', level: 'receive' },
  ],
}
const adminBucket: NotificationBucket = {
  ...base,
  id: SYSTEM_BUCKET_IDS.admin,
  name: 'Admin',
  system: true,
  ownerUserId: null,
  grants: [],
}
const regular: NotificationBucket = {
  ...adminBucket,
  id: SYSTEM_BUCKET_IDS.regular,
  name: 'Regular',
}

const NOTE: Notification = { title: 'Door', body: 'Open', format: 'text', priority: 3, deviceId: 7 }

interface Setup {
  readonly fanout: BucketFanout
  readonly sent: {
    deviceId: number
    identity: BucketPushIdentity | undefined
  }[]
  readonly logger: ReturnType<typeof spyLogger>
  readonly states: Map<string, BucketUserState>
  readonly sees: { value: readonly string[] | Error }
  readonly outcome: { of: (deviceId: number) => PushSendResult }
  readonly disabled: Set<string>
  readonly phoneReads: { count: number; failFor: string | null }
  readonly stateFails: Set<string>
  readonly phones: Record<string, number[]>
  readonly clock: { now: number }
  readonly images: Map<string, { hash: string; mime: 'image/png' }>
  readonly imageFails: { value: boolean }
  /** `<deviceId>:<scopeId>` of every muted phone scope. */
  readonly phoneMuted: Set<string>
}

const FACE_IMAGE = { hash: 'abcdefabcdef', mime: 'image/png' as const }

function setup(): Setup {
  const logger = spyLogger()
  const sent: Setup['sent'] = []
  const states = new Map<string, BucketUserState>()
  const sees: Setup['sees'] = { value: ['ann', 'bob', 'cat', 'root', 'dan'] }
  const outcome: Setup['outcome'] = { of: () => ({ status: 'sent', trimmed: false }) }
  const phones: Record<string, number[]> = { ann: [1], bob: [2, 3], cat: [4], root: [5], dan: [6] }
  const disabled = new Set<string>()
  const phoneReads: Setup['phoneReads'] = { count: 0, failFor: null }
  const stateFails = new Set<string>()
  const clock = { now: 1_000 }
  const images = new Map<string, typeof FACE_IMAGE>()
  const imageFails = { value: false }
  const phoneMuted = new Set<string>()
  const ports: BucketFanoutPorts = {
    logger,
    now: () => clock.now,
    users: async () =>
      [
        { id: 'ann', isAdmin: false },
        { id: 'bob', isAdmin: false },
        { id: 'cat', isAdmin: false },
        { id: 'dan', isAdmin: false },
        { id: 'root', isAdmin: true },
      ].map((user) => ({ ...user, disabled: disabled.has(user.id) })),
    usersWhoSeeDevice: async (_deviceId, ids) => {
      if (sees.value instanceof Error) throw sees.value
      const allowed = sees.value
      return ids.filter((id) => allowed.includes(id))
    },
    phonesByUser: async (userIds) => {
      phoneReads.count += 1
      if (phoneReads.failFor !== null) throw new Error(`registrations down: ${phoneReads.failFor}`)
      return new Map(userIds.map((id) => [id, phones[id] ?? []]))
    },
    phoneMutes: {
      readAt: (deviceId, scopeId) => ({
        muted: phoneMuted.has(`${deviceId}:${scopeId}`),
        until: null,
      }),
    },
    stateOf: async (bucketId, userId) => {
      if (stateFails.has(userId)) throw new Error('state store down')
      return states.get(`${bucketId}:${userId}`) ?? null
    },
    imageOf: async (bucketId) => {
      if (imageFails.value) throw new Error('bucket store down')
      return images.get(bucketId)
    },
    send: async (deviceId, _n, identity) => {
      sent.push({ deviceId, identity })
      return outcome.of(deviceId)
    },
  }
  return {
    sent,
    logger,
    states,
    sees,
    outcome,
    disabled,
    phoneReads,
    stateFails,
    phones,
    clock,
    images,
    imageFails,
    phoneMuted,
    fanout: new BucketFanout(ports),
  }
}

function mute(s: Setup, bucketId: string, userId: string, customName: string | null = null) {
  s.states.set(`${bucketId}:${userId}`, { bucketId, userId, muted: true, customName })
}

describe('recipients', () => {
  it('a user bucket reaches its owner and grantees, never anyone else, and every phone of each', async () => {
    const s = setup()
    const out = await s.fanout.deliver(family, NOTE)
    expect(out.success).toBe(true)
    expect(s.sent.map((x) => x.deviceId).sort()).toEqual([1, 2, 3, 4])
  })

  it('the Admin bucket reaches administrators only; Regular reaches everyone', async () => {
    const a = setup()
    await a.fanout.deliver(adminBucket, NOTE)
    expect(a.sent.map((x) => x.deviceId)).toEqual([5])
    const r = setup()
    await r.fanout.deliver(regular, NOTE)
    expect(r.sent.map((x) => x.deviceId).sort()).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('seals the CATEGORY as the sender and the group as the subtitle, with the name this user gave it', async () => {
    const s = setup()
    s.states.set('fam:bob', {
      bucketId: 'fam',
      userId: 'bob',
      muted: false,
      customName: 'Casa',
    })
    await s.fanout.deliver(family, { ...NOTE, category: 'detections' })
    const bob = s.sent.find((x) => x.deviceId === 2)
    expect(bob?.identity).toEqual({
      id: SYSTEM_BUCKET_IDS.regular,
      name: 'Detections',
      color: '#3B82F6',
      subtitle: 'Casa',
    })
    expect(s.sent.find((x) => x.deviceId === 1)?.identity?.subtitle).toBe('Family')
  })

  it('a bucket with an image carries it on the identity; one without leaves it out (planning#1281)', async () => {
    const image = { hash: '0123456789ab', mime: 'image/png' as const }
    const s = setup()
    await s.fanout.deliver({ ...family, image }, { ...NOTE, category: 'detections' })
    expect(s.sent[0]?.identity).toMatchObject({ subtitle: 'Family', image })
    const t = setup()
    await t.fanout.deliver(family, { ...NOTE, category: 'detections' })
    expect(t.sent[0]?.identity).not.toHaveProperty('image')
    const u = setup()
    await u.fanout.deliver({ ...regular, image }, { ...NOTE, category: 'detections' })
    expect(u.sent[0]?.identity).toMatchObject({ image })
  })

  it('a group message with no category is a system one', async () => {
    const s = setup()
    await s.fanout.deliver(family, NOTE)
    expect(s.sent[0]?.identity).toMatchObject({
      id: SYSTEM_BUCKET_IDS.admin,
      name: 'Admin',
    })
  })

  it('a system bucket carries no subtitle, and with no category it is its own category', async () => {
    const s = setup()
    await s.fanout.deliver({ ...regular, id: SYSTEM_BUCKET_IDS.alarm, name: 'Alarm' }, NOTE)
    expect(s.sent[0]?.identity).toEqual({
      id: SYSTEM_BUCKET_IDS.alarm,
      name: 'Alarm',
      glyph: 'alarm',
      color: '#DC2626',
    })
    const t = setup()
    await t.fanout.deliver(regular, { ...NOTE, category: 'media' })
    expect(t.sent[0]?.identity).toMatchObject({
      id: SYSTEM_BUCKET_IDS.media,
      name: 'Media',
    })
    expect(t.sent[0]?.identity).not.toHaveProperty('subtitle')
  })
})

describe('an audience wears its category bucket image (planning#1281)', () => {
  it('seals the image of the category bucket on an audience send', async () => {
    const s = setup()
    s.images.set(SYSTEM_BUCKET_IDS.regular, FACE_IMAGE)
    await s.fanout.deliver({ audience: 'default' }, { ...NOTE, category: 'detections' })
    expect(s.sent[0]?.identity).toMatchObject({ image: FACE_IMAGE })
  })
  it('a failed read of the image keeps the glyph and warns tagged with the camera', async () => {
    const s = setup()
    s.imageFails.value = true
    await s.fanout.deliver(
      { audience: 'default' },
      { ...NOTE, category: 'detections', deviceId: 7 },
    )
    expect(s.sent[0]?.identity).not.toHaveProperty('image')
    expect(s.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('glyph is used'),
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
  })
})

describe('audiences (planning#1042)', () => {
  const ids = (s: Setup) => s.sent.map((x) => x.deviceId).sort()

  it('the default audience reaches everyone for a detection and admins only for a system notification', async () => {
    const s = setup()
    await s.fanout.deliver({ audience: 'default' }, { ...NOTE, category: 'detections' })
    expect(ids(s)).toEqual([1, 2, 3, 4, 5, 6])
    const t = setup()
    await t.fanout.deliver({ audience: 'default' }, { ...NOTE, category: 'system' })
    expect(ids(t)).toEqual([5])
  })

  it('the admins audience reaches administrators whatever the category', async () => {
    const s = setup()
    await s.fanout.deliver({ audience: 'admins' }, { ...NOTE, category: 'detections' })
    expect(ids(s)).toEqual([5])
  })

  it('whoever sees the device narrows to the people who may open the camera', async () => {
    const s = setup()
    s.sees.value = ['ann', 'root']
    const out = await s.fanout.deliver({ audience: 'device' }, { ...NOTE, category: 'detections' })
    expect(ids(s)).toEqual([1, 5])
    expect(
      out.recipients
        .filter((r) => r.status === 'skipped')
        .map((r) => r.userId)
        .sort(),
    ).toEqual(['bob', 'cat', 'dan'])
  })

  it('whoever sees the device with no camera falls back to administrators and says so', async () => {
    const s = setup()
    const { deviceId: _camera, ...noCamera } = NOTE
    await s.fanout.deliver({ audience: 'device' }, { ...noCamera, category: 'detections' })
    expect(ids(s)).toEqual([5])
    expect(s.logger.info).toHaveBeenCalledWith(
      expect.stringContaining('falls back to administrators'),
      expect.anything(),
    )
  })

  it("the mute of an audience send is the PHONE's mute of the category, and the sender is the category", async () => {
    const s = setup()
    s.phoneMuted.add(`2:${SYSTEM_BUCKET_IDS.regular}`)
    s.phoneMuted.add(`3:${SYSTEM_BUCKET_IDS.regular}`)
    await s.fanout.deliver({ audience: 'default' }, { ...NOTE, category: 'detections' })
    expect(ids(s)).toEqual([1, 4, 5, 6])
    expect(s.sent[0]?.identity).toMatchObject({
      id: SYSTEM_BUCKET_IDS.regular,
      name: 'Detections',
    })
    expect(s.sent[0]?.identity).not.toHaveProperty('subtitle')
  })
})

describe('the mute', () => {
  it('skips a muted user even for an alarm-priority message, names it per phone, and logs with the device tag', async () => {
    const s = setup()
    mute(s, 'fam', 'bob')
    const out = await s.fanout.deliver(family, { ...NOTE, priority: 5 })
    expect(s.sent.map((x) => x.deviceId).sort()).toEqual([1, 4])
    const skipped = out.members?.filter((m) => m.status === 'skipped') ?? []
    expect(skipped.map((m) => [m.targetId, m.status === 'skipped' ? m.reason : '']).sort()).toEqual(
      [
        ['dominevo-app-2', 'recipient-muted'],
        ['dominevo-app-3', 'recipient-muted'],
      ],
    )
    expect(s.logger.info).toHaveBeenCalledWith(
      expect.stringMatching(/muted/i),
      expect.objectContaining({ tags: { deviceId: 2 } }),
    )
  })
})

describe('a timed mute', () => {
  it('skips the muted user before the instant and pushes after it, with no write in between', async () => {
    const s = setup()
    s.states.set('fam:bob', {
      bucketId: 'fam',
      userId: 'bob',
      muted: true,
      mutedUntil: 5_000,
      customName: null,
    })
    s.clock.now = 4_999
    await s.fanout.deliver(family, NOTE)
    expect(s.sent.map((x) => x.deviceId).sort()).toEqual([1, 4])
    s.sent.length = 0
    s.clock.now = 5_001
    await s.fanout.deliver(family, { ...NOTE, body: 'Again' })
    expect(s.sent.map((x) => x.deviceId).sort()).toEqual([1, 2, 3, 4])
  })
})

describe('camera visibility', () => {
  it('a user who cannot see the notification camera gets nothing', async () => {
    const s = setup()
    s.sees.value = ['ann']
    await s.fanout.deliver(family, NOTE)
    expect(s.sent.map((x) => x.deviceId)).toEqual([1])
  })

  it('a notification with no camera is not filtered', async () => {
    const s = setup()
    s.sees.value = []
    const { deviceId: _omit, ...noCamera } = NOTE
    await s.fanout.deliver(family, noCamera)
    expect(s.sent).toHaveLength(4)
  })

  it('a visibility read that fails fails the send closed: nobody gets it and the outbox retries', async () => {
    const s = setup()
    s.sees.value = new Error('auth down')
    const out = await s.fanout.deliver(family, NOTE)
    expect(out.success).toBe(false)
    expect(s.sent).toHaveLength(0)
  })
})

describe('an outbox retry', () => {
  it('re-sends only the phones that failed, never one that already got it', async () => {
    const s = setup()
    s.outcome.of = (id) =>
      id === 4 ? { status: 'failed', reason: 'relay down' } : { status: 'sent', trimmed: false }
    const note = { ...NOTE, metadata: { deliveryId: 'row-1' } }
    const first = await s.fanout.deliver(family, note)
    expect(first.success).toBe(false)
    expect(s.sent.map((x) => x.deviceId).sort()).toEqual([1, 2, 3, 4])
    s.sent.length = 0
    s.outcome.of = () => ({ status: 'sent', trimmed: false })
    const retry = await s.fanout.deliver(family, note)
    expect(retry.success).toBe(true)
    expect(s.sent.map((x) => x.deviceId)).toEqual([4])
    expect(retry.members?.filter((m) => m.status === 'skipped')).toHaveLength(3)
  })

  it('a different delivery of the same text is a new send', async () => {
    const s = setup()
    await s.fanout.deliver(family, { ...NOTE, metadata: { deliveryId: 'row-1' } })
    s.sent.length = 0
    await s.fanout.deliver(family, { ...NOTE, metadata: { deliveryId: 'row-2' } })
    expect(s.sent).toHaveLength(4)
  })
})

describe('disabled users', () => {
  it('a disabled user gets nothing, and the skip is logged with the camera tag', async () => {
    const s = setup()
    s.disabled.add('bob')
    const out = await s.fanout.deliver(regular, NOTE)
    expect(s.sent.map((x) => x.deviceId).sort()).toEqual([1, 4, 5, 6])
    expect(out.recipients.find((r) => r.userId === 'bob')).toEqual({
      userId: 'bob',
      status: 'skipped',
      reason: 'disabled-user',
    })
    expect(s.logger.info).toHaveBeenCalledWith(
      expect.stringMatching(/disabled/i),
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
  })
})

describe('reads that fail', () => {
  it('a failed registrations read answers success:false with a typed error, never a rejection', async () => {
    const s = setup()
    s.phoneReads.failFor = 'all'
    const out = await s.fanout.deliver(family, NOTE)
    expect(out.success).toBe(false)
    expect(out.error).toMatch(/could not be resolved.*registrations down/)
    expect(s.sent).toEqual([])
  })

  it("one recipient's unreadable settings fails only their part and the rest still go out", async () => {
    const s = setup()
    s.stateFails.add('bob')
    const out = await s.fanout.deliver(family, NOTE)
    expect(out.success).toBe(false)
    expect(s.sent.map((x) => x.deviceId).sort()).toEqual([1, 4])
    expect(out.recipients.find((r) => r.userId === 'bob')).toMatchObject({
      status: 'failed',
      reason: 'settings-unreadable',
    })
  })

  it('reads the phone registrations once per send, not once per user', async () => {
    const s = setup()
    await s.fanout.deliver(regular, NOTE)
    expect(s.phoneReads.count).toBe(1)
  })

  it('logs a recipient with no registered phone, with the camera tag, and counts them skipped', async () => {
    const s = setup()
    s.phones['dan'] = []
    const out = await s.fanout.deliver(regular, NOTE)
    expect(out.recipients.find((r) => r.userId === 'dan')).toEqual({
      userId: 'dan',
      status: 'skipped',
      reason: 'no-phone',
    })
    expect(out.summary.skipped).toBe(1)
    expect(s.logger.info).toHaveBeenCalledWith(
      expect.stringMatching(/no registered phone/i),
      expect.objectContaining({
        tags: { deviceId: 7 },
        meta: expect.objectContaining({ userId: 'dan' }),
      }),
    )
  })
})
