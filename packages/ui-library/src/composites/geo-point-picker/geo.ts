/** A radius below this is inside the noise of a phone fix; the ring never goes under it. */
export const MIN_RADIUS_M = 50
/** The radius a freshly clicked point gets. */
export const DEFAULT_RADIUS_M = 150

const EARTH_RADIUS_M = 6_371_000
const M_PER_DEGREE_LAT = 111_320

export interface GeoCoordinate {
  latitude: number
  longitude: number
}

const toRad = (deg: number): number => (deg * Math.PI) / 180

/** Great-circle distance in metres (haversine). */
export function distanceM(a: GeoCoordinate, b: GeoCoordinate): number {
  const dLat = toRad(b.latitude - a.latitude)
  const dLon = toRad(b.longitude - a.longitude)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The ring radius for a dragged handle: whole metres, never below the floor. */
export function clampRadiusM(metres: number): number {
  return Math.max(MIN_RADIUS_M, Math.round(metres))
}

/** The point `metres` due east of `from`, where the ring handle sits. */
export function eastOf(from: GeoCoordinate, metres: number): GeoCoordinate {
  const cos = Math.max(0.01, Math.cos(toRad(from.latitude)))
  return {
    latitude: from.latitude,
    longitude: from.longitude + metres / (M_PER_DEGREE_LAT * cos),
  }
}
