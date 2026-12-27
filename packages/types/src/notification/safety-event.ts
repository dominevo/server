/**
 * Which events tell of a danger (planning#1636): the kinds the event taxonomy declares so
 * (`EventTaxonomyEntry.danger`). A notification about one is never made quiet for the sake of
 * another, whatever priority its rule has.
 */
import { getTaxonomyEntry } from '../catalogs/event-taxonomy.js'
import { audioKindId } from './audio-condition.js'

/** `kind`: the kind of a sensor, or the label of a sound in either spelling (`audio-fire`, `fire`). */
export function isSafetyEventKind(kind: string): boolean {
  const id = kind.trim().toLowerCase()
  return [id, audioKindId(id)].some((known) => getTaxonomyEntry(known)?.danger === true)
}
