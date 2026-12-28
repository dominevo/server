/**
 * A covered device that does not answer (D1311): its state here is only the last one it told.
 *
 * It is known offline, or was not heard since this process started. Read from the `device-status`
 * slice through `deviceLivenessVerdict`, the reading every other surface uses, with three things
 * of its own:
 *
 *  - no hold-off. That one keeps a restart from being announced as an outage; here the question is
 *    whether the state can be believed now, and whether a command would arrive.
 *  - `presumed` does NOT answer: its last confirmed reading is offline, and since the restart only
 *    its integration spoke. The hub removes the mark on the device's own word: its driver says
 *    online, or a `lastSeenAt` newer than the presumption. No other proof is looked for: the change
 *    time of a state may be the provider reading its own copy again, or the echo of a command.
 *  - "never says" ANSWERS: no slice, or one nobody can read. A provider with nothing to say about
 *    its devices must not produce a warning at every arming.
 *
 * A battery sensor that sleeps is not offline: its provider keeps it online, and how long ago it
 * was heard is not looked at here.
 */
import { DeviceStatusSchema, deviceLivenessVerdict, isKnownChangeTime } from '@dominevo/types'
import { z } from 'zod'

type NcRuntimeSlices = Readonly<Record<string, unknown>>

const LivenessSchema = DeviceStatusSchema.pick({
  online: true,
  lastChangedAt: true,
  unknown: true,
  presumed: true,
})

const ChangedAtSchema = z.object({ lastChangedAt: z.number() })
const HeardAtSchema = z.object({ lastSeenAt: z.number() })

/** One covered device that does not answer, with what it last told. */
export const NcAlarmSilentDeviceSchema = z
  .object({
    deviceId: z.number().int(),
    name: z.string(),
    /** The last state word it told, or `null` when none is known. */
    state: z.string().nullable(),
    /** The last instant it is known to have said so, or `null` when nobody knows. */
    lastSeenAt: z.number().nullable(),
    /** The opening cap the state is of. */
    cap: z.enum(['contact', 'cover', 'lock-control', 'switch']),
  })
  .readonly()
export type NcAlarmSilentDevice = z.infer<typeof NcAlarmSilentDeviceSchema>

/** Does the device behind these slices not answer? */
export function isNotAnswering(runtime: NcRuntimeSlices): boolean {
  const status = LivenessSchema.safeParse(runtime['device-status'])
  if (!status.success) return false
  if (status.data.unknown === true || status.data.presumed === true) return true
  // At the end of time every hold-off is over.
  return deviceLivenessVerdict(status.data, Number.POSITIVE_INFINITY) === 'offline'
}

/**
 * When a silent device was last known to be in the state of `cap`: when it was last heard, or else
 * when the state changed. Never the time it went offline: that is when it stopped saying anything.
 */
export function lastHeardAt(runtime: NcRuntimeSlices, cap: string): number | null {
  const heard = HeardAtSchema.safeParse(runtime['device-status'])
  const changed = ChangedAtSchema.safeParse(runtime[cap])
  const known = [
    ...(heard.success ? [heard.data.lastSeenAt] : []),
    ...(changed.success ? [changed.data.lastChangedAt] : []),
  ].filter((at) => isKnownChangeTime(at))
  return known.length === 0 ? null : Math.max(...known)
}

/** Without the devices the same message already names as open or left out: each is told once. */
export function silentApartFrom(
  silent: readonly NcAlarmSilentDevice[],
  told: readonly { readonly deviceId: number }[],
): readonly NcAlarmSilentDevice[] {
  const named = new Set(told.map((device) => device.deviceId))
  return silent.filter((device) => !named.has(device.deviceId))
}

/** The persisted list; entries this release cannot read are dropped. */
export function silentDevicesFromPersisted(
  raw: readonly unknown[],
): readonly NcAlarmSilentDevice[] {
  return raw.flatMap((entry) => {
    const parsed = NcAlarmSilentDeviceSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}
