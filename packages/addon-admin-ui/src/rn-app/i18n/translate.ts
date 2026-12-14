/**
 * translate — the Admin app's own string lookup, pure.
 *
 * A key resolves in the active catalog, then in English, then to the key itself
 * (a missing string is visible, never blank). A `count` variable picks the
 * `_one` / `_other` form of the key when the catalog has one; `{{name}}` slots
 * are filled from the variables.
 */
import type { Locale } from '@dominevo/types'

/** One section's strings in one language. */
export type AdminStrings = Readonly<Record<string, string>>
export interface AdminCatalog {
  readonly locale: Locale
  readonly strings: AdminStrings
}
export type TranslateVars = Readonly<Record<string, string | number>>
export type Translate = (key: string, vars?: TranslateVars) => string

function pluralKey(catalog: Readonly<Record<string, string>>, key: string, count: number): string {
  const form = count === 1 ? `${key}_one` : `${key}_other`
  return form in catalog ? form : key
}

function interpolate(text: string, vars: TranslateVars | undefined): string {
  if (vars === undefined) return text
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (slot: string, name: string) => {
    const value = vars[name]
    return value === undefined ? slot : String(value)
  })
}

export function createTranslate(active: AdminCatalog, fallback: AdminCatalog): Translate {
  return (key, vars) => {
    const count = vars?.count
    const catalogs = [active, fallback]
    for (const catalog of catalogs) {
      const k = typeof count === 'number' ? pluralKey(catalog.strings, key, count) : key
      const text = catalog.strings[k]
      if (text !== undefined) return interpolate(text, vars)
    }
    const fallbackText = vars?.defaultValue
    return typeof fallbackText === 'string' ? interpolate(fallbackText, vars) : key
  }
}
