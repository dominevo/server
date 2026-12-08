import { MIN_PLAUSIBLE_TIMESTAMP_MS } from '../../lib/format-last-seen'

/** Visible from `lg` up, like `type`: it is a second-line fact, not a control. */
export const LAST_SEEN_COLUMN_CLASS = 'hidden lg:table-cell'

/**
 * The sort key of the "Last seen" column. An unknown or implausible stamp is
 * `null`, which `DataTable` sorts last in BOTH directions.
 */
export function lastSeenSortValue(lastSeenAt: number | null | undefined): number | null {
  if (lastSeenAt === null || lastSeenAt === undefined) return null
  return lastSeenAt < MIN_PLAUSIBLE_TIMESTAMP_MS ? null : lastSeenAt
}
