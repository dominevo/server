/**
 * The words of a recorded field that no rule can start from, so that the vocabulary of its
 * capability does not name it: an entry in `vocabulary.state` is also a "When..." trigger.
 * The English is the field's `history.fields.<field>.displayName`, held equal by the spec.
 */
import type { Phrase } from './phrase.js'

export const HISTORY_FIELD_LABELS: Readonly<Record<string, Phrase>> = {
  'pet-feeder.foodLevel': { key: 'vocab:history.petFeeder.foodLevel', en: 'Food level' },
  'pet-feeder.bowlFood': { key: 'vocab:history.petFeeder.bowlFood', en: 'Food in the bowl' },
  'pet-feeder.food1': { key: 'vocab:history.petFeeder.food1', en: 'Hopper 1' },
  'pet-feeder.food2': { key: 'vocab:history.petFeeder.food2', en: 'Hopper 2' },
}

/** The label of a recorded field, or null when the table does not name it. */
export function historyFieldLabel(cap: string, field: string): Phrase | null {
  const id = `${cap}.${field}`
  return Object.hasOwn(HISTORY_FIELD_LABELS, id) ? (HISTORY_FIELD_LABELS[id] ?? null) : null
}
