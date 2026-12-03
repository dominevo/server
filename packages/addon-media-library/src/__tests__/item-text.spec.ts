import { describe, expect, it } from 'vitest'
import { languageKey, resolveItemText } from '../item-text.js'

/** Three languages, all different from each other and from the stored base text. */
const ROW = {
  title: 'Base title',
  overview: 'Base overview',
  translations: {
    it: { title: 'Titolo', overview: 'Trama' },
    fr: { title: 'Titre', overview: 'Intrigue' },
  },
}

describe('item text resolution', () => {
  it('the language asked for wins', () => {
    expect(resolveItemText(ROW, 'fr', 'it')).toEqual({ title: 'Titre', overview: 'Intrigue' })
  })

  it('a language the item has no text in falls to the server default', () => {
    expect(resolveItemText(ROW, 'de', 'it')).toEqual({ title: 'Titolo', overview: 'Trama' })
  })

  it('no language asked reads the server default', () => {
    expect(resolveItemText(ROW, undefined, 'it')).toEqual({ title: 'Titolo', overview: 'Trama' })
  })

  it('neither language held falls to the stored base text', () => {
    expect(resolveItemText(ROW, 'de', 'es')).toEqual({
      title: 'Base title',
      overview: 'Base overview',
    })
  })

  it('each field falls through on its own', () => {
    const partial = {
      ...ROW,
      translations: {
        fr: { title: 'Titre', overview: null },
        it: { title: null, overview: 'Trama' },
      },
    }
    expect(resolveItemText(partial, 'fr', 'it')).toEqual({ title: 'Titre', overview: 'Trama' })
  })

  it('a row with no translations (written before they were kept) reads its base text', () => {
    expect(resolveItemText({ title: 'T', overview: null }, 'it', 'it')).toEqual({
      title: 'T',
      overview: null,
    })
  })

  it('a regional tag reads as its language', () => {
    expect(languageKey('it-IT')).toBe('it')
    expect(languageKey('PT_br')).toBe('pt')
    expect(languageKey('')).toBeUndefined()
    expect(resolveItemText(ROW, 'fr-CA', 'it').title).toBe('Titre')
  })
})
