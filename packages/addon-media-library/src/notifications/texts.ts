/** The words of the notifications, from the catalogs this package ships (`mediaLibrary.notify.*`). */
import { DEFAULT_LOCALE, isLocale, type Locale } from '@dominevo/types'
import en from '../../i18n/en.json'
import it from '../../i18n/it.json'

const CATALOGS: Readonly<Record<Locale, Readonly<Record<string, string>>>> = { en, it }

export type TextVars = Readonly<Record<string, string | number>>

/** One text; `{name}` placeholders are filled from `vars`, in one pass. */
export function notifyText(locale: Locale, key: string, vars: TextVars = {}): string {
  const id = `mediaLibrary.notify.${key}`
  const text = CATALOGS[locale][id] ?? CATALOGS.en[id]
  if (text === undefined) throw new Error(`no notification text: ${id}`)
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = vars[name]
    return value === undefined ? whole : String(value)
  })
}

/** The singular or plural of a counted text (`<key>.one` / `<key>.other`). */
export function notifyCountText(
  locale: Locale,
  key: string,
  count: number,
  vars: TextVars = {},
): string {
  const form = new Intl.PluralRules(locale).select(count) === 'one' ? 'one' : 'other'
  return notifyText(locale, `${key}.${form}`, { ...vars, count })
}

export function localeOf(language: string): Locale {
  return isLocale(language) ? language : DEFAULT_LOCALE
}
