/**
 * A forecast is kept per position, whoever asked for it first, so it may be older than the place
 * somebody reads it through. Told to them, it is never older than their place.
 * It stays one forecast: the places of one position share it.
 */
import { WEATHER_BELIEVED_MS } from '@dominevo/types'
import type { ForecastRead } from './forecast-cache.js'

/** `sinceMs`: since when the place is on the hub, `null` when that is not known. */
export function forecastForPlace<T extends Pick<ForecastRead, 'row' | 'failure'>>(
  read: T,
  sinceMs: number | null,
  nowMs: number,
): T {
  if (sinceMs === null) return read
  const failure =
    read.failure === null ? null : { ...read.failure, atMs: Math.max(read.failure.atMs, sinceMs) }
  const { row } = read
  if (row === null) return { ...read, failure }
  // Too old to be believed: for this place no forecast arrived yet.
  const isTooOld = row.fetchedAtMs < sinceMs && nowMs - row.fetchedAtMs >= WEATHER_BELIEVED_MS
  if (isTooOld) return { ...read, row: null, failure }
  const { current } = row.forecast
  return {
    ...read,
    row: {
      ...row,
      fetchedAtMs: Math.max(row.fetchedAtMs, sinceMs),
      forecast: {
        ...row.forecast,
        current: current === null ? null : { ...current, atMs: Math.max(current.atMs, sinceMs) },
      },
    },
    failure,
  }
}
