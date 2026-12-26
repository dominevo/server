import type { CameraStatus, CameraSwitchId } from '@dominevo/types'

/** With any of these off nothing is looked at, or nothing seen is kept: no detection means nothing. */
const COUNTS_NEED: ReadonlySet<CameraSwitchId> = new Set([
  'stream-broker',
  'object-detection',
  'event-saving',
])

/** Whether a person switched off what a timelapse counts. `null` = the switches were not read whole. */
export function detectionOff({
  switchedOff,
  degraded,
}: Pick<CameraStatus, 'switchedOff' | 'degraded'>): boolean | null {
  if (switchedOff.some((id) => COUNTS_NEED.has(id))) return true
  return degraded.some(({ stage }) => stage === 'switches') ? null : false
}
