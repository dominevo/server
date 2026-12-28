/**
 * Whether a person is offered the history of a device, as the hub answers it. A chart first asks which
 * series the device has: that is one of the two reads the hub judges a chart by, and both ask for the
 * same right (`server/backend/src/auth/person-device-reach.ts`), so nothing is decided here.
 */
import { callFailureOf } from './call-failure'
import { useSeriesList } from './use-series'

/** Not answered yet, or a read that failed, is not a "no". Without a device nothing is asked. */
export function useHistoryOffer(callerId: string, deviceId: number | undefined): boolean {
  const { isError, error } = useSeriesList(callerId, deviceId)
  return !isError || callFailureOf(error).code !== 'no-access'
}
