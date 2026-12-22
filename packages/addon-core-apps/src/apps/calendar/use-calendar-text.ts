/**
 * use-calendar-text — the app's sentences, from the app's own catalogues (`i18n/en.json`, `i18n/it.json`, host API 25):
 * the viewer's language picks the catalogue, English answers a key the language lacks, and a key nobody has answers
 * itself. The keys keep the viewer's `v2.calendarApp.*` names, the wording is the one the viewer's screens used, and
 * `key_one` / `key_other` are the plural forms (a `count` var picks them).
 */
import type { KitCatalogs, KitTextVars } from '@dominevo/viewer-kit'
import en from '../../../i18n/en.json'
import it from '../../../i18n/it.json'
import { useKitCatalog } from './kit-parts.js'

/** One module constant: the kit builds a text instance per object, so the object must not change between renders. */
export const CALENDAR_CATALOGS: KitCatalogs = { en, it }

export type CalendarText = (key: string, vars?: KitTextVars) => string

export function useCalendarText(): CalendarText {
  return useKitCatalog(CALENDAR_CATALOGS)
}
