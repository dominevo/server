/**
 * Who each `dashboards.changed` hint is for (planning#765).
 *
 * The event says which dashboard changed and nothing else, so the people it is for stay on the hub:
 * `local-auth` notes them here under the event's id, and the hub asks before it hands an event, live
 * or from the history, to somebody who is not an administrator. An event nobody noted is for nobody.
 */
import { MAX_RECENT_EVENTS } from '../../../kernel/moleculer/event-bus-core.js'

/** The history holds no more events than this, whatever their category. */
const MOST_NOTED = MAX_RECENT_EVENTS

const audiences = new Map<string, ReadonlySet<string>>()

export function noteDashboardEvent(eventId: string, people: ReadonlySet<string>): void {
  audiences.set(eventId, new Set(people))
  for (const oldest of audiences.keys()) {
    if (audiences.size <= MOST_NOTED) return
    audiences.delete(oldest)
  }
}

/** Whether this person may open the dashboard the event is about, or could before the change. */
export function isDashboardEventFor(eventId: string, userId: string): boolean {
  return audiences.get(eventId)?.has(userId) === true
}
