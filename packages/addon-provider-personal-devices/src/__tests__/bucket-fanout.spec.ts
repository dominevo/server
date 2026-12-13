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
  readonly sent: { deviceId: number; identity: BucketPushIdentity | undefined }[]
  readonly logger: ReturnType<typeof spyLogger>
  readonly states: Map<string, BucketUserState>
  readonly sees: { value: readonly string[] | Error }
  readonly outcome: { of: (deviceId: number) => PushSendResult }
}

function setup(): Setup {
  const logger = spyLogger()
  const sent: Setup['sent'] = []
  const states = new Map<string, BucketUserState>()
  const sees: Setup['sees'] = { value: ['ann', 'bob', 'cat', 'root', 'dan'] }
  const outcome: Setup['outcome'] = { of: () => ({ status: 'sent', trimmed: false }) }
  const phones: Record<string, number[]> = { ann: [1], bob: [2, 3], cat: [4], root: [5], dan: [6] }
  const ports: BucketFanoutPorts = {
    logger,
    now: () => 1_000,
    users: async () => [
      { id: 'ann', isAdmin: false },
      { id: 'bob', isAdmin: false },
      { id: 'cat', isAdmin: false },
      { id: 'dan', isAdmin: false },
      { id: 'root', isAdmin: true },
    ],
    usersWhoSeeDevice: async (_deviceId, ids) => {
      if (sees.value instanceof Error) throw sees.value
      const allowed = sees.value
      return ids.filter((id) => allowed.includes(id))
    },
    phonesOf: async (userId) => phones[userId] ?? [],
    stateOf: async (bucketId, userId) => states.get(`${bucketId}:${userId}`) ?? null,
    send: async (deviceId, _n, identity) => {
      sent.push({ deviceId, identity })
      return outcome.of(deviceId)
    },
  }
  return { sent, logger, states, sees, outcome, fanout: new BucketFanout(ports) }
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

  it('seals the bucket identity, with the name this user gave it', async () => {
    const s = setup()
    s.states.set('fam:bob', { bucketId: 'fam', userId: 'bob', muted: false, customName: 'Casa' })
    await s.fanout.deliver(family, NOTE)
    const bob = s.sent.find((x) => x.deviceId === 2)
    expect(bob?.identity).toEqual({ id: 'fam', name: 'Casa', glyph: 'home', color: '#112233' })
    expect(s.sent.find((x) => x.deviceId === 1)?.identity?.name).toBe('Family')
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
