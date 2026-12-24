/**
 * The words of the calendar rules, from the catalogs this package ships (`calendars.rules.*`).
 */
import type { Locale } from '@dominevo/types'
import { serverText, type ServerTextVars } from '../shared/server-text.js'

/** One text; `{name}` placeholders are filled from `vars`, in one pass. */
export function calendarText(locale: Locale, key: string, vars: ServerTextVars = {}): string {
  return serverText(locale, `calendars.rules.${key}`, vars)
}

/** The singular or plural of a counted text (`<key>.one` / `<key>.other`). */
export function calendarCountText(
  locale: Locale,
  key: string,
  count: number,
  vars: ServerTextVars = {},
): string {
  const form = new Intl.PluralRules(locale).select(count) === 'one' ? 'one' : 'other'
  return calendarText(locale, `${key}.${form}`, { ...vars, count })
}
