/**
 * The crossing rule, pure: given what a device was inside and one location fix,
 * which places did it enter and leave.
 *
 * - Enter at the radius; leave only beyond `radius + max(25 m, accuracy)`, so a
 *   fix jittering around the edge never flaps.
 * - A fix whose accuracy exceeds a place's radius decides nothing about it.
 * - A fix not newer than the last decided one, or without coordinates or time,
 *   decides nothing at all.
 */
import type { Place } from '@dominevo/types'

/** The smallest leave margin beyond the radius, metres. */
export const MIN_LEAVE_MARGIN_M = 25
/** The presence state outside every place. */
export const NOT_HOME = 'not_home'

const EARTH_RADIUS_M = 6_371_000

/** What the engine remembers per device. `placeIds` is in entry order (last = most recent). */
export interface MembershipState {
  readonly placeIds: readonly string[]
  /** `fixAt` of the last fix that decided anything; null = none yet. */
  readonly lastFixAt: number | null
}

export interface LocationFix {
  readonly latitude: number | null
  readonly longitude: number | null
  readonly accuracy: number | null
  readonly fixAt: number | null
}

export interface Crossing {
  readonly next: MembershipState
  readonly entered: readonly string[]
  readonly left: readonly string[]
}

const toRad = (deg: number): number => (deg * Math.PI) / 180

/** Great-circle distance between two WGS84 points, metres. */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)))
}

function unchanged(prev: MembershipState): Crossing {
  return { next: prev, entered: [], left: [] }
}

/** Ids the membership holds that no place carries any more: the device left them. */
export function dropVanishedPlaces(prev: MembershipState, places: readonly Place[]): Crossing {
  const known = new Set(places.map((p) => p.id))
  const left = prev.placeIds.filter((id) => !known.has(id))
  if (left.length === 0) return unchanged(prev)
  return {
    next: { placeIds: prev.placeIds.filter((id) => known.has(id)), lastFixAt: prev.lastFixAt },
    entered: [],
    left,
  }
}

export function evaluateFix(
  prev: MembershipState,
  fix: LocationFix,
  places: readonly Place[],
): Crossing {
  const { latitude, longitude, fixAt } = fix
  if (latitude === null || longitude === null || fixAt === null) return unchanged(prev)
  if (prev.lastFixAt !== null && fixAt <= prev.lastFixAt) return unchanged(prev)

  const vanished = dropVanishedPlaces(prev, places)
  let ids: readonly string[] = vanished.next.placeIds
  const entered: string[] = []
  const left: string[] = [...vanished.left]
  let decided = false
  for (const place of places) {
    if (fix.accuracy !== null && fix.accuracy > place.radiusM) continue
    decided = true
    const distance = distanceMeters(latitude, longitude, place.latitude, place.longitude)
    const inside = ids.includes(place.id)
    if (!inside && distance <= place.radiusM) {
      ids = [...ids, place.id]
      entered.push(place.id)
    } else if (
      inside &&
      distance > place.radiusM + Math.max(MIN_LEAVE_MARGIN_M, fix.accuracy ?? 0)
    ) {
      ids = ids.filter((id) => id !== place.id)
      left.push(place.id)
    }
  }
  if (!decided && left.length === 0) return unchanged(prev)
  return { next: { placeIds: ids, lastFixAt: decided ? fixAt : prev.lastFixAt }, entered, left }
}

/**
 * The presence verdict: the place entered most recently among those the device
 * is in, else `not_home`; null while no fix ever decided anything.
 */
export function presenceOf(state: MembershipState, places: readonly Place[]): string | null {
  if (state.lastFixAt === null) return null
  const byId = new Map(places.map((p) => [p.id, p.name]))
  for (const id of state.placeIds.toReversed()) {
    const name = byId.get(id)
    if (name !== undefined) return name
  }
  return NOT_HOME
}
