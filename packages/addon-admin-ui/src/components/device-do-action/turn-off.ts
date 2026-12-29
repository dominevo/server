/** What the "Turn off" row of a "Turn on" action knows without drawing (D1315). */
import { type OnForSpec, onForActionOf, onForCeilingSeconds } from '@dominevo/types'
import type { TFunction } from 'i18next'
import { formatSeconds } from '../../pages/system/notification-digest.helpers'

/** The time a device is left on for until the operator says another. */
export const DEFAULT_ON_FOR_SECONDS = 300

/** Only what a "Turn on" turned on can be turned off again. */
export function canTurnOff(actionId: string): boolean {
  return onForActionOf(actionId) !== null
}

/** The variable that holds the time, when the time is not a fixed one. */
export function turnOffVariable(value: OnForSpec | undefined): string | null {
  return typeof value?.seconds === 'object' ? value.seconds.$var : null
}

/** What a row says after "Turn on ...": when it goes off again; null when it does not. */
export function turnOffWords(t: TFunction, value: OnForSpec | undefined): string | null {
  if (value === undefined) return null
  const variable = turnOffVariable(value)
  const time = variable === null ? formatSeconds(onForCeilingSeconds(value)) : `{${variable}}`
  return t(value.whenAreaEmpty === true ? 'turnOff.afterArea' : 'turnOff.after', { time })
}
