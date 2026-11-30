// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { formatDistance } from '../consumable-card-item'

afterEach(() => {
  document.documentElement.lang = ''
})

describe('formatDistance', () => {
  it('writes the decimal separator of the page language', () => {
    document.documentElement.lang = 'it'
    expect(formatDistance(2500, 'metric', 1)).toBe('2,5 km')
    document.documentElement.lang = 'en'
    expect(formatDistance(2500, 'metric', 1)).toBe('2.5 km')
  })

  it('keeps whole numbers bare and caps free decimals at two', () => {
    document.documentElement.lang = 'it'
    expect(formatDistance(250, 'metric')).toBe('250 m')
    expect(formatDistance(1234, 'metric')).toBe('1,23 km')
  })
})
