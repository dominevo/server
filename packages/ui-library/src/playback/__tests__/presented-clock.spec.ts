import { describe, expect, it } from 'vitest'
import { anchorFromPosition, presentedEpoch, rtpDelta } from '../presented-clock'

describe('presented-clock', () => {
  it('maps a presented RTP stamp through the anchor at the play rate', () => {
    const a = anchorFromPosition({ epochMs: 10_000, rtpTs: 1_000, rate: 2 })
    // 9000 ticks at 90 kHz = 100 ms of media = 200 ms of recording at 2x
    expect(presentedEpoch(a, 10_000)).toBe(10_200)
  })

  it('is behind the send cursor when the presented stamp is older than the push', () => {
    const a = anchorFromPosition({ epochMs: 10_000, rtpTs: 900_000 })
    expect(presentedEpoch(a, 900_000 - 45_000)).toBe(9_500)
  })

  it('wraps across the uint32 boundary', () => {
    expect(rtpDelta(0xffff_fff0, 0x10)).toBe(0x20)
    expect(rtpDelta(0x10, 0xffff_fff0)).toBe(-0x20)
  })

  it('has no anchor without an RTP stamp, and no epoch without a frame stamp', () => {
    expect(anchorFromPosition({ epochMs: 1 })).toBeNull()
    expect(presentedEpoch(anchorFromPosition({ epochMs: 1, rtpTs: 5 }), undefined)).toBeNull()
    expect(presentedEpoch(null, 5)).toBeNull()
  })
})
