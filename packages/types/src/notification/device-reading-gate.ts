/**
 * THE NUMERIC DEVICE GATE (planning#1145 slice 6): "only while the rain rate is
 * above 0.2 mm/h". One pure reader, so the engine, the dwell host, the dry-run
 * and the tester cannot disagree about what a reading means.
 *
 * Three answers, never two:
 *  - `true` / `false` — the field was read, fresh, and it compares so;
 *  - `null` — it could NOT be read: the slice or field is missing, the value is
 *    null or not a finite number, or the slice is older than
 *    {@link NC_READING_STALE_MS} (an offline station's last rain is not rain).
 *
 * A missing value is never coerced to 0 (D393): "no rain reported" and
 * "the station is unreachable" are different facts and 0 mm/h would merge them.
 * Callers treat anything but `true` as "the gate does not pass".
 *
 * Pure, RN-safe.
 */

import { compareValues } from '../automation/hold.js'
import type { NcDeviceReadingCondition } from '../capabilities/notification-rules.cap.js'

/** A device's runtime slices by cap name. */
export type NcReadingSlices = Readonly<Record<string, unknown>>

/** A slice whose own `lastFetchedAt` is older than this is not evidence. */
export const NC_READING_STALE_MS = 15 * 60_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fieldAt(slice: Record<string, unknown>, fieldPath: string): unknown {
  let cursor: unknown = slice
  for (const part of fieldPath.split('.')) {
    if (!isRecord(cursor)) return undefined
    cursor = Object.entries(cursor).find(([key]) => key === part)?.[1]
  }
  return cursor
}

/**
 * The NUMBER a gate compares, read under the same freshness rule as {@link readingGateOf}:
 * `null` when the slice or field is missing, not a finite number, or too old (D393). One
 * reader, so a status line that shows the value cannot disagree with the verdict.
 */
export function readingValueOf(
  condition: NcDeviceReadingCondition,
  slices: NcReadingSlices | null | undefined,
  now: number,
): number | null {
  if (slices === null || slices === undefined) return null
  const slice = Object.entries(slices).find(([cap]) => cap === condition.cap)?.[1]
  if (!isRecord(slice)) return null
  const fetchedAt = slice['lastFetchedAt']
  // A cap that never stamps `lastFetchedAt` has no freshness to judge: the value stands. A
  // stamp that is present but not a real time (0 = never read, null, NaN) or too old is no
  // evidence (D393).
  if (Object.keys(slice).includes('lastFetchedAt')) {
    if (typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt) || fetchedAt <= 0) return null
    if (now - fetchedAt > NC_READING_STALE_MS) return null
  }
  const actual = fieldAt(slice, condition.fieldPath)
  if (typeof actual !== 'number' || !Number.isFinite(actual)) return null
  return actual
}

export function readingGateOf(
  condition: NcDeviceReadingCondition,
  slices: NcReadingSlices | null | undefined,
  now: number,
): boolean | null {
  const actual = readingValueOf(condition, slices, now)
  if (actual === null) return null
  return compareValues(actual, condition.operator, condition.value)
}
