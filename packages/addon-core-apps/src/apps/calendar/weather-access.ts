/** weather-access — who has the weather, and what is remembered about it, as decisions without React. */
import { isUnknownProcedure } from './calendar-hub-errors.js'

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

/** What the question for the places has told so far: nothing yet, that the hub has the weather, that it has none, or nothing because it failed. */
export type WeatherProbe = 'waiting' | 'has' | 'missing' | 'failed'

export interface ProbeRead {
  /** The places; `null` when the hub has no such capability, `undefined` while nothing was read. */
  readonly data: unknown
  readonly isError: boolean
  readonly error: unknown
}

export function probeOf({ data, isError, error }: ProbeRead): WeatherProbe {
  if (data === null || (isError && isUnknownProcedure(error))) return 'missing'
  if (data !== undefined) return 'has'
  return isError ? 'failed' : 'waiting'
}

export interface WeatherAccessInput {
  /** What the hub says about this session's `weather.view`. */
  readonly feature: 'pending' | 'granted' | 'denied' | 'unavailable'
  readonly probe: WeatherProbe
  readonly remembered: boolean
}

export interface WeatherAccess {
  readonly offered: boolean
  readonly readable: boolean
}

const NONE: WeatherAccess = { offered: false, readable: false }

export function weatherAccess({ feature, probe, remembered }: WeatherAccessInput): WeatherAccess {
  if (feature === 'denied' || feature === 'unavailable') return NONE
  if (feature === 'pending' || probe === 'waiting') return { offered: remembered, readable: false }
  switch (probe) {
    case 'has':
      return { offered: true, readable: true }
    case 'missing':
      return NONE
    case 'failed':
      // Not a yes and not a no: who had the weather here before still has it.
      return { offered: remembered, readable: remembered }
  }
}
