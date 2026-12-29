/**
 * Whether a person is offered the history of a device, as the hub answers it. A chart first asks which
 * series the device has: that is one of the two reads the hub judges a chart by, and both ask for the
 * same right (`server/backend/src/auth/person-device-reach.ts`), so nothing is decided here.
 */
import { callFailureOf } from './call-failure'
import type { DeviceTile } from '@dominevo/types'
import { drawnDevice } from '../detail/use-device-detail'
import { chartsHistory, mayKeepHistory, type StyleSubject } from '../model/style-sizes'
import { isDrawnSeries } from '../widgets/style/complete/history-parts'
import { useSeriesList } from './use-series'

export interface HistoryOffer {
  /** Not answered yet, or a read that failed, is not a "no". */
  readonly allowed: boolean
  /** The device keeps something that can be drawn; `null` until the hub answers which readings it has. */
  readonly kept: boolean | null
}

/** Without a device nothing is asked. */
export function useHistoryOffer(callerId: string, deviceId: number | undefined): HistoryOffer {
  const { data, isError, error } = useSeriesList(callerId, deviceId)
  return {
    allowed: !isError || callFailureOf(error).code !== 'no-access',
    kept: data === undefined ? null : data.some(isDrawnSeries),
  }
}

/** What the styles of a device need to know of its history, `tile` being that of the device. */
export function useReadsHistory(
  callerId: string,
  deviceId: number | undefined,
  tile: DeviceTile | null,
  subject: StyleSubject | null,
): boolean {
  const asked = deviceId !== undefined && subject !== null && chartsHistory(subject)
  const { allowed, kept } = useHistoryOffer(
    callerId,
    asked ? (tile ? drawnDevice(tile, deviceId) : deviceId) : undefined,
  )
  // Only a device that answered with nothing has no chart: one nobody could ask may have one.
  return allowed && (kept !== false || subject === null || !mayKeepHistory(subject))
}
