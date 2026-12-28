/**
 * The page part of an alarm panel (planning#1422): Disarmed and every mode it declares, the current one marked, and whether
 * it wants a code. The code itself is never here: the person types it and the app sends it with the command.
 */
import {
  type AlarmArmMode,
  type AlarmPanelStatus,
  AlarmPanelStatusSchema,
  type AlarmState,
} from '../../capabilities/alarm-panel.cap.js'
import { action } from './hero-contribution-kit.js'
import { type Draft, heroPhrase, type HeroPhrase } from './hero-draft.js'
import type { HeroPageInput } from './hero-page-parts.js'
import type { HeroPageAlarm, HeroPageParts } from './hero-page-schema.js'
import { isKnownChangeTime } from '../level-change-stamp.js'

const CAP = 'alarm-panel'

export type AlarmActivity = HeroPageAlarm['activity']

export interface AlarmReading {
  readonly activity: AlarmActivity
  readonly mode: AlarmArmMode | null
}

/** A panel whose state is not known: nothing is armed or disarmed. */
export const UNKNOWN_ALARM: AlarmReading = { activity: 'unknown', mode: null }

/** Without a reading the declared modes are unknown too: the three every panel family has are offered. */
export const UNKNOWN_ARM_MODES: readonly AlarmArmMode[] = ['home', 'away', 'night']

const ARMED: Readonly<Partial<Record<AlarmState, AlarmArmMode>>> = {
  armed_home: 'home',
  armed_away: 'away',
  armed_night: 'night',
  armed_vacation: 'vacation',
  armed_custom_bypass: 'custom_bypass',
}

/** What the panel does and the mode it is armed in; arming names the mode it is heading for. */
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

const MODE_LABEL: Readonly<Record<AlarmArmMode, HeroPhrase>> = {
  home: heroPhrase('page.alarm.home', 'Home'),
  away: heroPhrase('page.alarm.away', 'Away'),
  night: heroPhrase('page.alarm.night', 'Night'),
  vacation: heroPhrase('page.alarm.vacation', 'Vacation'),
  custom_bypass: heroPhrase('page.alarm.custom', 'Custom'),
}

export function alarmPart(input: HeroPageInput): Draft<HeroPageParts> {
  if (!input.caps.includes(CAP)) return {}
  const parsed = AlarmPanelStatusSchema.safeParse(input.slices[CAP])
  const status = parsed.success ? parsed.data : null
  const has = (method: string): boolean => input.implementedMethods?.[CAP]?.includes(method) ?? true
  const { activity, mode } = status === null ? UNKNOWN_ALARM : alarmReadingOf(status)
  const modes = status === null ? UNKNOWN_ARM_MODES : status.availableModes
  return {
    alarm: {
      activity,
      since:
        status !== null && isKnownChangeTime(status.lastChangedAt) ? status.lastChangedAt : null,
      // Not known is not "no": the panel is then asked for with a code, as on the web card.
      codeRequired: status?.codeRequired ?? null,
      modes: [
        ...(has('disarm')
          ? [
              {
                current: activity === 'disarmed',
                label: heroPhrase('page.alarm.disarmed', 'Disarmed'),
                action: action(
                  'alarm.disarm',
                  heroPhrase('access.alarmControls.disarm', 'Disarm'),
                  'shield-off',
                  CAP,
                  'disarm',
                  {},
                  'normal',
                  'press',
                ),
              },
            ]
          : []),
        ...(has('arm')
          ? modes.map((id) => ({
              current: activity !== 'disarmed' && mode === id,
              label: MODE_LABEL[id],
              action: action(
                `alarm.arm.${id}`,
                heroPhrase('page.alarm.arm', 'Arm: {mode}', { mode: MODE_LABEL[id] }),
                'shield-check',
                CAP,
                'arm',
                { mode: id },
              ),
            }))
          : []),
      ],
    },
  }
}
