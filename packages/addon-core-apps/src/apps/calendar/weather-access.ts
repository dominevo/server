/** weather-access — who has the weather, and what is remembered about it, as decisions without React. */

/** The hub's own id of the home: always in the list, whether or not its position is set. */
export const HOME_PLACE_ID = 'home'

export interface WeatherMemory {
  /** The place the person last chose on the Weather page. */
  readonly placeId: string
  /** The entry was in the bar the last time the hub said so. */
  readonly offered: boolean
}

export const NOTHING_REMEMBERED: WeatherMemory = { placeId: HOME_PLACE_ID, offered: false }

/** The stored document; anything unreadable is nothing remembered. */
export function parseWeatherMemory(raw: string | null): WeatherMemory {
  if (raw === null) return NOTHING_REMEMBERED
  let stored: unknown
  try {
    stored = JSON.parse(raw)
  } catch {
    return NOTHING_REMEMBERED
  }
  if (typeof stored !== 'object' || stored === null) return NOTHING_REMEMBERED
  const placeId =
    'placeId' in stored && typeof stored.placeId === 'string' && stored.placeId !== ''
      ? stored.placeId
      : HOME_PLACE_ID
  return { placeId, offered: 'offered' in stored && stored.offered === true }
}

export interface WeatherAccessInput {
  /** What the hub says about this session's `weather.view`. */
  readonly feature: 'pending' | 'granted' | 'denied' | 'unavailable'
  /** The hub answered the places, or refused them. */
  readonly answered: boolean
  /** It answered that it has no such capability. */
  readonly missing: boolean
  readonly remembered: boolean
}

export interface WeatherAccess {
  readonly offered: boolean
  readonly readable: boolean
}

const NONE: WeatherAccess = { offered: false, readable: false }

export function weatherAccess({
  feature,
  answered,
  missing,
  remembered,
}: WeatherAccessInput): WeatherAccess {
  if (feature === 'denied' || feature === 'unavailable') return NONE
  if (feature === 'pending' || !answered) return { offered: remembered, readable: false }
  return missing ? NONE : { offered: true, readable: true }
}
