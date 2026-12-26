/**
 * What the notification centre's alarm zone gate (D1263) reads for one camera: the `alarm`
 * stage rules off the runtime-state mirror, and the zones the frame path already resolved.
 */
import type { Zone, ZoneRule } from '@dominevo/types'
import type { NcAlarmZoneState } from '../notification-center/alarm/alarm-zone-gate.js'

/** How long the boot replay waits for ALL the cameras' zones. Past it the alarm is not filtered. */
export const ALARM_ZONE_WARM_TIMEOUT_MS = 5_000

/**
 * `null` = not known, which never keeps the alarm from triggering. A slice written before the
 * stage existed carries no `alarm` key: that camera has no alarm rules.
 */
export function alarmZoneStateOf(
  slice: { readonly alarm?: readonly ZoneRule[] } | undefined,
  zones: readonly Zone[] | undefined,
): NcAlarmZoneState | null {
  if (slice === undefined) return null
  const rules = slice.alarm ?? []
  if (rules.length === 0) return { zones: [], rules: [] }
  return zones === undefined ? null : { zones, rules }
}

/**
 * Load every camera, all of them inside ONE `timeoutMs`. A camera that failed or did not answer
 * in time is named to `onFailed` and stays unknown; the others are not held back by it.
 */
export async function warmAllWithin(
  deviceIds: readonly number[],
  load: (deviceId: number) => Promise<unknown>,
  timeoutMs: number,
  onFailed: (deviceId: number, error: unknown) => void,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`timed out after ${String(timeoutMs)} ms`)),
      timeoutMs,
    )
  })
  await Promise.all(
    deviceIds.map(async (deviceId) => {
      try {
        await Promise.race([load(deviceId), timeout])
      } catch (error: unknown) {
        onFailed(deviceId, error)
      }
    }),
  )
  clearTimeout(timer)
}
