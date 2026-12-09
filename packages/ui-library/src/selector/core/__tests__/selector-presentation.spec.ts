import { describe, expect, it } from 'vitest'
import { selectorPresentation } from '../selector-presentation'

describe('selectorPresentation', () => {
  it('opens a sheet below 768 px wide', () => {
    expect(selectorPresentation({ width: 390, height: 844 })).toBe('sheet')
    expect(selectorPresentation({ width: 767, height: 900 })).toBe('sheet')
  })

  it('treats a fractional width under 768 as compact', () => {
    expect(selectorPresentation({ width: 767.5, height: 900 })).toBe('sheet')
    expect(selectorPresentation({ width: 900, height: 499.5 })).toBe('sheet')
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
