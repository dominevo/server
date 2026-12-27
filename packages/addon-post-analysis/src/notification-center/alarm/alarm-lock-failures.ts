/**
 * The last time each lock did not lock (D1296), persisted in the panel's config for the screens.
 * Pure. A failure stands until the lock is seen locked again, by a command of the alarm or not.
 */
import { NcAlarmLockFailReasonSchema, type NcAlarmLockView } from '@dominevo/types'
import { z } from 'zod'
import type { NcAlarmLockVerdict } from './alarm-lock-words.js'

const NcAlarmLockLastFailureSchema = z.object({
  deviceId: z.number().int(),
  reason: NcAlarmLockFailReasonSchema,
  at: z.number(),
})
export type NcAlarmLockLastFailure = z.infer<typeof NcAlarmLockLastFailureSchema>

/** Entries this release cannot read are dropped. */
export function lockFailuresFromPersisted(
  raw: readonly unknown[],
): readonly NcAlarmLockLastFailure[] {
  return raw.flatMap((entry) => {
    const parsed = NcAlarmLockLastFailureSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}

export function lockFailuresWithout(
  list: readonly NcAlarmLockLastFailure[],
  deviceId: number,
): readonly NcAlarmLockLastFailure[] {
  return list.filter((f) => f.deviceId !== deviceId)
}

/** The list after one command was judged. An outcome nobody knows changes nothing. */
export function lockFailuresAfter(
  list: readonly NcAlarmLockLastFailure[],
  deviceId: number,
  verdict: NcAlarmLockVerdict,
  at: number,
): readonly NcAlarmLockLastFailure[] {
  if (verdict === 'not-known') return list
  const others = lockFailuresWithout(list, deviceId)
  return verdict === 'locked' ? others : [...others, { deviceId, reason: verdict, at }]
}

/** The covered locks, each with its last failure. */
export function alarmLockViews(
  lockIds: readonly number[],
  failures: readonly NcAlarmLockLastFailure[],
): NcAlarmLockView[] {
  return lockIds.map((deviceId) => {
    const found = failures.find((f) => f.deviceId === deviceId)
    return {
      deviceId,
      lastFailure: found === undefined ? null : { reason: found.reason, at: found.at },
    }
  })
}
