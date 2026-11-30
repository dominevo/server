/**
 * Dates and numbers follow the PAGE language (`<html lang>`), not the
 * browser's, through one set of helpers (planning#825, D1111).
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  browserTimeZone,
  formatLocaleDate,
  formatLocaleDateTime,
  formatLocaleFixed,
  formatLocaleNumber,
  formatLocaleTime,
  pageLocale,
  resolvePageLocale,
} from '../format-locale.js'

const INSTANT = Date.UTC(2026, 9, 24, 15, 30, 0)
const DATE_OPTS: Intl.DateTimeFormatOptions = { timeZone: 'UTC', month: 'long', day: 'numeric' }

function setPageLanguage(lang: string): void {
  document.documentElement.lang = lang
}

afterEach(() => {
  document.documentElement.lang = ''
})

describe('format-locale', () => {
  it('follows the page language: the same instant reads differently in en and it', () => {
    setPageLanguage('en')
    const en = formatLocaleDate(INSTANT, DATE_OPTS)
    setPageLanguage('it')
    const it = formatLocaleDate(INSTANT, DATE_OPTS)
    expect(en).toBe('October 24')
    expect(it).toBe('24 ottobre')
  })

  it('passes the options through, byte-identical to the native call for English', () => {
    setPageLanguage('en')
    const opts: Intl.DateTimeFormatOptions = { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' }
    expect(formatLocaleTime(INSTANT, opts)).toBe(new Date(INSTANT).toLocaleTimeString('en', opts))
    const full: Intl.DateTimeFormatOptions = {
      timeZone: 'UTC',
      dateStyle: 'short',
      timeStyle: 'short',
    }
    expect(formatLocaleDateTime(new Date(INSTANT), full)).toBe(
      new Date(INSTANT).toLocaleString('en', full),
    )
  })

  it('formats numbers with the page language separators', () => {
    setPageLanguage('en')
    expect(formatLocaleNumber(1234567.5)).toBe('1,234,567.5')
    setPageLanguage('it')
    expect(formatLocaleNumber(1234567.5)).toBe('1.234.567,5')
    expect(formatLocaleNumber(1234, { useGrouping: false })).toBe('1234')
  })

  it('uses the primary subtag of a regional page language', () => {
    setPageLanguage('it-IT')
    expect(pageLocale()).toBe('it')
  })

  it('reports the browser time zone without asking for a locale', () => {
    expect(browserTimeZone().length).toBeGreaterThan(0)
  })
})

describe('formatLocaleFixed', () => {
  it('prints exactly the asked decimals with the page separators', () => {
    setPageLanguage('it')
    expect(formatLocaleFixed(1.5, 1)).toBe('1,5')
    expect(formatLocaleFixed(2, 2)).toBe('2,00')
    expect(formatLocaleFixed(12345.678, 0)).toBe('12.346')
    setPageLanguage('en')
    expect(formatLocaleFixed(1.5, 1)).toBe('1.5')
  })
})

describe('resolvePageLocale', () => {
  it('keeps the browser region when the language matches the page', () => {
    expect(resolvePageLocale('en', 'en-GB')).toBe('en-GB')
    expect(resolvePageLocale('it', 'it-CH')).toBe('it-CH')
  })

  it('returns the bare page language when the browser language differs', () => {
    expect(resolvePageLocale('it', 'en-US')).toBe('it')
  })

  it('returns the bare page language for an unparsable, empty or missing browser tag', () => {
    expect(resolvePageLocale('en', 'not a locale!!')).toBe('en')
    expect(resolvePageLocale('en', '')).toBe('en')
    expect(resolvePageLocale('en', undefined)).toBe('en')
  })
})
