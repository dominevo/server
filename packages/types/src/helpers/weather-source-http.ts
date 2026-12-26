/** What a failed HTTP exchange of a `weather-forecast-source` means, the same for every source. */
import type {
  WeatherFailureReason,
  WeatherSourceForecastResult,
} from '../capabilities/weather-forecast-source.cap.js'
import type { BoundedJsonResult } from './bounded-json.js'

type HttpFailure = Extract<BoundedJsonResult, { readonly ok: false }>

function reasonOf(failure: HttpFailure): WeatherFailureReason {
  if (failure.reason === 'timeout' || failure.reason === 'unreachable') return failure.reason
  if (failure.reason !== 'status') return 'bad-answer'
  const status = failure.status ?? 0
  if (status === 401 || status === 403) return 'key-refused'
  if (status === 429) return 'rate-limited'
  return status >= 500 ? 'unreachable' : 'bad-answer'
}

export function weatherFailureOfHttp(
  failure: HttpFailure,
): Extract<WeatherSourceForecastResult, { readonly ok: false }> {
  return {
    ok: false,
    reason: reasonOf(failure),
    ...(failure.retryAfterMs === undefined ? {} : { retryAfterMs: failure.retryAfterMs }),
  }
}
