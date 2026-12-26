/**
 * What a non-administrator is answered (PURE, planning#1422). The value list of an `enum` key is
 * learned over the whole hub, so the words other devices used are in it; a person gets the words
 * the capability declares, and those of the device they asked about.
 */
import type { DeviceHistoryQueryPoint } from '@dominevo/types'

/** Rows one call of a person reads from one tier, over ALL the scopes of the key. */
export const PERSON_MAX_ROWS = 5000

/** The points each of `scopes` series may take of `asked`. */
export function personMaxPoints(asked: number, scopes: number): number {
  return Math.min(asked, Math.max(1, Math.floor(PERSON_MAX_ROWS / Math.max(1, scopes))))
}

/**
 * The learned list with only the `declared` words in it, each at its ordinal; `null` = none declared.
 * It ends at the last declared word: blanks after it would say how many words the hub learned.
 */
export function declaredWords(
  learned: readonly string[],
  declared: readonly string[] | null,
): readonly string[] | null {
  if (declared === null) return null
  const kept = learned.slice(0, learned.findLastIndex((word) => declared.includes(word)) + 1)
  return kept.map((word) => (declared.includes(word) ? word : ''))
}

/** An ordinal of a list this person was not given counts, and matches, the words of other devices. */
export function withoutOrdinals(
  points: readonly DeviceHistoryQueryPoint[],
): readonly DeviceHistoryQueryPoint[] {
  return points.map((p) => ({ ...p, min: 0, max: 0, last: null }))
}
