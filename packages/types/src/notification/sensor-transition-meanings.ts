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
import { NC_SENSOR_LEVEL_KINDS } from './sensor-level.js'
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
    lock: {
      starts: { key: 'vocab:sensorTransition.lock.starts', en: 'opened' },
      finishes: { key: 'vocab:sensorTransition.lock.finishes', en: 'locked' },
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

/**
 * WHAT "STAYS" MEANS PER SENSOR KIND — the default wording of a dwell
 * (planning#1145): the sentence behind `{{sensorState}}` on a rule that fires
 * when a sensor has STAYED raised or STAYED cleared. One phrase per level-bearing
 * kind ({@link NC_SENSOR_LEVEL_KINDS}) and per held level, held to that list by
 * the spec.
 */
export interface NcSensorDwellMeaning {
  /** The sensor stays raised: "still open", "still wet". */
  readonly raised: NcSensorTransitionPhrase
  /** The sensor stays at rest: "still closed", "still dry". */
  readonly cleared: NcSensorTransitionPhrase
}

export const NC_SENSOR_DWELL_MEANINGS: Readonly<Record<string, NcSensorDwellMeaning>> =
  Object.freeze({
    contact: {
      raised: { key: 'vocab:sensorDwell.contact.raised', en: 'still open' },
      cleared: { key: 'vocab:sensorDwell.contact.cleared', en: 'still closed' },
    },
    cover: {
      raised: { key: 'vocab:sensorDwell.cover.raised', en: 'still open' },
      cleared: { key: 'vocab:sensorDwell.cover.cleared', en: 'still closed' },
    },
    lock: {
      raised: { key: 'vocab:sensorDwell.lock.raised', en: 'still unlocked' },
      cleared: { key: 'vocab:sensorDwell.lock.cleared', en: 'still locked' },
    },
    'motion-sensor': {
      raised: { key: 'vocab:sensorDwell.motion-sensor.raised', en: 'motion still detected' },
      cleared: { key: 'vocab:sensorDwell.motion-sensor.cleared', en: 'no motion' },
    },
    smoke: {
      raised: { key: 'vocab:sensorDwell.smoke.raised', en: 'smoke still detected' },
      cleared: { key: 'vocab:sensorDwell.smoke.cleared', en: 'no smoke' },
    },
    flood: {
      raised: { key: 'vocab:sensorDwell.flood.raised', en: 'still wet' },
      cleared: { key: 'vocab:sensorDwell.flood.cleared', en: 'still dry' },
    },
    gas: {
      raised: { key: 'vocab:sensorDwell.gas.raised', en: 'gas still detected' },
      cleared: { key: 'vocab:sensorDwell.gas.cleared', en: 'no gas' },
    },
    'carbon-monoxide': {
      raised: {
        key: 'vocab:sensorDwell.carbon-monoxide.raised',
        en: 'carbon monoxide still detected',
      },
      cleared: { key: 'vocab:sensorDwell.carbon-monoxide.cleared', en: 'no carbon monoxide' },
    },
    vibration: {
      raised: { key: 'vocab:sensorDwell.vibration.raised', en: 'still vibrating' },
      cleared: { key: 'vocab:sensorDwell.vibration.cleared', en: 'no vibration' },
    },
    tamper: {
      raised: { key: 'vocab:sensorDwell.tamper.raised', en: 'still tampered with' },
      cleared: { key: 'vocab:sensorDwell.tamper.cleared', en: 'no tampering' },
    },
    'appliance-cycle': {
      raised: { key: 'vocab:sensorDwell.appliance-cycle.raised', en: 'still running' },
      cleared: { key: 'vocab:sensorDwell.appliance-cycle.cleared', en: 'not running' },
    },
  } satisfies Record<string, NcSensorDwellMeaning>)

/** The dwell wording of one kind; `undefined` for a kind with no level. */
export function sensorDwellMeaning(kind: string): NcSensorDwellMeaning | undefined {
  const key = kind.trim().toLowerCase()
  return NC_SENSOR_LEVEL_KINDS.includes(key) ? NC_SENSOR_DWELL_MEANINGS[key] : undefined
}
