/**
 * The `notification-buckets` cap provider (planning#1042): every method keys on the caller, system
 * buckets are seeded once and never overwritten, and a post is limited per bucket.
 */
import { type CapCaller, SYSTEM_BUCKET_IDS, makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { personalDeviceBucketRecordKinds } from '../buckets/bucket-records.js'
import { BucketSendLimiter } from '../buckets/bucket-send-limiter.js'
import { BucketService } from '../buckets/bucket-service.js'
import { BucketStore } from '../buckets/bucket-store.js'
import { spyLogger } from './push-test-support.js'

const admin: CapCaller = { userId: 'root', isAdmin: true }
const ann: CapCaller = { userId: 'ann', isAdmin: false }
const bob: CapCaller = { userId: 'bob', isAdmin: false }
const eve: CapCaller = { userId: 'eve', isAdmin: false }

async function setup() {
  const memory = makeInMemoryRecords('provider-personal-devices', { now: () => 1_000 })
  await memory.records.declare(personalDeviceBucketRecordKinds)
  const store = BucketStore.of(memory.records)
  await store.seedSystemBuckets(1_000)
  let clock = 1_000
  let n = 0
  const deliver = vi.fn(async () => ({ sent: 2, failed: 0, muted: 1, skipped: 0 }))
  const service = new BucketService({
    store,
    deliver,
    limiter: new BucketSendLimiter(),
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
    expect(await ids(ann)).toEqual([SYSTEM_BUCKET_IDS.alarm, SYSTEM_BUCKET_IDS.regular].sort())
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
