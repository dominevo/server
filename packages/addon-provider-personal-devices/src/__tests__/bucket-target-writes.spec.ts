/**
 * The `dominevo-bucket` target kind is creatable (planning#1245): Add / edit / delete on it go to
 * the bucket service as the caller, so the per-person limit, the reserved names and the system
 * bucket protections are the service's, not a copy. Disarm: make `createInstance` refuse again
 * and the round trip and the limit rows fail; drop `bucketWrites` and the creatable row fails.
 */
import {
  BUCKET_MAX_PER_OWNER,
  BUCKET_TARGET_KIND,
  type CapCaller,
  type IIntegrationInstancesProvider,
  SYSTEM_BUCKET_IDS,
  bucketTargetId,
  makeInMemoryRecords,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { BucketPostStore } from '../buckets/bucket-post-store.js'
import { personalDeviceBucketRecordKinds } from '../buckets/bucket-records.js'
import { BucketSendLimiter } from '../buckets/bucket-send-limiter.js'
import { BucketService } from '../buckets/bucket-service.js'
import { BucketStore } from '../buckets/bucket-store.js'
import { DOMINEVO_APP_KIND } from '../notify/app-target-kind.js'
import { buildAppTargetInstances } from '../notify/app-target-instances.js'
import { spyLogger } from './push-test-support.js'

const admin: CapCaller = { userId: 'root', isAdmin: true }
const ann: CapCaller = { userId: 'ann', isAdmin: false }

const bob: CapCaller = { userId: 'bob', isAdmin: false }

async function setup(): Promise<{
  readonly door: IIntegrationInstancesProvider
  readonly store: BucketStore
  readonly touched: () => number
}> {
  const memory = makeInMemoryRecords('provider-personal-devices', { now: () => 1_000 })
  await memory.records.declare(personalDeviceBucketRecordKinds)
  const store = BucketStore.of(memory.records)
  await store.seedSystemBuckets(1_000)
  let n = 0
  let calls = 0
  const real = new BucketService({
    store,
    posts: BucketPostStore.of(memory.records),
    deliver: async () => ({
      summary: { sent: 0, failed: 0, muted: 0, skipped: 0 },
      recipients: [],
    }),
    users: async () =>
      [admin, ann, bob].map((c) => ({ id: c.userId, isAdmin: c.isAdmin, disabled: false })),
    limiter: new BucketSendLimiter(),
    senderLimiter: new BucketSendLimiter(),
    now: () => 1_000,
    newId: () => `bucket-${(n += 1)}`,
    logger: spyLogger(),
  })
  const service = {
    create: (...a: Parameters<typeof real.create>) => ((calls += 1), real.create(...a)),
    update: (...a: Parameters<typeof real.update>) => ((calls += 1), real.update(...a)),
    delete: (...a: Parameters<typeof real.delete>) => ((calls += 1), real.delete(...a)),
  }
  const door = buildAppTargetInstances({
    logger: spyLogger(),
    registrations: async () => [],
    device: async () => null,
    test: async () => ({ success: true }),
    buckets: () => store.list(),
    bucketWrites: service,
  })
  return { door, store, touched: () => calls }
}

describe('dominevo-bucket writes', () => {
  it('the bucket kind is creatable, the app kind is not', async () => {
    const { door } = await setup()
    const kinds = (await door.describe()).kinds ?? []
    expect(kinds.find((k) => k.id === BUCKET_TARGET_KIND)?.creatable).toBe(true)
    expect(kinds.find((k) => k.id === DOMINEVO_APP_KIND)?.creatable).toBe(false)
  })

  it('creates, round-trips the form, updates and deletes through the bucket service', async () => {
    const { door, store } = await setup()
    const { id } = await door.createInstance({
      name: 'Garage',
      kind: BUCKET_TARGET_KIND,
      values: { glyph: 'car', color: '#112233' },
      caller: admin,
    })
    expect(id).toBe(bucketTargetId('bucket-1'))
    expect(await store.get('bucket-1')).toMatchObject({
      name: 'Garage',
      glyph: 'car',
      color: '#112233',
      ownerUserId: 'root',
    })
    const shown = await door.getInstance({ id, caller: admin })
    expect(shown?.formValues).toEqual({ glyph: 'car', color: '#112233' })
    await door.updateInstance({
      id,
      name: 'Garage 2',
      values: { glyph: 'home', color: '#112233' },
      caller: admin,
    })
    expect(await store.get('bucket-1')).toMatchObject({ name: 'Garage 2', glyph: 'home' })
    await door.deleteInstance({ id, caller: admin })
    expect(await store.get('bucket-1')).toBeNull()
  })

  it('refuses a non-admin who already owns the maximum, with the typed code', async () => {
    const { door } = await setup()
    for (let i = 0; i < BUCKET_MAX_PER_OWNER; i += 1) {
      await door.createInstance({
        name: `B${i}`,
        kind: BUCKET_TARGET_KIND,
        values: { glyph: 'bell' },
        caller: ann,
      })
    }
    await expect(
      door.createInstance({ name: 'One more', kind: BUCKET_TARGET_KIND, caller: ann }),
    ).rejects.toMatchObject({ i18nCode: 'notification-bucket.too-many-buckets' })
  })

  it('refuses a reserved name', async () => {
    const { door } = await setup()
    await expect(
      door.createInstance({ name: 'Alarm', kind: BUCKET_TARGET_KIND, caller: ann }),
    ).rejects.toMatchObject({ i18nCode: 'notification-bucket.name-reserved' })
  })

  it('lets a non-admin owner edit and delete their own bucket target', async () => {
    const { door, store } = await setup()
    const { id } = await door.createInstance({
      name: 'Mine',
      kind: BUCKET_TARGET_KIND,
      caller: ann,
    })
    await door.updateInstance({ id, name: 'Mine 2', values: {}, caller: ann })
    expect((await store.get('bucket-1'))?.name).toBe('Mine 2')
    await door.deleteInstance({ id, caller: ann })
    expect(await store.get('bucket-1')).toBeNull()
  })

  it('cannot delete a system bucket, not even as an administrator', async () => {
    const { door, store } = await setup()
    await expect(
      door.deleteInstance({ id: bucketTargetId(SYSTEM_BUCKET_IDS.alarm), caller: admin }),
    ).rejects.toMatchObject({ i18nCode: 'notification-bucket.system-bucket' })
    expect(await store.get(SYSTEM_BUCKET_IDS.alarm)).not.toBeNull()
  })

  it('refuses an invalid glyph by name', async () => {
    const { door } = await setup()
    await expect(
      door.createInstance({
        name: 'X',
        kind: BUCKET_TARGET_KIND,
        values: { glyph: 'nope' },
        caller: admin,
      }),
    ).rejects.toMatchObject({ i18nCode: 'notification-bucket.invalid-field' })
  })

  describe('authorization', () => {
    it("another person's private bucket is not-found to a non-admin, for update and delete", async () => {
      const { door, store } = await setup()
      const { id } = await door.createInstance({
        name: 'Hers',
        kind: BUCKET_TARGET_KIND,
        caller: ann,
      })
      await expect(
        door.updateInstance({ id, name: 'Mine now', values: {}, caller: bob }),
      ).rejects.toMatchObject({ i18nCode: 'notification-bucket.not-found' })
      await expect(door.deleteInstance({ id, caller: bob })).rejects.toMatchObject({
        i18nCode: 'notification-bucket.not-found',
      })
      expect((await store.get('bucket-1'))?.name).toBe('Hers')
    })

    it('a bucket a non-admin can see but not manage is not-allowed', async () => {
      const { door, store } = await setup()
      const { id } = await door.createInstance({
        name: 'Shared',
        kind: BUCKET_TARGET_KIND,
        caller: ann,
      })
      const bucket = (await store.get('bucket-1'))!
      await store.put({ ...bucket, grants: [{ userId: 'bob', level: 'receive' }] })
      await expect(
        door.updateInstance({ id, name: 'X', values: {}, caller: bob }),
      ).rejects.toMatchObject({ i18nCode: 'notification-bucket.not-allowed' })
      await expect(door.deleteInstance({ id, caller: bob })).rejects.toMatchObject({
        i18nCode: 'notification-bucket.not-allowed',
      })
    })

    it('a non-admin cannot update a system bucket', async () => {
      const { door } = await setup()
      await expect(
        door.updateInstance({
          id: bucketTargetId(SYSTEM_BUCKET_IDS.alarm),
          name: 'X',
          values: {},
          caller: bob,
        }),
      ).rejects.toMatchObject({ i18nCode: 'notification-bucket.not-allowed' })
    })

    it('a manage grantee updates but cannot delete', async () => {
      const { door, store } = await setup()
      const { id } = await door.createInstance({
        name: 'Team',
        kind: BUCKET_TARGET_KIND,
        caller: ann,
      })
      const bucket = (await store.get('bucket-1'))!
      await store.put({ ...bucket, grants: [{ userId: 'bob', level: 'manage' }] })
      await door.updateInstance({ id, name: 'Team 2', values: {}, caller: bob })
      expect((await store.get('bucket-1'))?.name).toBe('Team 2')
      await expect(door.deleteInstance({ id, caller: bob })).rejects.toMatchObject({
        i18nCode: 'notification-bucket.not-allowed',
      })
      expect(await store.get('bucket-1')).not.toBeNull()
    })

    it('a missing caller is refused before the service is touched', async () => {
      const { door, touched } = await setup()
      await expect(door.createInstance({ name: 'X', kind: BUCKET_TARGET_KIND })).rejects.toThrow()
      const id = bucketTargetId(SYSTEM_BUCKET_IDS.alarm)
      await expect(door.updateInstance({ id, name: 'X', values: {} })).rejects.toThrow()
      await expect(door.deleteInstance({ id })).rejects.toThrow()
      expect(touched()).toBe(0)
    })
  })
})

describe('what each target allows (planning#1245)', () => {
  it('a phone target allows nothing, a system bucket edit only, a user bucket both', async () => {
    const memory = makeInMemoryRecords('provider-personal-devices', { now: () => 1_000 })
    await memory.records.declare(personalDeviceBucketRecordKinds)
    const store = BucketStore.of(memory.records)
    await store.seedSystemBuckets(1_000)
    await store.put({
      id: 'mine',
      name: 'Mine',
      glyph: 'bell',
      color: '#112233',
      system: false,
      ownerUserId: 'root',
      grants: [],
      createdAt: 1,
      updatedAt: 1,
    })
    const door = buildAppTargetInstances({
      logger: spyLogger(),
      registrations: async () => [7],
      device: async () => ({ name: 'Phone', ownerUserId: 'root' }),
      test: async () => ({ success: true }),
      buckets: () => store.list(),
    })
    const rows = await door.listInstances({})
    const allows = (id: string) => rows.find((row) => row.id === id)?.allows
    expect(allows('dominevo-app-7')).toEqual({ edit: false, delete: false })
    expect(allows(bucketTargetId(SYSTEM_BUCKET_IDS.alarm))).toEqual({ edit: true, delete: false })
    expect(allows(bucketTargetId('mine'))).toEqual({ edit: true, delete: true })
  })
})
