import { formatLocaleDate, formatLocaleFixed, formatLocaleTime } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'

/** A confirmation bar or score, with the page language's separator. */
export const formatBar = (value: number): string => formatLocaleFixed(value, 2)

const DAY_MS = 86_400_000

/** "today 08:14", "yesterday 22:40", else the date and the time. */
export function formatDecidedAt(t: TFunction, at: number, now: number): string {
  const time = formatLocaleTime(at, { hour: '2-digit', minute: '2-digit' })
  const day = new Date(at).toDateString()
  if (day === new Date(now).toDateString()) return t('pipeline.discarded.today', { time })
  if (day === new Date(now - DAY_MS).toDateString()) {
    return t('pipeline.discarded.yesterday', { time })
  }
  return `${formatLocaleDate(at, { day: 'numeric', month: 'short' })} ${time}`
}
