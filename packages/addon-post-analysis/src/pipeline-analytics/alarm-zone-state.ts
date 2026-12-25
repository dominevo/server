/**
 * What the notification centre's alarm zone gate (D1263) reads for one camera: the `alarm`
 * stage rules off the runtime-state mirror, and the zones the frame path already resolved.
 */
import type { Zone, ZoneRule } from '@dominevo/types'
import type { NcAlarmZoneState } from '../notification-center/alarm/alarm-zone-gate.js'

/** How long the boot replay waits for one camera's zones. Past it the alarm is not filtered. */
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

/** Await `load` for at most `timeoutMs`; a failure or a timeout only leaves the state unknown. */
export async function warmWithin(
  load: () => Promise<unknown>,
  timeoutMs: number,
  onFailed: (error: unknown) => void,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`timed out after ${String(timeoutMs)} ms`)),
      timeoutMs,
    )
  })
  try {
    await Promise.race([load(), timeout])
  } catch (error: unknown) {
    onFailed(error)
  } finally {
    clearTimeout(timer)
  }
}
