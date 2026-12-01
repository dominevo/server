import { describe, expect, it } from 'vitest'
import { type HeroText, heroTextIn } from '../hero-text.js'

describe('heroTextIn', () => {
  const wire: HeroText = { en: 'Open', it: 'Aperto' }

  it('reads the text of the asked locale', () => {
    expect(heroTextIn(wire, 'it')).toBe('Aperto')
    expect(heroTextIn(wire, 'en')).toBe('Open')
  })

  it('reads English when the wire does not carry the asked locale', () => {
    // A sender older than a shipped language sends fewer keys; JSON.parse is the boundary.
    const older: HeroText = JSON.parse('{"en":"Open"}')
    expect(heroTextIn(older, 'it')).toBe('Open')
  })

  it('an empty text is a text: it is returned, never replaced by English', () => {
    expect(heroTextIn({ en: 'Open', it: '' }, 'it')).toBe('')
    expect(heroTextIn({ en: '', it: '' }, 'en')).toBe('')
  })
})
