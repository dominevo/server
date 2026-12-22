/**
 * use-calendar-text — the app's sentences. Each key is the viewer's own catalog key (`v2.calendarApp.*`), so the
 * viewer's catalog answers it in the person's language; the English text from this addon's catalog is the
 * fallback the kit's `useT` takes when the viewer does not know the key.
 */
import { useT, type KitTextVars } from '@dominevo/viewer-kit'
import { useCallback } from 'react'
import en from '../../../i18n/en.json'

type Catalog = Readonly<Record<string, string>>

const CATALOG: Catalog = en

function fallbackFor(key: string, vars: KitTextVars | undefined): string {
  const count = vars?.['count']
  if (typeof count === 'number') {
    const plural = CATALOG[`${key}_${count === 1 ? 'one' : 'other'}`]
    if (plural !== undefined) return plural
  }
  return CATALOG[key] ?? key
}

export type CalendarText = (key: string, vars?: KitTextVars) => string

export function useCalendarText(): CalendarText {
  const t = useT()
  return useCallback((key, vars) => t(key, fallbackFor(key, vars), vars), [t])
}
