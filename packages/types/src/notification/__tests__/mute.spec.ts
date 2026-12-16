import { describe, expect, it } from 'vitest'
import { MuteInputSchema, muteAt } from '../mute.js'

const row = { bucketId: 'b', userId: 'u', customName: null } as const

describe('muteAt', () => {
  it('reads a legacy row (muted, no mutedUntil) as muted forever', () => {
    expect(muteAt({ ...row, muted: true }, 5_000)).toEqual({ muted: true, until: null })
    expect(muteAt({ ...row, muted: true, mutedUntil: null }, 5_000)).toEqual({
      muted: true,
      until: null,
    })
  })

  it('a row that is not muted is never muted, whatever mutedUntil holds', () => {
    expect(muteAt({ ...row, muted: false, mutedUntil: 9_000 }, 5_000)).toEqual({
      muted: false,
      until: null,
    })
    expect(muteAt(undefined, 5_000)).toEqual({ muted: false, until: null })
  })

  it('is muted until the instant, and an expired mute reads as not muted', () => {
    expect(muteAt({ ...row, muted: true, mutedUntil: 6_000 }, 5_999)).toEqual({
      muted: true,
      until: 6_000,
    })
    expect(muteAt({ ...row, muted: true, mutedUntil: 6_000 }, 6_001)).toEqual({
      muted: false,
      until: null,
    })
  })

  it('the boundary instant is already unmuted', () => {
    expect(muteAt({ ...row, muted: true, mutedUntil: 6_000 }, 6_000)).toEqual({
      muted: false,
      until: null,
    })
  })
})

describe('MuteInputSchema', () => {
  it('accepts the three modes and refuses an until that is not a positive integer', () => {
    expect(MuteInputSchema.safeParse({ mode: 'off' }).success).toBe(true)
    expect(MuteInputSchema.safeParse({ mode: 'forever' }).success).toBe(true)
    expect(MuteInputSchema.safeParse({ mode: 'until', until: 1_700_000_000_000 }).success).toBe(
      true,
    )
    expect(MuteInputSchema.safeParse({ mode: 'until', until: 0 }).success).toBe(false)
    expect(MuteInputSchema.safeParse({ mode: 'until' }).success).toBe(false)
  })
})
