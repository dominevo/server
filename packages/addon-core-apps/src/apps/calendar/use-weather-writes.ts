/**
 * use-weather-writes — add, rename and remove a place, in the list it belongs to. A person's own list is
 * `weather-forecast`; the house's is `weather-forecast-admin`, which only administrators may call. A refusal comes back as
 * its reason, a call that did not work as `failed`; the list is read again after every accepted change.
 */
import { useCapMutation } from '@dominevo/viewer-kit'
import { useCallback } from 'react'
import { useWeather } from './weather-context.js'
import type {
  WeatherAddPlaceInput,
  WeatherPlace,
  WeatherPlaceOwner,
  WeatherPlaceRefusal,
  WeatherPlaceResult,
  WeatherRemovePlaceResult,
} from './weather-types.js'

interface RenameInput {
  readonly placeId: string
  readonly name: string
}
interface RemoveInput {
  readonly placeId: string
}

/** `null`: done. */
export type PlaceWriteOutcome = WeatherPlaceRefusal | 'failed' | null

export interface PlaceAdded {
  readonly refusal: PlaceWriteOutcome
  /** The hub's id of the new place, when it was added. */
  readonly placeId: string | null
}

export interface WeatherWrites {
  readonly add: (owner: WeatherPlaceOwner, place: WeatherAddPlaceInput) => Promise<PlaceAdded>
  readonly rename: (place: WeatherPlace, name: string) => Promise<PlaceWriteOutcome>
  readonly remove: (place: WeatherPlace) => Promise<PlaceWriteOutcome>
  readonly adding: boolean
  readonly renaming: boolean
}

export function useWeatherWrites(): WeatherWrites {
  const { places } = useWeather()
  const { refetch } = places
  const addMine = useCapMutation<WeatherAddPlaceInput, WeatherPlaceResult>(
    'weatherForecast',
    'addPlace',
  )
  const addHouse = useCapMutation<WeatherAddPlaceInput, WeatherPlaceResult>(
    'weatherForecastAdmin',
    'addHousePlace',
  )
  const renameMine = useCapMutation<RenameInput, WeatherPlaceResult>(
    'weatherForecast',
    'renamePlace',
  )
  const renameHouse = useCapMutation<RenameInput, WeatherPlaceResult>(
    'weatherForecastAdmin',
    'renameHousePlace',
  )
  const removeMine = useCapMutation<RemoveInput, WeatherRemovePlaceResult>(
    'weatherForecast',
    'removePlace',
  )
  const removeHouse = useCapMutation<RemoveInput, WeatherRemovePlaceResult>(
    'weatherForecastAdmin',
    'removeHousePlace',
  )
  const settle = useCallback(
    async (
      write: Promise<WeatherPlaceResult | WeatherRemovePlaceResult>,
    ): Promise<PlaceWriteOutcome> => {
      try {
        const result = await write
        // A place that is gone means the list shown is an old one.
        if (result.ok || result.reason === 'not-found') refetch()
        return result.ok ? null : result.reason
      } catch {
        return 'failed'
      }
    },
    [refetch],
  )
  return {
    add: async (owner, place) => {
      const write = (owner === 'house' ? addHouse : addMine).mutateAsync(place)
      const refusal = await settle(write)
      if (refusal !== null) return { refusal, placeId: null }
      const added = await write
      return { refusal, placeId: added.ok ? added.place.id : null }
    },
    rename: ({ id, owner }, name) =>
      settle((owner === 'house' ? renameHouse : renameMine).mutateAsync({ placeId: id, name })),
    remove: ({ id, owner }) =>
      settle((owner === 'house' ? removeHouse : removeMine).mutateAsync({ placeId: id })),
    adding: addMine.isPending || addHouse.isPending,
    renaming: renameMine.isPending || renameHouse.isPending,
  }
}
