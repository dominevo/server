/**
 * What the alarm's sensor table knows about a LOCK, and what its interval
 * control writes (D1296), with no UI in it. Beside `alarm-sensor-table-model.ts`
 * and not in it: that file is one of two copies held equal with the app.
 *
 *  - `relockEvery` absent from the settings = a hub that does not keep locks
 *    locked: no control, and no line that says it does.
 *  - `lastFailure`: a failure, `null` (none) and `undefined` (not known) stay
 *    three answers (D315).
 *  - The interval applies only to a lock the mode locks on arm, so it is offered
 *    only there.
 */
import { alarmPatchLanded, alarmRelockMinutes } from '@dominevo/types/client'
import type {
  AlarmArmMode,
  NcAlarmLockView,
  NcAlarmSettings,
  NcAlarmSettingsPatch,
} from '@dominevo/types'
import {
  type AlarmSensorRow,
  type AlarmSwitchOutcome,
  type AlarmSwitchWrite,
  alarmSwitchPatch,
} from './alarm-sensor-table-model'
import type { NcAlarmLiveView } from './notification-alarm.helpers'

export type AlarmLockFailure = NonNullable<NcAlarmLockView['lastFailure']>

export interface AlarmRelockSetting {
  /** null = never on its own; the lock is still locked again after every opening. */
  readonly minutes: number | null
}

export interface AlarmLockFacts {
  /** This hub locks again after every opening while armed. */
  readonly kept: boolean
  /** The interval control; null = not offered for this row. */
  readonly relock: AlarmRelockSetting | null
  /** The last time it did not lock; null = none; undefined = not known. */
  readonly failure: AlarmLockFailure | null | undefined
}

export function alarmLockFacts(
  rows: readonly AlarmSensorRow[],
  mode: AlarmArmMode,
  settings: Pick<NcAlarmSettings, 'relockEvery'>,
  locks: NcAlarmLiveView['locks'],
): ReadonlyMap<number, AlarmLockFacts> {
  const kept = settings.relockEvery !== undefined
  return new Map(
    rows
      .filter((row) => !row.removed && row.device.type?.toLowerCase() === 'lock')
      .map((row) => {
        const id = row.device.id
        const offered = kept && row.controllable && row.secureOnArm && !row.listedUncovered
        return [
          id,
          {
            kept,
            relock: offered
              ? { minutes: alarmRelockMinutes(settings.relockEvery, mode, id) }
              : null,
            failure: locks?.find((l) => l.deviceId === id)?.lastFailure,
          },
        ]
      }),
  )
}

const RELOCK_MINUTES: readonly number[] = [15, 30, 60, 120, 240]

/** Never, the five intervals, and the stored one when it is another value. */
export function relockChoices(stored: number | null): readonly (number | null)[] {
  const minutes =
    stored === null || RELOCK_MINUTES.includes(stored)
      ? RELOCK_MINUTES
      : [...RELOCK_MINUTES, stored].sort((a, b) => a - b)
  return [null, ...minutes]
}

export interface AlarmRelockWrite {
  readonly kind: 'relock'
  readonly mode: AlarmArmMode
  readonly deviceId: number
  readonly name: string
  readonly minutes: number | null
}

/** Every write the table makes: a switch, or a lock's interval. One at a time. */
export type AlarmTableWrite = AlarmSwitchWrite | AlarmRelockWrite

export type AlarmRelockBegin =
  | { readonly kind: 'start'; readonly write: AlarmRelockWrite }
  | { readonly kind: 'refused'; readonly inFlight: AlarmTableWrite }

export function beginAlarmRelock(
  inFlight: AlarmTableWrite | null,
  mode: AlarmArmMode,
  row: AlarmSensorRow,
  minutes: number | null,
): AlarmRelockBegin {
  if (inFlight !== null) return { kind: 'refused', inFlight }
  return {
    kind: 'start',
    write: { kind: 'relock', mode, deviceId: row.device.id, name: row.device.name, minutes },
  }
}

export function alarmTablePatch(write: AlarmTableWrite): NcAlarmSettingsPatch {
  if (write.kind !== 'relock') return alarmSwitchPatch(write)
  return {
    relockEveryEdit: { mode: write.mode, deviceId: write.deviceId, minutes: write.minutes },
  }
}

export function alarmTableOutcome(
  write: AlarmTableWrite,
  returned: NcAlarmSettings,
): AlarmSwitchOutcome {
  return alarmPatchLanded(alarmTablePatch(write), returned)
    ? { kind: 'landed' }
    : { kind: 'not-landed' }
}

/** What one lock's interval control shows about the write in flight anywhere on the page. */
export type AlarmControlWrite = 'idle' | 'busy' | 'waiting'

export function relockControlWrite(
  inFlight: AlarmTableWrite | null,
  mode: AlarmArmMode,
  deviceId: number,
): AlarmControlWrite {
  if (inFlight === null) return 'idle'
  const own = inFlight.kind === 'relock' && inFlight.mode === mode && inFlight.deviceId === deviceId
  return own ? 'busy' : 'waiting'
}
