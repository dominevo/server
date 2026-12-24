/**
 * The words of the calendar rules, from the catalogs this package ships (`calendars.rules.*`).
 * A locale that lacks a key reads the English text.
 */
import type { Locale } from '@dominevo/types'
import serverEn from '../../i18n/en.json'
import serverIt from '../../i18n/it.json'

const PREFIX = 'calendars.rules.'
const CATALOGS: Readonly<Record<Locale, Readonly<Record<string, string>>>> = {
  en: serverEn,
  it: serverIt,
}

export type CalendarTextVars = Readonly<Record<string, string | number>>

/** One text; `{name}` placeholders are filled from `vars`, in one pass. */
export function calendarText(locale: Locale, key: string, vars: CalendarTextVars = {}): string {
  const id = `${PREFIX}${key}`
  const text = CATALOGS[locale][id] ?? CATALOGS.en[id]
  if (text === undefined) throw new Error(`no calendar text: ${id}`)
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = vars[name]
    return value === undefined ? whole : String(value)
  })
}

/** The singular or plural of a counted text (`<key>.one` / `<key>.other`). */
export function calendarCountText(
  locale: Locale,
  key: string,
  count: number,
  vars: CalendarTextVars = {},
): string {
  const form = new Intl.PluralRules(locale).select(count) === 'one' ? 'one' : 'other'
  return calendarText(locale, `${key}.${form}`, { ...vars, count })
}
