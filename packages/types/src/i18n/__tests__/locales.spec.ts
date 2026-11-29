import { describe, expect, it } from 'vitest'
import { AppPageLangSchema } from '../../auth/app-flow.js'
import { CatalogLangSchema, DEFAULT_CATALOG_LANG } from '../translation.js'
import {
  DEFAULT_LOCALE,
  LOCALE_DESCRIPTORS,
  LocaleSchema,
  SUPPORTED_LOCALES,
  isLocale,
  localeDirection,
} from '../locales.js'

describe('locale registry', () => {
  it('ships English and Italian, English first as the default', () => {
    expect([...SUPPORTED_LOCALES]).toEqual(['en', 'it'])
    expect(DEFAULT_LOCALE).toBe('en')
  })

  it('validates a tag against the registry', () => {
    expect(LocaleSchema.safeParse('it').success).toBe(true)
    expect(LocaleSchema.safeParse('xx').success).toBe(false)
    expect(isLocale('en')).toBe(true)
    expect(isLocale('IT')).toBe(false)
    expect(isLocale(undefined)).toBe(false)
  })

  it('describes every locale in its own language with a text direction', () => {
    expect(LOCALE_DESCRIPTORS.it.displayName).toBe('Italiano')
    expect(LOCALE_DESCRIPTORS.en.displayName).toBe('English')
    for (const locale of SUPPORTED_LOCALES) expect(localeDirection(locale)).toBe('ltr')
  })

  it('is the one source of the page and catalog language schemas', () => {
    expect(AppPageLangSchema).toBe(LocaleSchema)
    expect(CatalogLangSchema).toBe(LocaleSchema)
    expect(DEFAULT_CATALOG_LANG).toBe(DEFAULT_LOCALE)
  })
})
