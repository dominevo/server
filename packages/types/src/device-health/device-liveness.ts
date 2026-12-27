/**
 * When a device that is not reachable counts as OFFLINE for a surface that lists what is offline NOW.
 *
 * The device notification follows the events instead, with a ledger of its own (`event-intake.ts`,
 * `liveness-holdoff.ts` in post-analysis). What the two SHARE is the hold-off and
 * {@link isAccessoryParent}; that they skip the same slices is written in both, so a change of one
 * is a change of the other.
 *
 * - An `unknown` slice (D1099) is a placeholder and a `presumed` one (planning#1580) an assumption
 *   over a stored offline, not facts: neither online nor offline.
 * - An outage counts once it has held for {@link DEVICE_LIVENESS_HOLDOFF_MS}: a restart flips every
 *   device for some seconds.
 * - An ACCESSORY (a device that hangs off another one) is not an outage of its own.
 *
 * Pure. No clock, no I/O.
 */

/**
 * Ninety seconds (planning#714, D1100 supersedes the 15 s of 2026-11-24): the
 * D1099 gate holds a device `unknown` only on the restart paths wired into
 * it; agent-hosted runners, hub-main in-process addons and crash respawns
 * still flap a device offline then online (a gateway back after 15 s, sensors
 * and climates within seconds). This window is the catch-all. It stays under
 * the 120 s D1099 bound. A fixed constant, not an operator knob.
 */
export const DEVICE_LIVENESS_HOLDOFF_MS = 90_000

/** Does the device hang off another one? An absent parent field is NOT an accessory. */
export function isAccessoryParent(parentDeviceId: number | null | undefined): boolean {
  return typeof parentDeviceId === 'number'
}

/** The fields of `device-status` the verdict reads. */
export interface DeviceLivenessReading {
  readonly online: boolean
  readonly lastChangedAt: number
  readonly unknown?: boolean | undefined
  readonly presumed?: boolean | undefined
}

/** `null` = not known. An outage still inside the hold-off is `online`: nobody was told of it yet. */
export function deviceLivenessVerdict(
  reading: DeviceLivenessReading | null,
  nowMs: number,
): 'online' | 'offline' | null {
  if (reading === null || reading.unknown === true || reading.presumed === true) return null
  if (reading.online) return 'online'
  return nowMs - reading.lastChangedAt < DEVICE_LIVENESS_HOLDOFF_MS ? 'online' : 'offline'
}
