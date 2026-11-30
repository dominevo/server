/**
 * useEventsLiveRefresh — auto-refresh the Detection Intelligence Events feed
 * when the backend reports pipeline activity, instead of waiting for the
 * 30s `getKeyEvents` poll fallback (`refetchInterval` in
 * `use-key-events-feed.ts`).
 *
 * A thin binding of the shared `useEventInvalidation` over the two live
 * categories a key-event can derive from — `PipelineAnalyticsDetectionEvent`
 * (a fresh detection) and `PipelineAnalyticsTrackEnded` (a track summary
 * finalized). A burst collapses into ONE invalidation of the `['events-feed']`
 * query root ~2000ms after its first event; that prefix matches every
 * per-device feed key. The key is not a tRPC path, hence `keyShape: 'raw'`.
 *
 * ## Why `paused` exists
 *
 * The feed is time-sorted, so an invalidation that lands while the operator is
 * reading a card REORDERS the grid under them: new events go in at the top and
 * everything they were looking at moves down. Refreshing a list is only helpful
 * when nobody is using it.
 *
 * So the caller passes `paused` for "the operator is busy with this list". While
 * paused the subscription and the coalescing window keep running — only the
 * *application* of the result is deferred, and `pending` goes true so the UI can
 * offer it. The moment `paused` goes false the owed refresh flushes
 * automatically; `refreshNow()` applies it on demand.
 */
import { useEventInvalidation } from '@dominevo/ui-library'
import { EventCategory } from '@dominevo/types'

const EVENTS_FEED_KEY = ['events-feed']
const CATEGORIES = [
  EventCategory.PipelineAnalyticsDetectionEvent,
  EventCategory.PipelineAnalyticsTrackEnded,
]
const DEBOUNCE_MS = 2_000

export interface EventsLiveRefreshOptions {
  /**
   * Hold refreshes back — set while the operator is engaged with the feed (a
   * detail panel open, a selection in progress, scrolled into the list).
   */
  readonly paused?: boolean
}

export interface EventsLiveRefresh {
  /** A refresh arrived while paused and has not been applied yet. */
  readonly pending: boolean
  /** Apply an owed refresh now. */
  readonly refreshNow: () => void
}

export function useEventsLiveRefresh(options?: EventsLiveRefreshOptions): EventsLiveRefresh {
  return useEventInvalidation(EVENTS_FEED_KEY, CATEGORIES, {
    keyShape: 'raw',
    debounceMs: DEBOUNCE_MS,
    initial: false,
    paused: options?.paused === true,
  })
}
