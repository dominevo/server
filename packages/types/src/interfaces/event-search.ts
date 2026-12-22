/**
 * `pipelineAnalytics.searchEvents`: find tracks (and, for one camera, object events) by camera,
 * class, zone, time window and free text. Each hit carries an admin-UI link and a viewer link built
 * on the hub address flagged for app connections.
 *
 * Cameras are named with `deviceId` and/or `deviceIds`; only an administrator may omit them (the
 * fleet scan). The scope matcher refuses every other caller that names none
 * (`DEVICES_MUST_BE_NAMED_METHODS`), so the answer is never cut per caller after the fact.
 *
 * Bounded: the newest {@link EVENT_SEARCH_SCAN} tracks of the window are scanned and filtered, at
 * most `limit` are returned, and the answer says how many matches were left out
 * (`tracksTruncated`) and whether the window held more than was scanned
 * (`moreTracksAvailable`). A read that failed is `null` with its reason in `unavailable`: never an
 * empty list (D393).
 */
import { z } from 'zod'
import { OpsLinksSchema } from './track-report.js'

export const EVENT_SEARCH_DEFAULT_WINDOW_MINUTES = 60
export const EVENT_SEARCH_MAX_WINDOW_MINUTES = 7 * 24 * 60
export const EVENT_SEARCH_DEFAULT_LIMIT = 20
export const EVENT_SEARCH_MAX_LIMIT = 50
/** Tracks fetched from the window before the zone and text filters run. */
export const EVENT_SEARCH_SCAN = 200
/** Cameras one search may name. */
export const EVENT_SEARCH_MAX_DEVICES = 50

export const EventSearchInputSchema = z.object({
  /** One camera. With `deviceIds`, the scan covers the union. */
  deviceId: z.number().int().optional(),
  /** Cameras to search (1-50). A caller who is not an administrator must name the cameras: list them with `deviceManager.listAll`, already cut to what the caller may see. */
  deviceIds: z.array(z.number().int()).min(1).max(EVENT_SEARCH_MAX_DEVICES).optional(),
  className: z.string().max(64).optional(),
  /** Substring of a zone name the track visited. */
  zone: z.string().max(200).optional(),
  /** Free text over track id, class, zones and the camera's name. */
  text: z.string().max(200).optional(),
  /** Window length ending now (default 60, max 10080). */
  windowMinutes: z.number().int().min(1).max(EVENT_SEARCH_MAX_WINDOW_MINUTES).optional(),
  /** Default 20, max 50. */
  limit: z.number().int().min(1).max(EVENT_SEARCH_MAX_LIMIT).optional(),
})
export type EventSearchInput = z.infer<typeof EventSearchInputSchema>

export const EventSearchTrackHitSchema = z.object({
  deviceId: z.number(),
  deviceName: z.string().nullable(),
  trackId: z.string(),
  className: z.string(),
  firstSeen: z.number(),
  lastSeen: z.number(),
  durationMs: z.number(),
  state: z.string().nullable(),
  active: z.boolean().nullable(),
  zonesVisited: z.array(z.string()),
  links: OpsLinksSchema,
})

export const EventSearchEventHitSchema = z.object({
  id: z.number(),
  timestamp: z.number(),
  className: z.string().nullable(),
  trackId: z.string().nullable(),
  links: OpsLinksSchema,
})

/**
 * Why a read did not answer, as a closed set: the caller of a device-tier method never sees the raw
 * error text (it can name nodes, paths or devices); the original is logged on the hub.
 */
export const ReadFailureCodeSchema = z.enum(['timeout', 'unavailable', 'failed'])
export type ReadFailureCode = z.infer<typeof ReadFailureCodeSchema>

export const EventSearchEventsStateSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('not-asked') }),
  z.object({
    state: z.literal('read'),
    items: z.array(EventSearchEventHitSchema),
    /** True when the camera's events filled `limit`, so more may exist. */
    mayBeCut: z.boolean(),
  }),
  z.object({ state: z.literal('failed'), reason: ReadFailureCodeSchema }),
])
export type EventSearchEventsState = z.infer<typeof EventSearchEventsStateSchema>

export const EventSearchResultSchema = z.object({
  window: z.object({ sinceMs: z.number(), untilMs: z.number() }),
  /** `null` when the tracks (or the camera list they need) could not be read. */
  tracks: z.array(EventSearchTrackHitSchema).nullable(),
  /** Matches left out because of `limit`. */
  tracksTruncated: z.number().int().nonnegative(),
  /** True when the window holds more tracks than were scanned; `null` when unknown. */
  moreTracksAvailable: z.boolean().nullable(),
  /**
   * Object events, for exactly one named camera. `not-asked` when none or several cameras were
   * named; `failed` carries the reason the read did not answer (never an empty list).
   */
  events: EventSearchEventsStateSchema,
  linksUnavailable: z.string().nullable(),
  unavailable: z.record(z.string(), ReadFailureCodeSchema),
})
export type EventSearchResult = z.infer<typeof EventSearchResultSchema>
