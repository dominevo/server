/**
 * The day a storage that is being drained is expected to be empty: `{{etaDate}}` is the date, always,
 * for a text of the operator's own; `{{etaDay}}` is what our sentence says, in words when it is near.
 *
 * Intake freezes the date (`YYYY-MM-DD`, in UTC) and, beside it, the moment it stands for. The words
 * of a near day are chosen at DELIVERY, where the language is known and "tomorrow" is counted from.
 */
import { calendarDate, comingDay } from '@dominevo/types'
import type { NcTextCatalog } from './text-catalog.js'

/** The moment, in ms: for the renderer only, never a template variable. */
export const DRAIN_ETA_AT_PARAM = 'etaAtMs'

/** What intake freezes. `undefined`: no pace was measured yet, and it says so. */
export function drainEstimateParams(estimatedEmptyAtMs: number | undefined): {
  readonly etaDate: string
  readonly [DRAIN_ETA_AT_PARAM]?: string
} {
  if (estimatedEmptyAtMs === undefined) return { etaDate: 'unknown' }
  return {
    etaDate: new Date(estimatedEmptyAtMs).toISOString().slice(0, 10),
    [DRAIN_ETA_AT_PARAM]: String(estimatedEmptyAtMs),
  }
}

/** `etaDay`: words when the day is near, else the frozen `etaDate`. Nothing for a row of another kind. */
export function localizedDrainEstimate(
  texts: NcTextCatalog,
  params: Readonly<Record<string, string>> | undefined,
  { nowMs, timeZone }: { readonly nowMs: number; readonly timeZone: string | undefined },
): Record<string, string> {
  const etaDate = params?.['etaDate']
  if (etaDate === undefined) return {}
  const at = Number(params?.[DRAIN_ETA_AT_PARAM] ?? Number.NaN)
  if (!Number.isFinite(at)) return { etaDay: etaDate }
  const near = comingDay(texts.language, calendarDate(at, timeZone), calendarDate(nowMs, timeZone))
  return { etaDay: near === null ? etaDate : near.text }
}
