/**
 * The `notification-buckets` cap provider (planning#1042): every method keys on the caller, system
 * buckets are seeded once and never overwritten, and a post is limited per bucket.
 */
import {
  BUCKET_MAX_PER_OWNER,
  type CapCaller,
  SYSTEM_BUCKET_IDS,
  makeInMemoryRecords,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { BucketPostStore } from '../buckets/bucket-post-store.js'
import { personalDeviceBucketRecordKinds } from '../buckets/bucket-records.js'
import { BucketSendLimiter } from '../buckets/bucket-send-limiter.js'
import { BucketService } from '../buckets/bucket-service.js'
import { BucketStore } from '../buckets/bucket-store.js'
import { spyLogger } from './push-test-support.js'

const admin: CapCaller = { userId: 'root', isAdmin: true }
const ann: CapCaller = { userId: 'ann', isAdmin: false }
const bob: CapCaller = { userId: 'bob', isAdmin: false }
const eve: CapCaller = { userId: 'eve', isAdmin: false }

const ACCOUNTS = ['root', 'ann', 'bob', 'cat', 'eve', 'dan'].map((id) => ({
  id,
  isAdmin: id === 'root',
  disabled: false,
}))

async function setup(options: { readonly senderBurst?: number } = {}) {
  const memory = makeInMemoryRecords('provider-personal-devices', { now: () => 1_000 })
  await memory.records.declare(personalDeviceBucketRecordKinds)
  const store = BucketStore.of(memory.records)
  await store.seedSystemBuckets(1_000)
  let clock = 1_000
  let n = 0
  const deliver = vi.fn(async () => ({
    summary: { sent: 2, failed: 0, muted: 1, skipped: 0 },
    recipients: [
      { userId: 'bob', status: 'sent' as const },
      { userId: 'cat', status: 'muted' as const },
    ],
  }))
  const service = new BucketService({
    store,
    posts: BucketPostStore.of(memory.records),
    deliver,
    users: async () => ACCOUNTS,
    limiter: new BucketSendLimiter(),
    senderLimiter: new BucketSendLimiter({
      burst: options.senderBurst ?? 1_000,
      refillMs: 1_000,
    }),
    now: () => clock,
    newId: () => `bucket-${(n += 1)}`,
    logger: spyLogger(),
  })
  return {
    service,
    store,
    deliver,
    tick: (ms: number) => {
      clock += ms
    },
  }
}

describe('system buckets', () => {
  it('are seeded once and a second seed never overwrites an edit', async () => {
    const { store } = await setup()
    const regular = await store.get(SYSTEM_BUCKET_IDS.regular)
    expect(regular).toMatchObject({ system: true, name: 'Regular' })
    await store.put({ ...regular!, name: 'Edited' })
    expect(await store.seedSystemBuckets(9_999)).toBe(0)
    expect((await store.get(SYSTEM_BUCKET_IDS.regular))?.name).toBe('Edited')
  })

  it('a hub seeded before the Media category gets its row on the next seed, and nothing else changes', async () => {
    const { store } = await setup()
    await store.delete(SYSTEM_BUCKET_IDS.media)
    expect(await store.seedSystemBuckets(9_999)).toBe(1)
    expect(await store.get(SYSTEM_BUCKET_IDS.media)).toMatchObject({
      system: true,
      name: 'Media',
    })
  })

  it('cannot be deleted, not even by an administrator', async () => {
    const { service } = await setup()
    await expect(service.delete({ id: SYSTEM_BUCKET_IDS.alarm, caller: admin })).rejects.toThrow(
      /system bucket/i,
    )
  })

  it('are listed to everyone except Admin, which only an administrator sees', async () => {
    const { service } = await setup()
    const ids = (c: CapCaller) =>
      service.list({ caller: c }).then((r) => r.buckets.map((b) => b.id).sort())
    expect(await ids(ann)).toEqual(
      [
        SYSTEM_BUCKET_IDS.alarm,
        SYSTEM_BUCKET_IDS.regular,
        SYSTEM_BUCKET_IDS.media,
        SYSTEM_BUCKET_IDS.home,
      ].sort(),
    )
    expect(await ids(admin)).toContain(SYSTEM_BUCKET_IDS.admin)
  })
})

describe('a user bucket', () => {
  it('is created owned by the caller and listed only to its owner and grantees', async () => {
    const { service } = await setup()
    const made = await service.create({
      name: 'Family',
      glyph: 'home',
      grants: [{ userId: 'bob', level: 'receive' }],
      caller: ann,
    })
    expect(made).toMatchObject({ ownerUserId: 'ann', system: false, canManage: true })
    const seen = async (c: CapCaller) =>
      (await service.list({ caller: c })).buckets.some((b) => b.id === made.id)
    expect(await seen(ann)).toBe(true)
    expect(await seen(bob)).toBe(true)
    expect(await seen(eve)).toBe(false)
  })

  it('lets only a manager change it: a receive grantee and a stranger are refused, and the stranger cannot tell it exists', async () => {
    const { service } = await setup()
    const made = await service.create({
      name: 'Family',
      glyph: 'home',
      grants: [
        { userId: 'bob', level: 'receive' },
        { userId: 'cat', level: 'manage' },
      ],
      caller: ann,
    })
    await expect(service.update({ id: made.id, name: 'X', caller: bob })).rejects.toThrow(
      /cannot do this/i,
    )
    await expect(service.update({ id: made.id, name: 'X', caller: eve })).rejects.toThrow(
      /not found/i,
    )
    const cat: CapCaller = { userId: 'cat', isAdmin: false }
    expect((await service.update({ id: made.id, name: 'Kin', caller: cat })).name).toBe('Kin')
  })

  it('is deleted by its owner or an administrator, not by a manage grantee', async () => {
    const { service } = await setup()
    const made = await service.create({
      name: 'F',
      glyph: 'home',
      grants: [{ userId: 'cat', level: 'manage' }],
      caller: ann,
    })
    await expect(
      service.delete({ id: made.id, caller: { userId: 'cat', isAdmin: false } }),
    ).rejects.toThrow(/cannot do this/i)
    await expect(service.delete({ id: made.id, caller: ann })).resolves.toEqual({ deleted: true })
  })
})

describe('my state', () => {
  it('is per user: a mute and a custom name change only the caller view', async () => {
    const { service } = await setup()
    const made = await service.create({
      name: 'Family',
      glyph: 'home',
      grants: [{ userId: 'bob', level: 'receive' }],
      caller: ann,
    })
    const mine = await service.setMyState({
      id: made.id,
      muted: true,
      customName: 'Casa',
      caller: bob,
    })
    expect(mine).toMatchObject({ muted: true, customName: 'Casa', name: 'Family' })
    const owner = (await service.list({ caller: ann })).buckets.find((b) => b.id === made.id)
    expect(owner).toMatchObject({ muted: false, customName: null })
    expect(await service.setMyState({ id: made.id, customName: null, caller: bob })).toMatchObject({
      muted: true,
      customName: null,
    })
  })

  it('mutes in each mode, and a legacy muted flag means forever or off', async () => {
    const { service } = await setup()
    const made = await service.create({
      name: 'Family',
      glyph: 'home',
      grants: [{ userId: 'bob', level: 'receive' }],
      caller: ann,
    })
    const until = await service.setMyState({
      id: made.id,
      mute: { mode: 'until', until: 1_000 + 3_600_000 },
      caller: bob,
    })
    expect(until).toMatchObject({ muted: true, mutedUntil: 1_000 + 3_600_000 })
    expect(
      await service.setMyState({ id: made.id, mute: { mode: 'forever' }, caller: bob }),
    ).toMatchObject({
      muted: true,
      mutedUntil: null,
    })
    expect(
      await service.setMyState({ id: made.id, mute: { mode: 'off' }, caller: bob }),
    ).toMatchObject({
      muted: false,
      mutedUntil: null,
    })
    expect(await service.setMyState({ id: made.id, muted: true, caller: bob })).toMatchObject({
      muted: true,
      mutedUntil: null,
    })
    expect(await service.setMyState({ id: made.id, muted: false, caller: bob })).toMatchObject({
      muted: false,
      mutedUntil: null,
    })
    expect(
      await service.setMyState({
        id: made.id,
        muted: false,
        mute: { mode: 'forever' },
        caller: bob,
      }),
    ).toMatchObject({ muted: true })
  })

  it('refuses an until in the past or more than 366 days ahead', async () => {
    const { service } = await setup()
    const made = await service.create({ name: 'F', glyph: 'home', caller: ann })
    for (const until of [1_000, 999, 1_000 + 367 * 86_400_000]) {
      await expect(
        service.setMyState({ id: made.id, mute: { mode: 'until', until }, caller: ann }),
      ).rejects.toThrow(/mute/i)
    }
  })

  it('a mute-only call leaves the custom name, and a name-only call leaves the mute', async () => {
    const { service } = await setup()
    const made = await service.create({ name: 'F', glyph: 'home', caller: ann })
    await service.setMyState({ id: made.id, customName: 'Casa', caller: ann })
    expect(
      await service.setMyState({ id: made.id, mute: { mode: 'forever' }, caller: ann }),
    ).toMatchObject({ customName: 'Casa', muted: true })
    expect(await service.setMyState({ id: made.id, customName: 'Dom', caller: ann })).toMatchObject(
      {
        muted: true,
        mutedUntil: null,
      },
    )
  })

  it('a stored legacy row (muted, no mutedUntil) reads muted forever, also after a name-only call', async () => {
    const { service, store } = await setup()
    const made = await service.create({ name: 'F', glyph: 'home', caller: ann })
    await store.putState({ bucketId: made.id, userId: 'ann', muted: true, customName: null })
    const listed = (await service.list({ caller: ann })).buckets.find((b) => b.id === made.id)
    expect(listed).toMatchObject({ muted: true, mutedUntil: null })
    expect(
      await service.setMyState({ id: made.id, customName: 'Casa', caller: ann }),
    ).toMatchObject({
      muted: true,
      mutedUntil: null,
      customName: 'Casa',
    })
  })

  it('a mute that has expired reads as not muted, with no write', async () => {
    const { service, tick } = await setup()
    const made = await service.create({ name: 'F', glyph: 'home', caller: ann })
    await service.setMyState({ id: made.id, mute: { mode: 'until', until: 2_000 }, caller: ann })
    tick(5_000)
    const view = (await service.list({ caller: ann })).buckets.find((b) => b.id === made.id)
    expect(view).toMatchObject({ muted: false, mutedUntil: null })
  })

  it('refuses a bucket the caller cannot see', async () => {
    const { service } = await setup()
    const made = await service.create({ name: 'F', glyph: 'home', caller: ann })
    await expect(service.setMyState({ id: made.id, muted: true, caller: eve })).rejects.toThrow(
      /not found/i,
    )
  })
})

describe('sendMessage', () => {
  it('is for a manager only: a receive grantee is refused and nothing is delivered', async () => {
    const { service, deliver } = await setup()
    const made = await service.create({
      name: 'F',
      glyph: 'home',
      grants: [{ userId: 'bob', level: 'receive' }],
      caller: ann,
    })
    await expect(
      service.sendMessage({ id: made.id, message: { body: 'hi' }, caller: bob }),
    ).rejects.toThrow(/cannot do this/i)
    expect(deliver).not.toHaveBeenCalled()
    await expect(
      service.sendMessage({ id: SYSTEM_BUCKET_IDS.regular, message: { body: 'x' }, caller: ann }),
    ).rejects.toThrow(/cannot do this/i)
    await expect(
      service.sendMessage({ id: made.id, message: { body: 'hi' }, caller: ann }),
    ).resolves.toEqual({ sent: 2, failed: 0, muted: 1, skipped: 0 })
  })

  it('is limited per bucket and refills with time', async () => {
    const { service, deliver, tick } = await setup()
    const made = await service.create({ name: 'F', glyph: 'home', caller: ann })
    for (let i = 0; i < 5; i += 1) {
      await service.sendMessage({ id: made.id, message: { body: `m${i}` }, caller: ann })
    }
    await expect(
      service.sendMessage({ id: made.id, message: { body: 'one more' }, caller: ann }),
    ).rejects.toThrow(/too many/i)
    expect(deliver).toHaveBeenCalledTimes(5)
    tick(7_000)
    await expect(
      service.sendMessage({ id: made.id, message: { body: 'again' }, caller: ann }),
    ).resolves.toBeDefined()
  })
})

describe('receivedBy', () => {
  it('answers the buckets that REACH the user - owned, granted at any level, system - and not the ones that are merely manageable', async () => {
    const { service } = await setup()
    const shared = await service.create({
      name: 'Family',
      glyph: 'home',
      grants: [{ userId: 'bob', level: 'receive' }],
      caller: ann,
    })
    const private_ = await service.create({ name: 'Mine', glyph: 'home', caller: ann })
    // Bob only RECEIVES the shared bucket: he may not post to it (usableBy), yet it reaches him.
    expect((await service.usableBy({ userId: 'bob' })).bucketIds).not.toContain(shared.id)
    const bobs = await service.receivedBy({ userId: 'bob' })
    expect(bobs.bucketIds).toContain(shared.id)
    expect(bobs.targetIds).toContain(`dominevo-bucket-${shared.id}`)
    expect(bobs.bucketIds).not.toContain(private_.id)
    // The owner receives their own; an administrator manages every bucket but is not reached by
    // another person's private one.
    expect((await service.receivedBy({ userId: 'ann' })).bucketIds).toEqual(
      expect.arrayContaining([shared.id, private_.id]),
    )
    expect((await service.receivedBy({ userId: 'root' })).bucketIds).not.toContain(private_.id)
    // A non-admin naming someone else gets their own answer, never the other person's.
    expect((await service.receivedBy({ userId: 'ann', caller: eve })).bucketIds).not.toContain(
      private_.id,
    )
    expect((await service.receivedBy({ userId: 'ghost' })).bucketIds).toEqual([])
  })
})

describe('usableBy', () => {
  it("answers the caller's own buckets and never another user's unless the caller is an administrator or in-process", async () => {
    const { service } = await setup()
    const made = await service.create({
      name: 'F',
      glyph: 'home',
      grants: [{ userId: 'bob', level: 'manage' }],
      caller: ann,
    })
    const own = await service.usableBy({ caller: bob })
    expect(own.bucketIds).toEqual([made.id])
    expect(own.targetIds).toEqual([`dominevo-bucket-${made.id}`])
    // A non-admin naming someone else gets their own answer, never the other person's.
    const nosy = await service.usableBy({ userId: 'ann', caller: eve })
    expect(nosy.bucketIds).toEqual([])
    // An in-process caller (no session) names the user.
    const forBob = await service.usableBy({ userId: 'bob' })
    expect(forBob.bucketIds).toEqual([made.id])
  })
})

const cat: CapCaller = { userId: 'cat', isAdmin: false }

describe('who may share a bucket', () => {
  it("a grant to every user is refused to a non-admin on create and update, allowed to an administrator, and a '*' already there may be kept", async () => {
    const { service } = await setup()
    const everyone = [{ userId: '*', level: 'receive' as const }]
    await expect(
      service.create({ name: 'All', glyph: 'home', grants: everyone, caller: ann }),
    ).rejects.toThrow(/every user/i)
    const mine = await service.create({ name: 'Mine', glyph: 'home', caller: ann })
    await expect(service.update({ id: mine.id, grants: everyone, caller: ann })).rejects.toThrow(
      /every user/i,
    )
    const shared = await service.create({
      name: 'All',
      glyph: 'home',
      grants: everyone,
      caller: admin,
    })
    expect(shared.grants).toEqual(everyone)
    await service.update({
      id: shared.id,
      grants: [...everyone, { userId: 'bob', level: 'receive' }],
      caller: admin,
    })
    const owned = await service.create({
      name: 'Owned',
      glyph: 'home',
      grants: everyone,
      caller: admin,
    })
    expect(owned.ownerUserId).toBe('root')
  })

  it('only the owner or an administrator changes the grants: a manage grantee may rename but not re-share', async () => {
    const { service } = await setup()
    const made = await service.create({
      name: 'Fam',
      glyph: 'home',
      grants: [{ userId: 'cat', level: 'manage' }],
      caller: ann,
    })
    await expect(
      service.update({ id: made.id, grants: [{ userId: 'eve', level: 'receive' }], caller: cat }),
    ).rejects.toThrow(/owner of a bucket or an administrator/i)
    expect((await service.update({ id: made.id, name: 'Kin', caller: cat })).name).toBe('Kin')
    expect(
      (
        await service.update({
          id: made.id,
          grants: [{ userId: 'eve', level: 'receive' }],
          caller: admin,
        })
      ).grants,
    ).toEqual([{ userId: 'eve', level: 'receive' }])
  })

  it('refuses a grant to a user that does not exist', async () => {
    const { service } = await setup()
    await expect(
      service.create({
        name: 'Ghost',
        glyph: 'home',
        grants: [{ userId: 'nobody', level: 'receive' }],
        caller: ann,
      }),
    ).rejects.toThrow(/does not exist/i)
    const made = await service.create({ name: 'Real', glyph: 'home', caller: ann })
    await expect(
      service.update({ id: made.id, grants: [{ userId: 'nobody', level: 'manage' }], caller: ann }),
    ).rejects.toThrow(/does not exist/i)
  })
})

describe('list privacy', () => {
  it('shows the grants to a manager, and only the own grant to a receiver', async () => {
    const { service } = await setup()
    const made = await service.create({
      name: 'Fam',
      glyph: 'home',
      grants: [
        { userId: 'bob', level: 'receive' },
        { userId: 'cat', level: 'manage' },
      ],
      caller: ann,
    })
    const find = async (c: CapCaller) =>
      (await service.list({ caller: c })).buckets.find((b) => b.id === made.id)
    expect((await find(ann))?.grants).toHaveLength(2)
    expect((await find(cat))?.grants).toHaveLength(2)
    expect((await find(bob))?.grants).toEqual([{ userId: 'bob', level: 'receive' }])
  })

  it("does not list another person's private bucket to an administrator, but lists the system ones", async () => {
    const { service } = await setup()
    const made = await service.create({ name: 'Private', glyph: 'home', caller: ann })
    const ids = (await service.list({ caller: admin })).buckets.map((b) => b.id)
    expect(ids).not.toContain(made.id)
    expect(ids).toContain(SYSTEM_BUCKET_IDS.admin)
    // The administrator still reaches it by id, to moderate it.
    await expect(service.delete({ id: made.id, caller: admin })).resolves.toEqual({ deleted: true })
  })
})

describe('system names and limits', () => {
  it('refuses a user bucket named like a system one, ignoring case and spaces', async () => {
    const { service } = await setup()
    for (const name of ['Alarm', ' alarm ', 'ADMIN', 'regular']) {
      await expect(service.create({ name, glyph: 'bell', caller: ann })).rejects.toThrow(
        /reserved/i,
      )
    }
    const made = await service.create({ name: 'Garage', glyph: 'bell', caller: ann })
    await expect(service.update({ id: made.id, name: 'Admin', caller: ann })).rejects.toThrow(
      /reserved/i,
    )
  })

  it('caps the buckets one person owns, and exempts an administrator', async () => {
    const { service } = await setup()
    for (let i = 0; i < BUCKET_MAX_PER_OWNER; i += 1) {
      await service.create({ name: `B${i}`, glyph: 'bell', caller: ann })
    }
    await expect(service.create({ name: 'one more', glyph: 'bell', caller: ann })).rejects.toThrow(
      /most buckets/i,
    )
    await expect(
      service.create({ name: 'bob ok', glyph: 'bell', caller: bob }),
    ).resolves.toBeDefined()
    for (let i = 0; i <= BUCKET_MAX_PER_OWNER; i += 1) {
      await service.create({ name: `A${i}`, glyph: 'bell', caller: admin })
    }
  })

  it('limits one sender across buckets on top of the per-bucket limit', async () => {
    const { service, deliver } = await setup({ senderBurst: 3 })
    const a = await service.create({ name: 'A', glyph: 'bell', caller: ann })
    const b = await service.create({ name: 'B', glyph: 'bell', caller: ann })
    const c = await service.create({ name: 'C', glyph: 'bell', caller: ann })
    const d = await service.create({ name: 'D', glyph: 'bell', caller: ann })
    for (const bucket of [a, b, c]) {
      await service.sendMessage({ id: bucket.id, message: { body: 'x' }, caller: ann })
    }
    await expect(
      service.sendMessage({ id: d.id, message: { body: 'x' }, caller: ann }),
    ).rejects.toThrow(/too many/i)
    expect(deliver).toHaveBeenCalledTimes(3)
  })
})

describe('external posts in the history', () => {
  it('keeps a post with each recipient outcome: a recipient and the sender read it, a stranger does not, an administrator reads every recipient', async () => {
    const { service } = await setup()
    const made = await service.create({
      name: 'Fam',
      glyph: 'home',
      grants: [
        { userId: 'bob', level: 'receive' },
        { userId: 'cat', level: 'receive' },
      ],
      caller: ann,
    })
    await service.sendMessage({
      id: made.id,
      message: { title: 'Door', body: 'Open', priority: 4 },
      caller: ann,
    })
    const read = async (input: Parameters<typeof service.history>[0]) =>
      (await service.history(input)).posts
    const forBob = await read({ limit: 10, caller: bob })
    expect(forBob).toHaveLength(1)
    expect(forBob[0]).toMatchObject({
      bucketId: made.id,
      bucketName: 'Fam',
      title: 'Door',
      body: 'Open',
      priority: 4,
      senderUserId: 'ann',
      mine: { userId: 'bob', status: 'sent' },
      recipients: [],
    })
    expect((await read({ limit: 10, caller: cat }))[0]?.mine?.status).toBe('muted')
    expect(await read({ limit: 10, caller: eve })).toEqual([])
    expect(await read({ limit: 10, caller: ann })).toHaveLength(1)
    const all = await read({ limit: 10, all: true, caller: admin })
    expect(all[0]?.recipients.map((r) => r.userId).sort()).toEqual(['bob', 'cat'])
    // A non-admin asking for everyone, or for another person, gets only their own.
    expect(await read({ limit: 10, all: true, caller: eve })).toEqual([])
    expect(await read({ limit: 10, userId: 'bob', caller: eve })).toEqual([])
    // In-process (the notification center): one named user.
    expect(await read({ limit: 10, userId: 'bob' })).toHaveLength(1)
  })
})

describe('usableBy for a named user', () => {
  it('resolves an administrator by the hub account, and answers nothing for an unknown or disabled user', async () => {
    const { service } = await setup()
    const made = await service.create({ name: 'Priv', glyph: 'home', caller: ann })
    const forRoot = await service.usableBy({ userId: 'root' })
    expect(forRoot.bucketIds).toContain(made.id)
    expect(forRoot.bucketIds).toContain(SYSTEM_BUCKET_IDS.alarm)
    // The audiences are administrator-authored: an administrator is offered them, a user is not.
    expect(forRoot.targetIds).toEqual(
      expect.arrayContaining([
        'dominevo-audience-default',
        'dominevo-audience-admins',
        'dominevo-audience-device',
      ]),
    )
    expect((await service.usableBy({ userId: 'bob' })).targetIds).not.toContain(
      'dominevo-audience-default',
    )
    expect((await service.usableBy({ userId: 'ghost' })).bucketIds).toEqual([])
  })
})
