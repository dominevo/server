/**
 * Stays from a position trail: a pure function (planning#1383).
 *
 * A stay is a run of consecutive fixes each within max({@link STAY_MIN_RADIUS_M}, the fix's own
 * accuracy) of the running centre of the run, held at least {@link STAY_MIN_HOLD_MS}. The position
 * history records a coordinate only when it moved (a step-held series), so a stay can be ONE fix
 * followed by hours of silence: the device is taken to be there until the next fix that is not.
 * A gap in fixes therefore never ends a stay when the next fix is still inside it.
 *
 * The history records no fix accuracy yet, so in production the radius is a flat
 * {@link STAY_MIN_RADIUS_M}; the accuracy term is kept (and specced) for when it does.
 */

import type { Place } from '@dominevo/types'

/** Smallest radius of a stay, metres. */
export const STAY_MIN_RADIUS_M: number = 75
/** Shortest time a stay is held, ms. */
export const STAY_MIN_HOLD_MS: number = 5 * 60 * 1000

/**
 * One position of the trail. `accuracyM` is null when the source does not say: the location
 * history records no accuracy yet, so every fix read from it carries null and the radius is a flat
 * {@link STAY_MIN_RADIUS_M} until it does. The parameter stays so the rule is ready for it.
 */
export interface TrailFix {
  readonly atMs: number
  readonly lat: number
  readonly lon: number
  readonly accuracyM: number | null
}

export interface StayWindow {
  readonly sinceMs: number
  readonly untilMs: number
  /** The hub clock: a stay that runs to the last fix is ongoing only when the window reaches it. */
  readonly nowMs: number
}

/** A stay before its address and places are known. */
export interface RawStay {
  readonly startMs: number
  readonly endMs: number | null
  readonly lat: number
  readonly lon: number
  readonly fixCount: number
  readonly startsBeforeWindow: boolean
  /** The window ended while the device was still there: `endMs` is the window end. */
  readonly endsAfterWindow: boolean
}

interface Cluster {
  startMs: number
  lat: number
  lon: number
  count: number
  seededBeforeWindow: boolean
}

const EARTH_RADIUS_M = 6_371_000

/** Great-circle distance, metres. */
export function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLon = toRad(bLon - aLon)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Placement is the circle of the place: the stay's centre is inside it. */
export function placeIdsAt(places: readonly Place[], lat: number, lon: number): string[] {
  return places
    .filter((place) => distanceM(place.latitude, place.longitude, lat, lon) <= place.radiusM)
    .map((place) => place.id)
}

function radiusOf(fix: TrailFix): number {
  return Math.max(STAY_MIN_RADIUS_M, fix.accuracyM ?? 0)
}

function joins(cluster: Cluster, fix: TrailFix): boolean {
  return distanceM(cluster.lat, cluster.lon, fix.lat, fix.lon) <= radiusOf(fix)
}

function absorb(cluster: Cluster, fix: TrailFix): void {
  cluster.count += 1
  cluster.lat += (fix.lat - cluster.lat) / cluster.count
  cluster.lon += (fix.lon - cluster.lon) / cluster.count
}

function opened(fix: TrailFix, seededBeforeWindow: boolean): Cluster {
  return {
    startMs: fix.atMs,
    lat: fix.lat,
    lon: fix.lon,
    count: 1,
    seededBeforeWindow,
  }
}

function rawStayOf(cluster: Cluster, endMs: number | null, endsAfterWindow: boolean): RawStay {
  return {
    startMs: cluster.startMs,
    endMs,
    lat: cluster.lat,
    lon: cluster.lon,
    fixCount: cluster.count,
    startsBeforeWindow: cluster.seededBeforeWindow,
    endsAfterWindow,
  }
}

