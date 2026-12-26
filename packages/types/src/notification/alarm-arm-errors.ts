/**
 * An `alarm-panel.arm` that armed NOTHING (planning#1622). The cap answers `void`, so the only way it
 * can say so is to throw, and the code is what a caller reads: the class does not survive a process hop,
 * `i18nCode` does. An arm refused for open devices has only its code here: its message names the devices,
 * the clients read that sentence, and so no catalogue may translate it.
 */

import type { AlarmArmMode } from '../capabilities/alarm-panel.cap.js'
import { type DominevoError, readErrorI18n, userError } from '../i18n/dominevo-error.js'

/** The mode has an activation schedule and now is outside it. */
export const ALARM_OUTSIDE_SCHEDULE_CODE = 'alarm.outside-schedule'
/** Somebody armed or disarmed while this arm was reading the openings: theirs stands. */
export const ALARM_CHANGED_MEANWHILE_CODE = 'alarm.changed-meanwhile'
/** A device the alarm watches is open. Carried by the post-analysis refusal error; it has no catalogue text. */
export const ALARM_OPEN_DEVICES_CODE = 'alarm.open-devices'

export function alarmOutsideScheduleError(mode: AlarmArmMode): DominevoError {
  return userError(
    ALARM_OUTSIDE_SCHEDULE_CODE,
    { mode },
    'Nothing was armed: this mode is outside its schedule.',
  )
}

export function alarmChangedMeanwhileError(mode: AlarmArmMode): DominevoError {
  return userError(
    ALARM_CHANGED_MEANWHILE_CODE,
    { mode },
    'Nothing was armed: the alarm changed in the meantime.',
  )
}

export function isAlarmOutsideScheduleError(err: unknown): boolean {
  return readErrorI18n(err)?.code === ALARM_OUTSIDE_SCHEDULE_CODE
}
