/**
 * weather-types — the shapes of the weather, taken from the hub's own cap definitions (`weather-forecast`,
 * `weather-forecast-admin`). Types only: nothing of the schemas reaches the bundle.
 */
import type {
  WeatherAddPlaceInput,
  WeatherCondition,
  WeatherCredit,
  WeatherDay,
  WeatherFailureReason,
  WeatherForecastAnswer,
  WeatherHour,
  WeatherNextPrecipitation,
  WeatherPlace,
  WeatherPlaceHit,
  WeatherPlaceRefusal,
  WeatherPlaceResult,
  WeatherPlaceSearchAnswer,
  WeatherRemovePlaceResult,
} from '@dominevo/types'

export type {
  WeatherAddPlaceInput,
  WeatherCondition,
  WeatherCredit,
  WeatherDay,
  WeatherFailureReason,
  WeatherForecastAnswer,
  WeatherHour,
  WeatherNextPrecipitation,
  WeatherPlace,
  WeatherPlaceHit,
  WeatherPlaceRefusal,
  WeatherPlaceResult,
  WeatherPlaceSearchAnswer,
  WeatherRemovePlaceResult,
}
/** An answer that holds a forecast, of whatever age. */
export type WeatherReady = Extract<WeatherForecastAnswer, { readonly state: 'ready' }>
export type WeatherUnavailable = Extract<WeatherForecastAnswer, { readonly state: 'unavailable' }>
/** Whose list a place is in: the house's, changed by administrators, or the person's own. */
export type WeatherPlaceOwner = WeatherPlace['owner']
