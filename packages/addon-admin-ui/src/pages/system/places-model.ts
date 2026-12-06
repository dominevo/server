/**
 * The Places page's draft: what the dialog edits before Save, and the one place that turns it into
 * the `places.upsert` input. A place without a name or without a point on the map is not savable.
 */
import { PLACE_DEFAULT_RADIUS_M, type Place, type PlaceInput } from '@dominevo/types'

export interface PlaceDraft {
  /** Absent for a new place. */
  readonly id?: string
  readonly name: string
  /** `null` until the operator has put the place on the map. */
  readonly latitude: number | null
  readonly longitude: number | null
  readonly radiusM: number
}

export const EMPTY_PLACE_DRAFT: PlaceDraft = {
  name: '',
  latitude: null,
  longitude: null,
  radiusM: PLACE_DEFAULT_RADIUS_M,
}

export function draftOfPlace(place: Place): PlaceDraft {
  return {
    id: place.id,
    name: place.name,
    latitude: place.latitude,
    longitude: place.longitude,
    radiusM: place.radiusM,
  }
}

/** The upsert input, or `null` while the draft cannot be saved yet. */
export function inputOfPlaceDraft(draft: PlaceDraft): PlaceInput | null {
  const name = draft.name.trim()
  if (name === '' || draft.latitude === null || draft.longitude === null) return null
  return {
    ...(draft.id === undefined ? {} : { id: draft.id }),
    name,
    latitude: draft.latitude,
    longitude: draft.longitude,
    radiusM: draft.radiusM,
  }
}

/** `45.46420, 9.19000` — five decimals is about a metre. */
export function formatCoordinates(latitude: number, longitude: number): string {
  return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
}
