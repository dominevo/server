/**
 * The stays as the present owner of a phone may read them (D1250). After a change of owner the
 * trail and the rows from before it are the former owner's: they stay where they are, and only an
 * administrator reads them. The cut is a moment, so nothing says whose they were.
 */
import type { SavedStay, SavedStayReader } from './stay-store.js'
import type { ReadCoordinate } from './stay-trail.js'

/** The trail from `cutMs` on. The position held into a window counts only when it is not older. */
export function trailFrom(read: ReadCoordinate, cutMs: number): ReadCoordinate {
  return async (deviceId, key, fromMs, toMs) => {
    if (toMs < cutMs) return { held: null, heldAtMs: null, points: [], truncated: false }
    const answer = await read(deviceId, key, Math.max(fromMs, cutMs), toMs)
    return answer.heldAtMs !== null && answer.heldAtMs >= cutMs
      ? answer
      : { ...answer, held: null, heldAtMs: null }
  }
}

/**
 * The rows that start at `cutMs` or later (null = the owner never changed), without the ones a merge
 * marked as a former owner's. A stay that spans the change is left out whole: it is at the former
 * owner's last place. What follows the change is computed from the trail.
 */
export function rowsFrom(rows: SavedStayReader, cutMs: number | null): SavedStayReader {
  const from = cutMs ?? -Infinity
  const visible = (row: SavedStay): boolean => row.startMs >= from && row.body.formerOwner !== true
  return {
    first: (deviceId, fromMs) => {
      const since = Math.max(from, fromMs ?? -Infinity)
      return rows.first(deviceId, Number.isFinite(since) ? since : undefined)
    },
    last: async (deviceId) => {
      const row = await rows.last(deviceId)
      return row !== null && visible(row) ? row : null
    },
    overlapping: async (deviceId, sinceMs, untilMs) =>
      (await rows.overlapping(deviceId, sinceMs, untilMs)).filter(visible),
  }
}
