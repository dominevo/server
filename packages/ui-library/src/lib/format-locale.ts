/**
 * THE date, time and number formatters of the UI (planning#825, D1111).
 *
 * The language is the page language, read from the ONE source the page
 * translations use (`currentAddonLanguage`: `<html lang>`, then the browser's).
 * They are plain functions, so a hook, a column definition and a helper module
 * all call them the same way; the options object is passed through untouched,
 * so English output equals the native call. Never call `toLocale*String()` or
 * `Intl.*Format()` without a locale: `check-admin-date-locale` refuses it.
 */
import { currentAddonLanguage } from '../i18n/addon-i18n'

/** A date input: a `Date`, epoch milliseconds, or an ISO string. */
export type FormatInstant = Date | number | string

function toDate(value: FormatInstant): Date {
  return value instanceof Date ? value : new Date(value)
}

/** The locale every formatter uses: the page language (`it-IT` -> `it`). */
export function pageLocale(): string {
  return currentAddonLanguage()
}

/** Date only (`toLocaleDateString`). */
export function formatLocaleDate(
  value: FormatInstant,
  options?: Intl.DateTimeFormatOptions,
): string {
  return toDate(value).toLocaleDateString(pageLocale(), options)
}

/** Time only (`toLocaleTimeString`). */
export function formatLocaleTime(
  value: FormatInstant,
  options?: Intl.DateTimeFormatOptions,
): string {
  return toDate(value).toLocaleTimeString(pageLocale(), options)
}

/** Date and time (`toLocaleString`). */
export function formatLocaleDateTime(
  value: FormatInstant,
  options?: Intl.DateTimeFormatOptions,
): string {
  return toDate(value).toLocaleString(pageLocale(), options)
}

/** A number with the page language's separators (`toLocaleString`). */
export function formatLocaleNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(pageLocale(), options).format(value)
}

/** The browser's IANA time zone; independent of the language. */
export function browserTimeZone(): string {
  return new Intl.DateTimeFormat(pageLocale()).resolvedOptions().timeZone
}
