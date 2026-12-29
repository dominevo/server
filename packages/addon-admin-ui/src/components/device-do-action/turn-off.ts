/** What the "Turn off" row of a "Turn on" action knows without drawing (D1315). */
import { onForActionOf } from '@dominevo/types'

/** The time a device is left on for until the operator says another. */
export const DEFAULT_ON_FOR_SECONDS = 300

/** Only what a "Turn on" turned on can be turned off again. */
export function canTurnOff(actionId: string): boolean {
  return onForActionOf(actionId) !== null
}
