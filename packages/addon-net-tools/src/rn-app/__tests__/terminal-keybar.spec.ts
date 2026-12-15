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
    const hidden = { w: 390, h: 844 }
    expect(windowShrink({ hidden, current: { w: 390, h: 508 } })).toBe(336)
    expect(windowShrink({ hidden, current: { w: 390, h: 844 } })).toBe(0)
    expect(windowShrink({ hidden: { w: 390, h: 500 }, current: { w: 390, h: 844 } })).toBe(0)
  })
  it('a rotation is not a shrink', () => {
    expect(windowShrink({ hidden: { w: 390, h: 844 }, current: { w: 844, h: 390 } })).toBe(0)
  })
  it('portrait to landscape with the keyboard up: the bar is lifted by the whole keyboard', () => {
    const shrink = windowShrink({
      hidden: { w: 390, h: 844 },
      current: { w: 844, h: 390 },
    })
    expect(keyBarBottomInset({ ...base, keyboardHeight: 200, windowShrink: shrink })).toBe(200)
  })
})

describe("the shell's floating section bar", () => {
  it('lifts the closed key row above the bar when nothing sits below the column', () => {
    expect(keyBarBottomInset({ ...base, bottomGap: 0, barInset: 83 })).toBe(83)
  })
  it('lifts by the bar even before the gap is measured', () => {
    expect(keyBarBottomInset({ ...base, bottomGap: null, barInset: 83 })).toBe(83)
  })
  it('does not count room the shell already leaves below the column', () => {
    expect(keyBarBottomInset({ ...base, bottomGap: 83, barInset: 83 })).toBe(0)
  })
  it('adds nothing without a bar (the old page, an older viewer)', () => {
    expect(keyBarBottomInset({ ...base, bottomGap: 0 })).toBe(34)
  })
})
