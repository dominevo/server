/**
 * Texts of the hub's own answers, from the catalogs this package ships. A locale that lacks a key
 * reads the English text.
 */
import type { Locale } from '@dominevo/types'
import serverEn from '../../i18n/en.json'
import serverIt from '../../i18n/it.json'

const CATALOGS: Readonly<Record<Locale, Readonly<Record<string, string>>>> = {
  en: serverEn,
  it: serverIt,
}

export type ServerTextVars = Readonly<Record<string, string | number>>

/** One text; `{name}` placeholders are filled from `vars`, in one pass. */
export function serverText(locale: Locale, id: string, vars: ServerTextVars = {}): string {
  const text = CATALOGS[locale][id] ?? CATALOGS.en[id]
  if (text === undefined) throw new Error(`no server text: ${id}`)
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = vars[name]
    return value === undefined ? whole : String(value)
  })
}
