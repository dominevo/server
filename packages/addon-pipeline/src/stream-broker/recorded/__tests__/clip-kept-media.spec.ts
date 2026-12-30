/** What a clip keeps is measured in the time of who watches (planning#1751). */
import { describe, expect, it } from 'vitest'
import { ClipKeptMedia } from '../clip-kept-media.js'

/** What a page may have in hand, in its own time. */
const PAGE_AHEAD_MS = 2_000

/** 10 pictures a second, a keyframe each second. */
const play = (kept: ClipKeptMedia, fromMs: number, toMs: number, rate: number, size = 1): void => {
  for (let ptsMs = fromMs; ptsMs < toMs; ptsMs += 100) {
    const keyframe = ptsMs % 1_000 === 0
    kept.picture({ data: new Uint8Array(size), ptsMs, keyframe, codec: 'H264' }, rate)
  }
}

describe('what a clip keeps', () => {
  it.each([0.5, 1, 2, 4, 8])('reaches back to the picture on the page at %sx', (rate) => {
    const kept = new ClipKeptMedia()
    play(kept, 0, 60_000, rate)
    const startsAtMs = kept.startsAtMs ?? Infinity
    expect(startsAtMs).toBeLessThanOrEqual(60_000 - PAGE_AHEAD_MS * rate)
    expect(startsAtMs).toBeGreaterThan(60_000 - 5_000 * Math.max(1, rate))
  })

  it('still does after it was slowed down, and then keeps less', () => {
    const kept = new ClipKeptMedia()
    play(kept, 0, 60_000, 8)
    play(kept, 60_000, 61_500, 1)
    expect(kept.startsAtMs).toBeLessThanOrEqual(44_000)
    play(kept, 61_500, 70_000, 1)
    expect(kept.startsAtMs).toBeGreaterThan(65_000)
  })

  it('holds no more than it may, from a keyframe on', () => {
    const kept = new ClipKeptMedia(1_000)
    play(kept, 0, 60_000, 8, 10)
    expect(kept.bytes).toBeLessThanOrEqual(1_000 + 100)
    expect((kept.startsAtMs ?? 1) % 1_000).toBe(0)
  })
})
