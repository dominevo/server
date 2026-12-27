/**
 * use-weather-writes — add, rename and remove a place, in the list it belongs to. A person's own list is
 * `weather-forecast`; the house's is `weather-forecast-admin`, which only administrators may call. A refusal comes back as
 * its reason, a call that did not work as `failed`; the list is read again after every accepted change.
 */
import { useCapMutation } from '@dominevo/viewer-kit'
import { useCallback } from 'react'
import { isForbidden, isInputRefused } from './calendar-hub-errors.js'
import { useWeather } from './weather-context.js'
import type { PlaceWriteFailure } from './weather-messages.js'
import { PLACE_NAME_MAX } from './weather-model.js'
import type {
  WeatherAddPlaceInput,
  WeatherPlace,
  WeatherPlaceOwner,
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
export type PlaceWriteOutcome = PlaceWriteFailure | null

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
  readonly removing: boolean
}

/** A name as the hub keeps it. */
const keptName = (name: string): string => name.trim().slice(0, PLACE_NAME_MAX).trim()

function failureOf(error: unknown): PlaceWriteFailure {
  if (isForbidden(error)) return 'forbidden'
  return isInputRefused(error) ? 'invalid' : 'failed'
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
      } catch (error) {
        return failureOf(error)
      }
    },
    [refetch],
  )
  return {
    add: async (owner, place) => {
      const write = (owner === 'house' ? addHouse : addMine).mutateAsync({
        ...place,
        name: keptName(place.name),
      })
      const refusal = await settle(write)
      if (refusal !== null) return { refusal, placeId: null }
      const added = await write
      return { refusal, placeId: added.ok ? added.place.id : null }
    },
    rename: ({ id, owner }, name) =>
      settle(
        (owner === 'house' ? renameHouse : renameMine).mutateAsync({
          placeId: id,
          name: keptName(name),
        }),
      ),
    remove: async ({ id, owner }) => {
      const outcome = await settle(
        (owner === 'house' ? removeHouse : removeMine).mutateAsync({ placeId: id }),
      )
      // Gone already, by another device or a request sent twice: what was asked for is so.
      return outcome === 'not-found' ? null : outcome
    },
    adding: addMine.isPending || addHouse.isPending,
    renaming: renameMine.isPending || renameHouse.isPending,
    removing: removeMine.isPending || removeHouse.isPending,
  }
}
