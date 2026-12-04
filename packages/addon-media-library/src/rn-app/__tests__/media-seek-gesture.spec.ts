import { describe, expect, it } from 'vitest'
import { scrubBegin, scrubEnd, scrubMove } from '../media-seek-gesture.js'

describe('seek bar gesture', () => {
  it('a touch lands at locationX and a release seeks there', () => {
    const state = scrubBegin(100)
    expect(scrubEnd(state, true, 400, 1_000_000)).toBe(250_000)
  })
  it('a drag moves from where the finger landed', () => {
    const state = scrubMove(scrubBegin(100), 100)
    expect(state).toEqual({ startX: 100, x: 200 })
    expect(scrubEnd(state, true, 400, 1_000_000)).toBe(500_000)
    expect(scrubEnd(scrubMove(state, -500), true, 400, 1_000_000)).toBe(0)
    expect(scrubEnd(scrubMove(state, 900), true, 400, 1_000_000)).toBe(1_000_000)
  })
  it('a terminated gesture never seeks', () => {
    expect(scrubEnd(scrubBegin(100), false, 400, 1_000_000)).toBeNull()
  })
  it('no gesture or unknown length seeks nowhere', () => {
    expect(scrubMove(null, 10)).toBeNull()
    expect(scrubEnd(null, true, 400, 1_000_000)).toBeNull()
    expect(scrubEnd(scrubBegin(100), true, 400, 0)).toBeNull()
  })
})
