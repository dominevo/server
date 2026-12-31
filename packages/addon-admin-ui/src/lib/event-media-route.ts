/** Where the pictures of events are served from, on the hub's root. Pure. */
export const EVENT_MEDIA_ROUTE = '/addon/pipeline-analytics/event-media' // hub-path-ok: composed on an explicit origin

/** "The best picture of this track". */
export const trackPicturePath = (trackId: string): string =>
  `${EVENT_MEDIA_ROUTE}/o/track/${encodeURIComponent(trackId)}`
