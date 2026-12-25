/**
 * The position trail of a device, read whole, and the stays at its end (D1250). The recorder and
 * the readers both come through here, so what is saved and what is shown cannot disagree.
 */
import {
  type CoordinatePoint,
  clusterStays,
  fixesFromSeries,
  type RawStay,
  type TrailFix,
} from './stay-clustering.js'
import type { SavedStay } from './stay-store.js'

/** The history key of each coordinate of the position series (`cap:<cap>.<field>`). */
export const STAY_LATITUDE_KEY: string = 'cap:location.latitude'
export const STAY_LONGITUDE_KEY: string = 'cap:location.longitude'

/** A cut answer is asked again in halves, down to this; a slice this short still cut is lost. */
export const TRAIL_MIN_SLICE_MS: number = 60 * 60 * 1000

/** One coordinate series over a window, as the history answered it. */
export interface CoordinateRead {
  /** The value held into the window (the last point before it); null = none. */
  readonly held: number | null
  /** When that point was; null = none. */
  readonly heldAtMs: number | null
  readonly points: readonly CoordinatePoint[]
  /** The history cut the answer to its newest points. */
  readonly truncated: boolean
}

/** One coordinate of the position series over a window; throws when the history cannot answer. */
export type ReadCoordinate = (
  deviceId: number,
  key: string,
  fromMs: number,
  toMs: number,
) => Promise<CoordinateRead>

export interface Trail {
  readonly fixes: readonly TrailFix[]
  /** Where the device was when the window opened, at the window start; null = not known. */
  readonly held: TrailFix | null
  readonly truncated: boolean
}

async function readWhole(
  read: ReadCoordinate,
  deviceId: number,
  key: string,
  fromMs: number,
  toMs: number,
): Promise<CoordinateRead> {
  const answer = await read(deviceId, key, fromMs, toMs)
  if (!answer.truncated || toMs - fromMs <= TRAIL_MIN_SLICE_MS) return answer
  const middle = Math.floor((fromMs + toMs) / 2)
  const older = await readWhole(read, deviceId, key, fromMs, middle)
  const newer = await readWhole(read, deviceId, key, middle, toMs)
  const byTime = new Map(
    [...older.points, ...newer.points].map((point) => [point.atMs, point] as const),
  )
  return {
    held: older.held,
    heldAtMs: older.heldAtMs,
    points: [...byTime.values()].sort((a, b) => a.atMs - b.atMs),
    truncated: older.truncated || newer.truncated,
  }
}

export async function readTrail(
  read: ReadCoordinate,
  deviceId: number,
  fromMs: number,
  toMs: number,
): Promise<Trail> {
  const [lat, lon] = await Promise.all([
    readWhole(read, deviceId, STAY_LATITUDE_KEY, fromMs, toMs),
    readWhole(read, deviceId, STAY_LONGITUDE_KEY, fromMs, toMs),
  ])
  return {
    fixes: fixesFromSeries(lat.points, lon.points, lat.held, lon.held),
    held:
      lat.held === null || lon.held === null
        ? null
        : { atMs: fromMs, lat: lat.held, lon: lon.held, accuracyM: null },
    truncated: lat.truncated || lon.truncated,
  }
}

export interface StayTail {
  readonly stays: readonly RawStay[]
  /**
   * The last saved stay was computed again and `stays` carries it. False: the trail no longer
   * reaches back to its start (cut or pruned), so the row stands as it is and `stays` begins after
   * it.
   */
  readonly replacesLast: boolean
  /** The newest position known; null = none at all. */
  readonly lastFix: TrailFix | null
  readonly truncated: boolean
}

/** The stays from the start of `last`, the newest row of the device's own trail, to `untilMs`. */
export async function readTail(
  read: ReadCoordinate,
  last: SavedStay,
  untilMs: number,
  nowMs: number,
): Promise<StayTail> {
  const { startMs } = last
  const trail = await readTrail(read, last.deviceId, startMs, untilMs)
  const { truncated } = trail
  const lastFix = trail.fixes[trail.fixes.length - 1] ?? trail.held
  const reachesStart = last.body.startClipped
    ? trail.held !== null
    : trail.fixes[0]?.atMs === startMs
  if (reachesStart && !truncated) {
    // A stay that starts on its own fix must not be seeded with the position before it.
    const held = last.body.startClipped ? trail.held : null
    const stays = clusterStays(trail.fixes, held, { sinceMs: startMs, untilMs, nowMs })
    return { stays, replacesLast: true, lastFix, truncated }
  }
  const { endMs } = last.body
  const after = trail.fixes.filter((fix) => fix.atMs >= endMs)
  const earlier = trail.fixes.filter((fix) => fix.atMs < endMs)
  const held =
    after[0]?.atMs === endMs
      ? null
      : (earlier[earlier.length - 1] ?? (truncated ? null : trail.held))
  const stays = clusterStays(after, held, { sinceMs: endMs, untilMs, nowMs })
  return { stays, replacesLast: false, lastFix, truncated }
}
