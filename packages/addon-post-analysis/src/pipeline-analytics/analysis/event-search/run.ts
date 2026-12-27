/**
 * `searchEvents`: find tracks (and, for one camera, object events) by camera, class, zone, time
 * window and free text (the `ops_events` tool).
 *
 * Bounded by construction: one window (at most a week), one newest-first scan of
 * {@link EVENT_SEARCH_SCAN} tracks, at most `limit` hits, and the answer says what it cut. A read
 * that fails is `null` with its reason in `unavailable`, never an empty list (D393). Links are built
 * from the hub's address palette (`appConnections`), never an env var or a loopback address.
 */
import type {
  EventSearchInput,
  EventSearchResult,
  LinkAddresses,
  OpsLinkBase,
  ReadFailureCode,
  Track,
  TrackSource,
} from '@dominevo/types'
import {
  EVENT_SEARCH_DEFAULT_LIMIT,
  EVENT_SEARCH_DEFAULT_WINDOW_MINUTES,
  EVENT_SEARCH_MAX_LIMIT,
  EVENT_SEARCH_MAX_WINDOW_MINUTES,
  EVENT_SEARCH_SCAN,
  opsLinksFor,
  pickLinkBase,
} from '@dominevo/types'
import { attempt, failureCodeOf } from '../read.js'

export type SearchedTrack = Pick<
  Track,
  'trackId' | 'deviceId' | 'className' | 'firstSeen' | 'lastSeen'
> &
  Partial<Pick<Track, 'state' | 'active' | 'classes' | 'zonesVisited'>>

export interface SearchedEvent {
  readonly id: number
  readonly timestamp: number
  readonly className?: string | undefined
  readonly trackId?: string | undefined
}

export interface EventSearchPorts {
  readonly listCameras: () => Promise<
    readonly { id: number; name: string; disabled?: boolean | undefined }[]
  >
  readonly listRecentTracks: (q: {
    deviceIds: number[]
    since: number
    until: number
    limit: number
    projection: 'slim'
    classes?: string[]
    excludeSources?: TrackSource[]
  }) => Promise<{ readonly tracks: readonly SearchedTrack[]; readonly nextCursor: string | null }>
  readonly getObjectEvents: (q: {
    deviceId: number
    since: number
    until: number
    limit: number
    projection: 'slim'
    classFilter?: string
  }) => Promise<readonly SearchedEvent[]>
  readonly readAddresses: () => Promise<LinkAddresses>
  /** Logs the original failure text on the hub (tagged with the device when one is known). */
  readonly logFailure: (part: string, deviceId: number | undefined, message: string) => void
}

const includes = (haystack: readonly string[], needle: string): boolean => {
  const n = needle.toLowerCase()
  return haystack.some((h) => h.toLowerCase().includes(n))
}

/** Zone filter over the zones the track visited; text filter over id, classes, zones and the camera's name. */
export function eventSearchTrackMatches(
  track: SearchedTrack,
  deviceName: string | null,
  args: Pick<EventSearchInput, 'zone' | 'text'>,
): boolean {
  const zones = track.zonesVisited ?? []
  if (args.zone !== undefined && args.zone !== '' && !includes(zones, args.zone)) return false
  if (args.text !== undefined && args.text !== '') {
    const fields = [
      track.trackId,
      track.className,
      ...(track.classes ?? []),
      ...zones,
      ...(deviceName === null ? [] : [deviceName]),
    ]
    if (!includes(fields, args.text)) return false
  }
  return true
}

