/**
 * alarm-wire — the app's mirror of the Notification Center's ALARM bridge
 * actions (`nc.getAlarmStatus`, `nc.armAlarm`, `nc.armAlarmAnyway`,
 * `nc.disarmAlarm`, `nc.getAlarmConfig`, `nc.setAlarmConfig`,
 * `nc.getAlarmSensors` on
 * `pipeline-analytics`), D630.
 *
 * Authority: `addon-post-analysis/src/notification-center/nc-actions.ts`
 * (`NcAlarmStatusSchema`) and `alarm/alarm-arm-guard.ts`
 * (`NcAlarmArmOutcomeSchema`). The outcome lives in the ADDON, not in
 * `@dominevo/types`, because it is the response of the bridge — the cap
 * (`alarm-panel.arm`) answers `void` and can only THROW a refusal, which loses
 * the id Arm anyway must carry. So it is mirrored here, field for field.
 *
 * The app calls the same `nc.*` custom actions the viewer's screens do (`alarm-api.ts`). Trimmed to what the
 * app reads: the arm outcome, the live view, the status and the poll cadence; the viewer's panel lookup for
 * the device row is not needed here (the Alarm page is a panel's own page, admin only).
 *
 * The config and the patch ARE published (`@dominevo/types`), and are taken
 * from there rather than re-declared. The live sub-schema is not on the
 * barrel; it is derived from the config exactly as the server derives it.
 *
 * Every write and the status read are ADMIN-ONLY on the hub.
 */
import { z } from 'zod'
import {
  AlarmArmModeSchema,
  NcAlarmConfigSchema,
  NcAlarmSensorsSchema,
  NcAlarmSettingsPatchSchema,
} from '@dominevo/types/client'
import type {
  AlarmState,
  AlarmArmMode,
  NcAlarmConfig,
  NcAlarmSensors,
  NcAlarmSettingsPatch,
} from '@dominevo/types'

export { NcAlarmConfigSchema, NcAlarmSensorsSchema, NcAlarmSettingsPatchSchema, AlarmArmModeSchema }
export type { AlarmArmMode, NcAlarmConfig, NcAlarmSensors, NcAlarmSettingsPatch }

/** One covered device that reads open: its name and the word its cap reported. */
export const NcAlarmOpenDeviceSchema = z
  .object({ deviceId: z.number().int(), name: z.string(), state: z.string() })
  .readonly()
export type NcAlarmOpenDevice = z.infer<typeof NcAlarmOpenDeviceSchema>

/**
 * Why an Arm anyway was not honoured; `stale` answers a plain arm too, overtaken by somebody else's. A refusal id is held in the hub's RAM
 * only, one at a time, for `ARM_ANYWAY_TTL_MS`: a second press is `used`, a
 * panel that moved since is `stale`, an old one `expired`, and a restarted hub
 * no longer knows it (`unknown-refusal`).
 */
export const NcAlarmArmAnywayRejectionSchema = z.enum(['unknown-refusal', 'stale', 'expired', 'used'])
export type NcAlarmArmAnywayRejection = z.infer<typeof NcAlarmArmAnywayRejectionSchema>

/** What one arm attempt — plain or Arm anyway — came to. */
export const NcAlarmArmOutcomeSchema = z.discriminatedUnion('outcome', [
  z
    .object({
      outcome: z.enum(['armed', 'arming']),
      excluded: z.array(NcAlarmOpenDeviceSchema).readonly(),
    })
    .readonly(),
  z
    .object({
      outcome: z.literal('refused'),
      refusalId: z.string(),
      blocking: z.array(NcAlarmOpenDeviceSchema).readonly(),
    })
    .readonly(),
  z.object({ outcome: z.literal('rejected'), reason: NcAlarmArmAnywayRejectionSchema }).readonly(),
  /** The mode has an activation schedule and now is outside it: nothing was armed. */
  z.object({ outcome: z.literal('outside-schedule') }).readonly(),
])
export type NcAlarmArmOutcome = z.infer<typeof NcAlarmArmOutcomeSchema>

/** The panel as it is NOW — `NcAlarmConfig.live`, derived, never re-declared. */
export const NcAlarmLiveSchema = NcAlarmConfigSchema.shape.live.unwrap()
export type NcAlarmLive = z.infer<typeof NcAlarmLiveSchema>

/**
 * `nc.getAlarmStatus`. `deviceId: null` with `live: null` is a node with no
 * panel, which a client must not read as "disarmed, nothing open".
 */
export const NcAlarmStatusSchema = z.object({
  deviceId: z.number().int().nullable(),
  live: NcAlarmLiveSchema.nullable(),
})
export type NcAlarmStatus = z.infer<typeof NcAlarmStatusSchema>

/** While a delay runs, the state moves on its own — ask often. */
export const NC_ALARM_FAST_POLL_MS = 2_000
/** At rest the device-state events carry changes; this is only the backstop. */
export const NC_ALARM_SLOW_POLL_MS = 15_000

const FAST_POLL_STATES: ReadonlySet<AlarmState> = new Set<AlarmState>(['arming', 'pending', 'triggered'])

/** The poll cadence for a panel in `state` (unanswered = at rest). */
export function ncAlarmPollMs(state: AlarmState | undefined): number {
  return state !== undefined && FAST_POLL_STATES.has(state) ? NC_ALARM_FAST_POLL_MS : NC_ALARM_SLOW_POLL_MS
}
