import { describe, expect, it } from 'vitest'
import { keyBarBottomInset } from '../terminal-keybar.js'

describe('where the key row sits', () => {
  it('open: lifted by the whole keyboard when nothing lies below the column', () => {
    expect(keyBarBottomInset({ keyboardHeight: 336, safeAreaBottom: 34, bottomGap: 0 })).toBe(336)
  })
  it('open: minus the chrome already below the column', () => {
    expect(keyBarBottomInset({ keyboardHeight: 336, safeAreaBottom: 34, bottomGap: 83 })).toBe(253)
  })
  it('closed: inside the safe area', () => {
    expect(keyBarBottomInset({ keyboardHeight: 0, safeAreaBottom: 34, bottomGap: 0 })).toBe(34)
  })
  it('closed: not padded twice when the shell chrome below already covers the safe area', () => {
    expect(keyBarBottomInset({ keyboardHeight: 0, safeAreaBottom: 34, bottomGap: 83 })).toBe(0)
  })
  it('never negative', () => {
    expect(keyBarBottomInset({ keyboardHeight: 50, safeAreaBottom: 0, bottomGap: 200 })).toBe(0)
  })
})
