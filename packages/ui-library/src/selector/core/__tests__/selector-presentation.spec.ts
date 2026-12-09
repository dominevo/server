import { describe, expect, it } from 'vitest'
import {
  COMPACT_MAX_HEIGHT,
  COMPACT_MAX_WIDTH,
  selectorPresentation,
} from '../selector-presentation'

describe('selectorPresentation', () => {
  it('exposes the breakpoints the clients already use', () => {
    expect(COMPACT_MAX_WIDTH).toBe(767)
    expect(COMPACT_MAX_HEIGHT).toBe(499)
  })

  it('opens a sheet below 768 px wide', () => {
    expect(selectorPresentation({ width: 390, height: 844 })).toBe('sheet')
    expect(selectorPresentation({ width: 767, height: 900 })).toBe('sheet')
  })

  it('opens a popover from 768 px wide and 500 px high', () => {
    expect(selectorPresentation({ width: 768, height: 500 })).toBe('popover')
    expect(selectorPresentation({ width: 1440, height: 900 })).toBe('popover')
  })

  it('opens a sheet on a phone in landscape (height under 500)', () => {
    expect(selectorPresentation({ width: 844, height: 390 })).toBe('sheet')
    expect(selectorPresentation({ width: 1024, height: 499 })).toBe('sheet')
  })
})
