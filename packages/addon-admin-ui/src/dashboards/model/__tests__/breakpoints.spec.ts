import { describe, expect, it } from 'vitest'
import { breakpointOf } from '../breakpoints'

describe('breakpointOf', () => {
  it.each([
    [320, 'phone'],
    [699, 'phone'],
    [700, 'tablet'],
    [1199, 'tablet'],
    [1200, 'desktop'],
  ] as const)('reads a page %i px wide as %s', (width, expected) => {
    expect(breakpointOf(width)).toBe(expected)
  })
})
