/**
 * Which events tell of a danger (planning#1636). A notification about one is never made quiet for
 * the sake of another, whatever priority its rule has. In doubt a kind belongs here: a sound too
 * many costs little.
 */
import { normalizeAudioLabel } from './audio-condition.js'

const SAFETY_SENSOR_KINDS: ReadonlySet<string> = new Set([
  'smoke',
  'flood',
  'gas',
  'carbon-monoxide',
  'tamper',
])

const SAFETY_SOUNDS: ReadonlySet<string> = new Set([
  'alarm',
  'siren',
  'fire',
  'glass_breaking',
  'gunshot',
  'scream',
])

/** `kind`: the kind of a sensor, or the label of a sound in either spelling (`audio-fire`, `fire`). */
export function isSafetyEventKind(kind: string): boolean {
  const id = kind.trim().toLowerCase()
  return SAFETY_SENSOR_KINDS.has(id) || SAFETY_SOUNDS.has(normalizeAudioLabel(id))
}
