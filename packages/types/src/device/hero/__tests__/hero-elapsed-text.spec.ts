import { describe, expect, it } from 'vitest'
import { elapsedText } from '../hero-contribution-kit.js'

const NOW = 1_800_000_000_000

describe('elapsedText', () => {
  it.each([0, 1, NOW + 1])('a moment that is not one (%s) has no age', (at) => {
    expect(elapsedText(at, NOW)).toBeNull()
  })

  it('a real moment has', () => {
    expect(elapsedText(NOW - 5 * 60_000, NOW)).not.toBeNull()
  })
})