export async function searchEvents(
  ports: EventSearchPorts,
  input: EventSearchInput,
  now: number,
): Promise<EventSearchResult> {
  const unavailable: { [part: string]: ReadFailureCode } = {}
  const fail = (part: string, deviceId: number | undefined, reason: string): ReadFailureCode => {
    ports.logFailure(part, deviceId, reason)
    const code = failureCodeOf(reason)
    unavailable[part] = code
    return code
  }
  const windowMinutes = Math.min(
    input.windowMinutes ?? EVENT_SEARCH_DEFAULT_WINDOW_MINUTES,
    EVENT_SEARCH_MAX_WINDOW_MINUTES,
  )
  const limit = Math.min(input.limit ?? EVENT_SEARCH_DEFAULT_LIMIT, EVENT_SEARCH_MAX_LIMIT)
  const since = now - windowMinutes * 60_000
  const window = { sinceMs: since, untilMs: now }

  const [camerasRead, addressRead] = await Promise.all([
    attempt(() => ports.listCameras()),
    attempt(() => ports.readAddresses()),
  ])
  const names = new Map<number, string>()
  if (camerasRead.ok) for (const c of camerasRead.value) names.set(c.id, c.name)
  else fail('cameras', undefined, camerasRead.reason)
  let link: OpsLinkBase | null = null
  if (addressRead.ok) link = pickLinkBase(addressRead.value)
  const linksUnavailable =
    link === null
      ? addressRead.ok
        ? null
        : fail('addresses', undefined, addressRead.reason)
      : (link.reason ?? null)
  const linksOf = (deviceId: number, atMs: number) =>
    link === null ? { admin: null, viewer: null } : opsLinksFor(link, deviceId, atMs)

  const named = [
    ...new Set([
      ...(input.deviceId !== undefined ? [input.deviceId] : []),
      ...(input.deviceIds ?? []),
    ]),
  ]
  let deviceIds: number[] | null
  if (named.length > 0) deviceIds = named
  else
    deviceIds = camerasRead.ok
      ? camerasRead.value.filter((c) => c.disabled !== true).map((c) => c.id)
      : null

  let tracks: EventSearchResult['tracks'] = null
  let tracksTruncated = 0
  let more: boolean | null = null
  if (deviceIds !== null) {
    const read = await attempt(() =>
      ports.listRecentTracks({
        deviceIds,
        since,
        until: now,
        limit: EVENT_SEARCH_SCAN,
        projection: 'slim',
        ...(input.className ? { classes: [input.className] } : {}),
        ...(input.excludeSources ? { excludeSources: input.excludeSources } : {}),
      }),
    )
    if (read.ok) {
      more = read.value.nextCursor !== null
      const inScope = new Set(deviceIds)
      const hits = read.value.tracks
        .filter((t) => inScope.has(t.deviceId))
        .filter((t) => (input.className ? t.className === input.className : true))
        .filter((t) => eventSearchTrackMatches(t, names.get(t.deviceId) ?? null, input))
        .map((t) => ({
          deviceId: t.deviceId,
          deviceName: names.get(t.deviceId) ?? null,
          trackId: t.trackId,
          className: t.className,
          firstSeen: t.firstSeen,
          lastSeen: t.lastSeen,
          durationMs: t.lastSeen - t.firstSeen,
          state: t.state ?? null,
          active: t.active ?? null,
          zonesVisited: [...(t.zonesVisited ?? [])],
          links: linksOf(t.deviceId, t.firstSeen),
        }))
      tracks = hits.slice(0, limit)
      tracksTruncated = Math.max(0, hits.length - limit)
    } else {
      for (const id of named.length > 0 ? named : [undefined]) fail('tracks', id, read.reason)
    }
  }

  let events: EventSearchResult['events'] = { state: 'not-asked' }
  // Object events are read for exactly one named camera.
  const single = named.length === 1 ? named[0] : undefined
  if (single !== undefined) {
    const deviceId = single
    const read = await attempt(() =>
      ports.getObjectEvents({
        deviceId,
        since,
        until: now,
        limit,
        projection: 'slim',
        ...(input.className ? { classFilter: input.className } : {}),
      }),
    )
    if (read.ok) {
      const items = read.value
        .filter((e) =>
          input.text ? includes([e.trackId ?? '', e.className ?? ''], input.text) : true,
        )
        .map((e) => ({
          id: e.id,
          timestamp: e.timestamp,
          className: e.className ?? null,
          trackId: e.trackId ?? null,
          links: linksOf(deviceId, e.timestamp),
        }))
      events = { state: 'read', items, mayBeCut: read.value.length >= limit }
    } else {
      events = { state: 'failed', reason: fail('events', deviceId, read.reason) }
    }
  }

  return {
    window,
    tracks,
    tracksTruncated,
    moreTracksAvailable: more,
    events,
    linksUnavailable,
    unavailable,
  }
}
