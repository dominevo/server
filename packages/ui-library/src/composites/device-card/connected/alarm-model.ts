import {
  type AlarmArmMode,
  AlarmArmModeSchema,
  type AlarmPanelStatus,
  type AlarmState,
} from '@dominevo/types'
import type { AlarmActivity } from '../scenes/alarm/model'

export interface AlarmReading {
  readonly activity: AlarmActivity
  readonly mode: AlarmArmMode | null
}

/** A panel whose state is not known: nothing is armed or disarmed. */
export const UNKNOWN_ALARM: AlarmReading = { activity: 'unknown', mode: null }

/**
 * Without a slice the declared modes are unknown too: the three every panel
 * family has are offered (a wider row does not fit the card); the real list
 * replaces them with the first state.
 */
export const UNKNOWN_ARM_MODES: readonly AlarmArmMode[] = ['home', 'away', 'night']

const ARMED: Readonly<Partial<Record<AlarmState, AlarmArmMode>>> = {
  armed_home: 'home',
  armed_away: 'away',
  armed_night: 'night',
  armed_vacation: 'vacation',
  armed_custom_bypass: 'custom_bypass',
}

/** The card's activity and armed mode; arming shows the mode it is heading for. */
export function alarmReadingOf(
  status: Pick<AlarmPanelStatus, 'state' | 'targetMode'>,
): AlarmReading {
  const armedMode = ARMED[status.state]
  if (armedMode !== undefined) return { activity: 'armed', mode: armedMode }
  switch (status.state) {
    case 'disarmed':
      return { activity: 'disarmed', mode: null }
    case 'arming':
    case 'pending':
    case 'triggered':
      return { activity: status.state, mode: status.targetMode ?? null }
    default:
      return { activity: 'disarming', mode: null }
  }
}
