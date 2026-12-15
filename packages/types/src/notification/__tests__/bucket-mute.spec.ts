import { describe, expect, it } from 'vitest'
import { BucketMuteInputSchema, bucketMuteAt } from '../buckets.js'

const row = { bucketId: 'b', userId: 'u', customName: null } as const

describe('bucketMuteAt', () => {
  it('reads a legacy row (muted, no mutedUntil) as muted forever', () => {
    expect(bucketMuteAt({ ...row, muted: true }, 5_000)).toEqual({ muted: true, until: null })
    expect(bucketMuteAt({ ...row, muted: true, mutedUntil: null }, 5_000)).toEqual({
      muted: true,
      until: null,
    })
  })

  it('a row that is not muted is never muted, whatever mutedUntil holds', () => {
    expect(bucketMuteAt({ ...row, muted: false, mutedUntil: 9_000 }, 5_000)).toEqual({
      muted: false,
      until: null,
    })
    expect(bucketMuteAt(undefined, 5_000)).toEqual({ muted: false, until: null })
  })

  it('is muted until the instant, and an expired mute reads as not muted', () => {
    expect(bucketMuteAt({ ...row, muted: true, mutedUntil: 6_000 }, 5_999)).toEqual({
      muted: true,
      until: 6_000,
    })
    expect(bucketMuteAt({ ...row, muted: true, mutedUntil: 6_000 }, 6_001)).toEqual({
      muted: false,
      until: null,
    })
  })

  it('the boundary instant is already unmuted', () => {
    expect(bucketMuteAt({ ...row, muted: true, mutedUntil: 6_000 }, 6_000)).toEqual({
      muted: false,
      until: null,
    })
  })
})

describe('BucketMuteInputSchema', () => {
  it('accepts the three modes and refuses an until that is not a positive integer', () => {
    expect(BucketMuteInputSchema.safeParse({ mode: 'off' }).success).toBe(true)
    expect(BucketMuteInputSchema.safeParse({ mode: 'forever' }).success).toBe(true)
    expect(
      BucketMuteInputSchema.safeParse({ mode: 'until', until: 1_700_000_000_000 }).success,
    ).toBe(true)
    expect(BucketMuteInputSchema.safeParse({ mode: 'until', until: 0 }).success).toBe(false)
    expect(BucketMuteInputSchema.safeParse({ mode: 'until' }).success).toBe(false)
  })
})
