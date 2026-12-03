import { describe, expect, it } from 'vitest'
import {
  CONTENT_LANGUAGES,
  contentLanguageName,
  isContentLanguage,
  uiLocaleFor,
} from '../content-languages.js'
import { SUPPORTED_LOCALES } from '../locales.js'
import { resolveServerLanguage } from '../../system/server-language.js'

describe('content languages', () => {
  it('cover the TMDB primary languages with native names', () => {
    for (const code of ['en', 'it', 'de', 'ja', 'zh', 'ar', 'he', 'et']) {
      expect(isContentLanguage(code)).toBe(true)
    }
    expect(contentLanguageName('ja')).toBe('日本語')
    expect(contentLanguageName('it')).toBe('Italiano')
    expect(isContentLanguage('xx')).toBe(false)
    expect(isContentLanguage(undefined)).toBe(false)
  })

  it('the schema and the name table list the same codes, and every UI locale is one', () => {
    expect(CONTENT_LANGUAGES).toHaveLength(39)
    expect(new Set(CONTENT_LANGUAGES).size).toBe(39)
    for (const locale of SUPPORTED_LOCALES) expect(isContentLanguage(locale)).toBe(true)
  })

  it('uiLocaleFor keeps a shipped UI locale and falls back to the default otherwise', () => {
    expect(uiLocaleFor('it')).toBe('it')
    expect(uiLocaleFor('de')).toBe('en')
  })

  it('resolveServerLanguage keeps a content language, defaults the rest to en', () => {
    expect(resolveServerLanguage('de')).toBe('de')
    expect(resolveServerLanguage('xx')).toBe('en')
    expect(resolveServerLanguage(undefined)).toBe('en')
  })
})
