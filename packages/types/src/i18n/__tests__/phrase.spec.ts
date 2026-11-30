import { describe, expect, it } from 'vitest'
import { englishLookup, phraseText, type Phrase } from '../phrase.js'
import type { CatalogLookup } from '../translation.js'

const ON: Phrase = { key: 'caps:switch.on.label', en: 'Turn on {name}' }
const itLookup: CatalogLookup = (ns, key) =>
  ns === 'caps' && key === 'switch.on.label' ? 'Accendi {name}' : undefined

describe('phraseText', () => {
  it('answers the English text when the lookup has nothing', () => {
    expect(phraseText(ON, englishLookup)).toBe('Turn on {name}')
  })

  it('answers the catalog text when the lookup has the key', () => {
    expect(phraseText(ON, itLookup)).toBe('Accendi {name}')
  })

  it('fills values through interpolate and leaves an unknown placeholder in place', () => {
    expect(phraseText(ON, itLookup, { name: 'Luce' })).toBe('Accendi Luce')
    expect(
      phraseText({ key: 'caps:a', en: '{device} is {state}' }, englishLookup, { state: 'on' }),
    ).toBe('{device} is on')
  })

  it('fills params, a nested phrase in the same language as its parent', () => {
    const frame: Phrase = {
      key: 'vocab:frame.heldFor',
      en: '{what} for {n} min',
      params: { what: ON, n: '5' },
    }
    const lookup: CatalogLookup = (ns, key) => {
      if (ns === 'vocab' && key === 'frame.heldFor') return '{what} per {n} min'
      return itLookup(ns, key)
    }
    expect(phraseText(frame, englishLookup)).toBe('Turn on {name} for 5 min')
    expect(phraseText(frame, lookup)).toBe('Accendi {name} per 5 min')
    expect(phraseText(frame, lookup, { name: 'Luce' })).toBe('Accendi Luce per 5 min')
  })

  it('treats a key with no namespace as unresolvable and answers English', () => {
    expect(phraseText({ key: 'nokey', en: 'Plain' }, () => 'never')).toBe('Plain')
  })
})
