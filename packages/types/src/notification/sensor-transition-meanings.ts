/**
 * WHAT "STARTS" AND "FINISHES" MEAN PER SENSOR KIND — the sentence behind the
 * generic "Notify when" choices (D640). The choice itself stays generic
 * (`raised` | `cleared`); a rule editor and the viewer read this table to say
 * what each edge is for the kinds the rule watches.
 *
 * Held to {@link NC_SENSOR_TRANSITION_KINDS} by the spec: a kind that gains a
 * raise without a phrase here fails the build. Pure, RN-safe.
 */

import type { VocabLocale } from '../device/cap-vocabulary/types.js'
import type { Phrase } from '../i18n/phrase.js'
import { NC_SENSOR_TRANSITION_KINDS } from './sensor-raised.js'

/** One edge: its catalog key (`vocab:sensorTransition.<kind>.<edge>`) and its English (D1112). */
export type NcSensorTransitionPhrase = Phrase

/** What the raise ("starts") and the clear ("finishes") mean for one kind. */
export interface NcSensorTransitionMeaning {
  readonly starts: NcSensorTransitionPhrase
  readonly finishes: NcSensorTransitionPhrase
}

/** Locales a {@link NcSensorTransitionPhrase} carries. */
export type NcSensorTransitionLocale = VocabLocale

export const NC_SENSOR_TRANSITION_MEANINGS: Readonly<Record<string, NcSensorTransitionMeaning>> =
  Object.freeze({
    contact: {
      starts: { key: 'vocab:sensorTransition.contact.starts', en: 'opened' },
      finishes: { key: 'vocab:sensorTransition.contact.finishes', en: 'closed' },
    },
    'motion-sensor': {
      starts: { key: 'vocab:sensorTransition.motion-sensor.starts', en: 'motion detected' },
      finishes: { key: 'vocab:sensorTransition.motion-sensor.finishes', en: 'motion stopped' },
    },
    smoke: {
      starts: { key: 'vocab:sensorTransition.smoke.starts', en: 'smoke detected' },
      finishes: { key: 'vocab:sensorTransition.smoke.finishes', en: 'smoke gone' },
    },
    flood: {
      starts: { key: 'vocab:sensorTransition.flood.starts', en: 'water detected' },
      finishes: { key: 'vocab:sensorTransition.flood.finishes', en: 'dry again' },
    },
    gas: {
      starts: { key: 'vocab:sensorTransition.gas.starts', en: 'gas detected' },
      finishes: { key: 'vocab:sensorTransition.gas.finishes', en: 'gas gone' },
    },
    'carbon-monoxide': {
      starts: {
        key: 'vocab:sensorTransition.carbon-monoxide.starts',
        en: 'carbon monoxide detected',
      },
      finishes: {
        key: 'vocab:sensorTransition.carbon-monoxide.finishes',
        en: 'carbon monoxide gone',
      },
    },
    vibration: {
      starts: { key: 'vocab:sensorTransition.vibration.starts', en: 'vibration detected' },
      finishes: { key: 'vocab:sensorTransition.vibration.finishes', en: 'vibration stopped' },
    },
    tamper: {
      starts: { key: 'vocab:sensorTransition.tamper.starts', en: 'tampered with' },
      finishes: { key: 'vocab:sensorTransition.tamper.finishes', en: 'tamper cleared' },
    },
    'appliance-cycle': {
      starts: { key: 'vocab:sensorTransition.appliance-cycle.starts', en: 'the cycle started' },
      finishes: {
        key: 'vocab:sensorTransition.appliance-cycle.finishes',
        en: 'the cycle finished',
      },
    },
  } satisfies Record<string, NcSensorTransitionMeaning>)

/** The meaning of one kind; `undefined` for a kind with no raise. */
export function sensorTransitionMeaning(kind: string): NcSensorTransitionMeaning | undefined {
  const key = kind.trim().toLowerCase()
  return NC_SENSOR_TRANSITION_KINDS.includes(key) ? NC_SENSOR_TRANSITION_MEANINGS[key] : undefined
}
