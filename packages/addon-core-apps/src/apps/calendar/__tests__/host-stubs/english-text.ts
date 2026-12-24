/**
 * The app's English sentences as a plain function, for the specs of pure models: the same catalogue, plural forms and
 * `{{name}}` slots the fake host's `useKitCatalog` answers with.
 */
import en from '../../../../../i18n/en.json'
import type { CalendarText } from '../../use-calendar-text.js'

const CATALOG: Readonly<Record<string, string>> = en

export function englishText(): CalendarText {
  return (key, vars) => {
    const count = vars?.['count']
    const plural = count === undefined ? undefined : CATALOG[`${key}_${count === 1 ? 'one' : 'other'}`]
    return (plural ?? CATALOG[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(vars?.[name] ?? ''))
  }
}
