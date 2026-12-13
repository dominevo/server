import { describe, expect, it } from 'vitest'
import { keyBarBottomInset, windowShrink } from '../terminal-keybar.js'

const base = {
  keyboardHeight: 0,
  safeAreaBottom: 34,
  bottomGap: 0,
  windowShrink: 0,
}

describe('where the key row sits', () => {
  it('open, the OS did not resize the window: lifted by the whole keyboard', () => {
    expect(keyBarBottomInset({ ...base, keyboardHeight: 336 })).toBe(336)
  })
  it('open, the OS already shrank the window by the keyboard: nothing is padded twice', () => {
    expect(keyBarBottomInset({ ...base, keyboardHeight: 336, windowShrink: 336 })).toBe(0)
  })
  it('open, the window shrank only part of the way: the rest is lifted', () => {
    expect(keyBarBottomInset({ ...base, keyboardHeight: 336, windowShrink: 100 })).toBe(236)
  })
  it('open: minus the chrome already below the column', () => {
    expect(keyBarBottomInset({ ...base, keyboardHeight: 336, bottomGap: 83 })).toBe(253)
  })
  it('closed: inside the safe area', () => {
    expect(keyBarBottomInset(base)).toBe(34)
  })
  it('closed: not padded twice when the shell chrome below already covers the safe area', () => {
    expect(keyBarBottomInset({ ...base, bottomGap: 83 })).toBe(0)
  })
  it('closed and not yet measured: no padding, so the first frame does not jump', () => {
    expect(keyBarBottomInset({ ...base, bottomGap: null })).toBe(0)
  })
  it('never negative', () => {
    expect(keyBarBottomInset({ ...base, keyboardHeight: 50, bottomGap: 200 })).toBe(0)
  })
  it('the window shrink is what the keyboard took from its hidden height, never below 0', () => {
    expect(windowShrink(844, 508)).toBe(336)
    expect(windowShrink(844, 844)).toBe(0)
    expect(windowShrink(500, 844)).toBe(0)
  })
})
