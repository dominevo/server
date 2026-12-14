/**
 * logs-model — the Logs tab's filters as a `logs.query` input, and its answer as the lines the log view
 * draws, pure. The tab shows exactly the page the hub returned: nothing is kept from an earlier answer,
 * so a line the source no longer holds is not on screen.
 */
import type { LogPage, SystemLogLevel } from './system-schemas.js'

/** How many lines one read asks for. */
export const LOG_PAGE_LIMIT = 300
/** The hub's own in-memory source: it only holds the most recent lines. */
export const RING_SOURCE = 'ring'

export interface LogFilters {
  readonly level: SystemLogLevel
  /** `null`: every addon. */
  readonly addonId: string | null
  /** What the operator typed in the device field. */
  readonly deviceText: string
}

export const INITIAL_LOG_FILTERS: LogFilters = {
  level: 'info',
  addonId: null,
  deviceText: '',
}

export type DeviceFilter =
  | { readonly kind: 'none' }
  | { readonly kind: 'id'; readonly deviceId: number }
  /** Typed, but not a device id: the read is not sent with a guess. */
  | { readonly kind: 'invalid' }

/** A device id is a whole number from zero up; an empty field is "every device". */
export function deviceFilterOf(text: string): DeviceFilter {
  const trimmed = text.trim()
  if (trimmed === '') return { kind: 'none' }
  return /^\d{1,9}$/.test(trimmed) ? { kind: 'id', deviceId: Number(trimmed) } : { kind: 'invalid' }
}

export interface LogQueryInput {
  readonly level: SystemLogLevel
  readonly limit: number
  readonly tags?: { readonly addonId?: string; readonly deviceId?: number }
}

/** The read for these filters, or `null` while the device field holds something that is not an id. */
export function logQueryInput(filters: LogFilters): LogQueryInput | null {
  const device = deviceFilterOf(filters.deviceText)
  if (device.kind === 'invalid') return null
  const tags = {
    ...(filters.addonId === null ? {} : { addonId: filters.addonId }),
    ...(device.kind === 'id' ? { deviceId: device.deviceId } : {}),
  }
  const base = { level: filters.level, limit: LOG_PAGE_LIMIT }
  return Object.keys(tags).length === 0 ? base : { ...base, tags }
}

/** The kit's `LogViewLine`, restated so this file imports nothing from the host. */
export interface LogLine {
  readonly id: string
  readonly time: string
  readonly level: SystemLogLevel
  readonly message: string
  readonly scope?: string
}

/** The page oldest first, as the log view takes it. A line without an id gets one from its place. */
export function logLinesOf(page: LogPage): readonly LogLine[] {
  return [...page.entries].reverse().map((entry, index) => {
    const scope = entry.scope ?? entry.addonId
    return {
      id: entry.id ?? `${entry.timestamp}#${String(index)}`,
      time: entry.timestamp,
      level: entry.level,
      message: entry.message,
      ...(scope === null ? {} : { scope }),
    }
  })
}

export function isRingSource(source: string): boolean {
  return source === RING_SOURCE
}
