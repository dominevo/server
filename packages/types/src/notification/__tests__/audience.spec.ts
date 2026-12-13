import { describe, expect, it } from 'vitest'
import {
  NOTIFICATION_AUDIENCES,
  audienceDeviceFallback,
  audienceOfTarget,
  audienceTargetId,
  categoryForTarget,
  legacyAudienceTargetId,
  legacySystemBucketRoute,
  resolveAudience,
} from '../audience.js'
import { type NotificationBucket, SYSTEM_BUCKET_IDS, bucketTargetId } from '../buckets.js'

const admin = { userId: 'root', isAdmin: true }
const ann = { userId: 'ann', isAdmin: false }
const base = {
  glyph: 'home',
  color: '#112233',
  createdAt: 1,
  updatedAt: 1,
} as const
const family: NotificationBucket = {
  ...base,
  id: 'fam',
  name: 'Family',
  system: false,
  ownerUserId: 'bob',
  grants: [{ userId: 'ann', level: 'receive' }],
}
const systemRow = (id: string): NotificationBucket => ({
  ...base,
  id,
  name: 'x',
  system: true,
  ownerUserId: null,
  grants: [],
})

describe('audience target ids', () => {
  it('round-trip, and a bucket or app target is not one', () => {
    for (const audience of NOTIFICATION_AUDIENCES) {
      expect(audienceOfTarget(audienceTargetId(audience))).toBe(audience)
    }
    expect(audienceTargetId('default')).toBe('dominevo-audience-default')
    expect(audienceOfTarget('dominevo-audience-nobody')).toBeNull()
    expect(audienceOfTarget(bucketTargetId('fam'))).toBeNull()
    expect(audienceOfTarget('dominevo-app-4')).toBeNull()
  })
})

describe('resolveAudience', () => {
  it('default: a system-category notification reaches admins only, everything else everyone', () => {
    const t = { audience: 'default' } as const
    expect(resolveAudience(t, { category: 'system' }, ann)).toBe(false)
    expect(resolveAudience(t, { category: 'system' }, admin)).toBe(true)
    expect(resolveAudience(t, {}, ann)).toBe(false)
    for (const category of ['alarm', 'detections', 'media'] as const) {
      expect(resolveAudience(t, { category }, ann)).toBe(true)
    }
  })

  it('admins: administrators whatever the category', () => {
    const t = { audience: 'admins' } as const
    expect(resolveAudience(t, { category: 'detections' }, ann)).toBe(false)
    expect(resolveAudience(t, { category: 'detections' }, admin)).toBe(true)
  })

  it('device: everyone when the notification names a device, admins when it does not', () => {
    const t = { audience: 'device' } as const
    expect(resolveAudience(t, { category: 'detections', deviceId: 7 }, ann)).toBe(true)
    expect(resolveAudience(t, { category: 'detections' }, ann)).toBe(false)
    expect(resolveAudience(t, { category: 'detections' }, admin)).toBe(true)
    expect(audienceDeviceFallback(t, { deviceId: 7 })).toBe(false)
    expect(audienceDeviceFallback(t, {})).toBe(true)
    expect(audienceDeviceFallback({ audience: 'default' }, {})).toBe(false)
  })

  it('a personal group reaches its owner and grantees, whatever the category', () => {
    expect(resolveAudience(family, { category: 'system' }, ann)).toBe(true)
    expect(resolveAudience(family, { category: 'system' }, { userId: 'eve', isAdmin: false })).toBe(
      false,
    )
    expect(resolveAudience(family, { category: 'alarm' }, { userId: 'bob', isAdmin: false })).toBe(
      true,
    )
  })

  it('a legacy system bucket resolves as its alias: Admin to admins, the rest to the default', () => {
    expect(resolveAudience(systemRow(SYSTEM_BUCKET_IDS.admin), {}, ann)).toBe(false)
    expect(resolveAudience(systemRow(SYSTEM_BUCKET_IDS.admin), {}, admin)).toBe(true)
    expect(resolveAudience(systemRow(SYSTEM_BUCKET_IDS.regular), {}, ann)).toBe(true)
    expect(resolveAudience(systemRow(SYSTEM_BUCKET_IDS.alarm), {}, ann)).toBe(true)
  })
})

describe('categoryForTarget', () => {
  it('the notification wins; a system bucket falls back to its own category; the rest is system', () => {
    expect(categoryForTarget(family, { category: 'media' })).toBe('media')
    expect(categoryForTarget(systemRow(SYSTEM_BUCKET_IDS.alarm), {})).toBe('alarm')
    expect(categoryForTarget(family, {})).toBe('system')
    expect(categoryForTarget({ audience: 'default' }, {})).toBe('system')
  })
})

describe('the legacy system buckets', () => {
  it('map to an audience and a category', () => {
    expect(legacySystemBucketRoute(SYSTEM_BUCKET_IDS.admin)).toEqual({
      audience: 'admins',
      category: 'system',
    })
    expect(legacySystemBucketRoute(SYSTEM_BUCKET_IDS.alarm)).toEqual({
      audience: 'default',
      category: 'alarm',
    })
    expect(legacySystemBucketRoute(SYSTEM_BUCKET_IDS.regular)).toEqual({
      audience: 'default',
      category: 'detections',
    })
    expect(legacySystemBucketRoute('fam')).toBeNull()
  })

  it('a rule target id on one is rewritten, any other target is left alone', () => {
    expect(legacyAudienceTargetId(bucketTargetId(SYSTEM_BUCKET_IDS.admin))).toBe(
      'dominevo-audience-admins',
    )
    expect(legacyAudienceTargetId(bucketTargetId(SYSTEM_BUCKET_IDS.alarm))).toBe(
      'dominevo-audience-default',
    )
    expect(legacyAudienceTargetId(bucketTargetId(SYSTEM_BUCKET_IDS.regular))).toBe(
      'dominevo-audience-default',
    )
    expect(legacyAudienceTargetId(bucketTargetId('fam'))).toBeNull()
    expect(legacyAudienceTargetId('dominevo-app-4')).toBeNull()
  })
})
