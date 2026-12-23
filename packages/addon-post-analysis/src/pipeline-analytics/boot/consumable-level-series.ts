import type { DeviceHistoryQueryResult } from '@dominevo/types'
import type { NcLevelSeries } from '../../notification-center/state-summary/consumable-history.js'

/** The `device-history` key of a consumable item's level; the item key is the scope. */
export const CONSUMABLE_LEVEL_HISTORY_KEY = 'cap:consumables.items[].level'

/** A week of raw points of a gauge with a deadband is far below this. */
export const CONSUMABLE_LEVEL_MAX_POINTS = 1000

/**
 * One item's level series out of a `device-history` answer, or `null` when the
 * answer carries none for it. A point with no value is unknown (D393), so it is
 * left out — never read as 0.
 */
export function levelSeriesOf(
  series: DeviceHistoryQueryResult['series'],
  itemKey: string,
): NcLevelSeries | null {
  const own = series.find((candidate) => candidate.scope === itemKey)
  if (own === undefined) return null
  const before =
    own.before !== null && own.before.value !== null
      ? { t: own.before.t, value: own.before.value }
      : null
  return {
    before,
    samples: own.points.flatMap((point) =>
      point.last === null ? [] : [{ t: point.t, value: point.last }],
    ),
  }
}
