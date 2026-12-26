/** The words of the rules offered here, from the catalogs this package ships (`ruleSource.*`). */
import type { Locale } from '@dominevo/types'
import en from '../../../i18n/en.json'
import it from '../../../i18n/it.json'

const CATALOGS: Readonly<Record<Locale, Readonly<Record<string, string>>>> = { en, it }

export type RuleTextVars = Readonly<Record<string, string | number>>

/** One text; `{name}` is filled from `vars`, in one pass, and an unknown one is left as it is. */
export function ruleText(locale: Locale, key: string, vars: RuleTextVars = {}): string {
  const id = `ruleSource.${key}`
  const text = CATALOGS[locale][id] ?? CATALOGS.en[id]
  if (text === undefined) throw new Error(`no rule text: ${id}`)
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = vars[name]
    return value === undefined ? whole : String(value)
  })
}

/** The singular or plural of a counted text (`<key>.one` / `<key>.other`). */
export function ruleCountText(locale: Locale, key: string, count: number): string {
  const form = new Intl.PluralRules(locale).select(count) === 'one' ? 'one' : 'other'
  return ruleText(locale, `${key}.${form}`, { count })
}