/** Two stays of one place split by a stray fix: the second takes over the first. */
function mergeBlips(stays: readonly RawStay[]): RawStay[] {
  const merged: RawStay[] = []
  for (const stay of stays) {
    const previous = merged[merged.length - 1]
    const closeInTime =
      previous !== undefined &&
      previous.endMs !== null &&
      stay.startMs - previous.endMs < STAY_MIN_HOLD_MS
    if (
      previous !== undefined &&
      closeInTime &&
      distanceM(previous.lat, previous.lon, stay.lat, stay.lon) <= STAY_MIN_RADIUS_M
    ) {
      const count = previous.fixCount + stay.fixCount
      merged[merged.length - 1] = {
        startMs: previous.startMs,
        endMs: stay.endMs,
        lat: (previous.lat * previous.fixCount + stay.lat * stay.fixCount) / count,
        lon: (previous.lon * previous.fixCount + stay.lon * stay.fixCount) / count,
        fixCount: count,
        startsBeforeWindow: previous.startsBeforeWindow,
        endsAfterWindow: stay.endsAfterWindow,
      }
      continue
    }
    merged.push(stay)
  }
  return merged
}

/**
 * The stays of a trail, oldest first. `fixes` must be sorted by time; `held` is the last fix
 * before the window (the value the step-held series carried into it), or null when there is none:
 * a stay it opens is clipped to the window start and flagged `startsBeforeWindow`.
 */
export function clusterStays(
  fixes: readonly TrailFix[],
  held: TrailFix | null,
  window: StayWindow,
): RawStay[] {
  const trail: Array<{ fix: TrailFix; seeded: boolean }> = [
    ...(held === null ? [] : [{ fix: { ...held, atMs: window.sinceMs }, seeded: true }]),
    ...fixes
      .filter((fix) => fix.atMs >= window.sinceMs && fix.atMs <= window.untilMs)
      .map((fix) => ({ fix, seeded: false })),
  ]
  const first = trail[0]
  if (first === undefined) return []
  const stays: RawStay[] = []
  let cluster = opened(first.fix, first.seeded)
  const close = (endMs: number | null, heldUntilMs: number, endsAfterWindow: boolean): void => {
    if (heldUntilMs - cluster.startMs >= STAY_MIN_HOLD_MS) {
      stays.push(rawStayOf(cluster, endMs, endsAfterWindow))
    }
  }
  for (const { fix } of trail.slice(1)) {
    if (joins(cluster, fix)) {
      absorb(cluster, fix)
      continue
    }
    close(fix.atMs, fix.atMs, false)
    cluster = opened(fix, false)
  }
  const ongoing = window.untilMs >= window.nowMs
  const runsUntilMs = Math.min(window.untilMs, window.nowMs)
  close(ongoing ? null : window.untilMs, runsUntilMs, !ongoing)
  return mergeBlips(stays)
}

/**
 * Step-held coordinates to fixes: each coordinate series records only when it changed, so a fix
 * at time t takes the newest value of each series at or before t. A time before both coordinates
 * are known yields no fix.
 */
export interface CoordinatePoint {
  readonly atMs: number
  readonly value: number
}

export function fixesFromSeries(
  latitudes: readonly CoordinatePoint[],
  longitudes: readonly CoordinatePoint[],
  heldLat: number | null,
  heldLon: number | null,
): TrailFix[] {
  const times = [...new Set([...latitudes, ...longitudes].map((point) => point.atMs))].sort(
    (a, b) => a - b,
  )
  const fixes: TrailFix[] = []
  let lat = heldLat
  let lon = heldLon
  let li = 0
  let oi = 0
  for (const atMs of times) {
    for (let p = latitudes[li]; p !== undefined && p.atMs <= atMs; p = latitudes[++li])
      lat = p.value
    for (let p = longitudes[oi]; p !== undefined && p.atMs <= atMs; p = longitudes[++oi])
      lon = p.value
    if (lat !== null && lon !== null) fixes.push({ atMs, lat, lon, accuracyM: null })
  }
  return fixes
}
