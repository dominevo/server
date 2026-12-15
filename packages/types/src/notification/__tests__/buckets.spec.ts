import { describe, expect, it } from 'vitest'
import {
  BucketMessageSchema,
  type NotificationBucket,
  SYSTEM_BUCKET_IDS,
  bucketIdOfTarget,
  bucketManagedBy,
  bucketReaches,
  bucketTargetId,
  bucketVisibleTo,
} from '../buckets.js'

const base = { glyph: 'bell', color: '#112233', createdAt: 1, updatedAt: 1 } as const
const admin = { userId: 'a', isAdmin: true }
const ann = { userId: 'ann', isAdmin: false }
const bob = { userId: 'bob', isAdmin: false }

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
const mine: NotificationBucket = {
  ...base,
  id: 'b1',
  name: 'Family',
  system: false,
  ownerUserId: 'ann',
  grants: [{ userId: 'bob', level: 'receive' }],
}

describe('bucket rights', () => {
  it('the Admin bucket reaches administrators only, and only they post', () => {
    expect(bucketReaches(adminBucket, admin)).toBe(true)
    expect(bucketReaches(adminBucket, ann)).toBe(false)
    expect(bucketManagedBy(adminBucket, ann)).toBe(false)
  })

  it('Regular reaches every user but only an administrator posts', () => {
    expect(bucketReaches(regular, ann)).toBe(true)
    expect(bucketManagedBy(regular, ann)).toBe(false)
    expect(bucketManagedBy(regular, admin)).toBe(true)
  })

  it('a user bucket reaches its owner and grantees; only manage posts', () => {
    expect(bucketReaches(mine, ann)).toBe(true)
    expect(bucketReaches(mine, bob)).toBe(true)
    expect(bucketManagedBy(mine, bob)).toBe(false)
    expect(bucketManagedBy(mine, ann)).toBe(true)
    expect(bucketReaches(mine, { userId: 'eve', isAdmin: false })).toBe(false)
    expect(bucketVisibleTo(mine, { userId: 'eve', isAdmin: false })).toBe(false)
  })

  it("a '*' grant is every user, and manage wins over receive", () => {
    const shared: NotificationBucket = {
      ...mine,
      grants: [
        { userId: '*', level: 'receive' },
        { userId: 'bob', level: 'manage' },
      ],
    }
    expect(bucketReaches(shared, { userId: 'eve', isAdmin: false })).toBe(true)
    expect(bucketManagedBy(shared, bob)).toBe(true)
    expect(bucketManagedBy(shared, { userId: 'eve', isAdmin: false })).toBe(false)
  })

  it('the target id round-trips and refuses a foreign one', () => {
    expect(bucketIdOfTarget(bucketTargetId('b1'))).toBe('b1')
    expect(bucketIdOfTarget('dominevo-app-5')).toBeNull()
    expect(bucketIdOfTarget('dominevo-bucket-')).toBeNull()
  })
})

describe('a posted message click url', () => {
  const accepted = (clickUrl: string) =>
    BucketMessageSchema.safeParse({ body: 'x', clickUrl }).success

  it('is https only', () => {
    expect(accepted('https://example.com/door')).toBe(true)
    for (const bad of [
      'javascript:alert(1)',
      'intent://scan#Intent;scheme=zxing;end',
      'file:///etc/passwd',
      'data:text/html,<script>1</script>',
      'http://example.com',
      'myapp://open',
      'not a url',
    ]) {
      expect(accepted(bad)).toBe(false)
    }
  })
})

describe('bucket image (planning#1281)', () => {
  it('accepts a 12-hex hash of image/png and refuses anything else', async () => {
    const { BucketImageSchema, bucketImagePushRef } = await import('../buckets.js')
    const ok = { hash: '0123456789ab', mime: 'image/png' }
    expect(BucketImageSchema.safeParse(ok).success).toBe(true)
    expect(bucketImagePushRef(BucketImageSchema.parse(ok))).toBe('asset:0123456789ab')
    for (const hash of [
      '0123456789a',
      '0123456789abc',
      '0123456789AB',
      '../etc/passwd',
      '0123456789a/',
    ]) {
      expect(BucketImageSchema.safeParse({ hash, mime: 'image/png' }).success).toBe(false)
    }
    expect(BucketImageSchema.safeParse({ hash: ok.hash, mime: 'image/jpeg' }).success).toBe(false)
  })
})
