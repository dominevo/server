/** What the "Turn off" row of a "Turn on" action knows without drawing (D1315). */
import {
  allTwoStateSources,
  type OnForSpec,
  onForActionOf,
  onForCeilingSeconds,
  type SourceCandidate,
  twoStateSourceOf,
} from '@dominevo/types'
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

/** How "the source ends" is said: by what the source is. `other` fits every two-state reading. */
export type SourceEndWords = 'motion' | 'closes' | 'other'

const MOTION_CAP = 'motion'
const CONTACT_CAP = 'contact'

/**
 * The words for the end of what starts a "Turn on", or null when it has no end: a trigger that
 * is not a value becoming true or false. Motion that is detected ends; a contact that opens
 * closes again; any other reading, or a mix of them, goes back to how it was.
 */
export function sourceEndWordsOf(sources: readonly SourceCandidate[]): SourceEndWords | null {
  if (!allTwoStateSources(sources)) return null
  const readings = sources.flatMap((candidate) => {
    const source = twoStateSourceOf(candidate)
    return source === null ? [] : [source]
  })
  if (readings.every(({ cap, active }) => cap === MOTION_CAP && active)) return 'motion'
  return readings.every(({ cap, active }) => cap === CONTACT_CAP && active) ? 'closes' : 'other'
}

/**
 * What a row says after "Turn on ...": when it goes off again; null when it does not. `source`
 * words the end of what started it; a row that does not know says it the plain way.
 */
export function turnOffWords(
  t: TFunction,
  value: OnForSpec | undefined,
  source: SourceEndWords | null = null,
): string | null {
  if (value === undefined) return null
  const variable = turnOffVariable(value)
  const time = variable === null ? formatSeconds(onForCeilingSeconds(value)) : `{${variable}}`
  if (value.whenSourceEnds === true) return t(`turnOff.afterSource.${source ?? 'other'}`, { time })
  return t(value.whenAreaEmpty === true ? 'turnOff.afterArea' : 'turnOff.after', { time })
}
