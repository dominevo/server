/**
 * The sentence frames the resolver fills from an entry: how a numeric field
 * rises above / falls below / changes by, how an enum or free value
 * "becomes", and the "for N minutes" hold. One frame per phrase, with its
 * translations in the `vocab` catalog, so the entries only name the quantity
 * ("the temperature") and the grammar stays here.
 */
import type { Phrase } from '../../i18n/phrase.js'

/** Placeholders: `{quantity}` (with its article), `{device}`, `{threshold}`, `{delta}`. */
export const NUMERIC_ABOVE: Phrase = {
  key: 'vocab:frame.numericAbove',
  en: 'When {quantity} of {device} rises above {threshold}',
}
export const NUMERIC_BELOW: Phrase = {
  key: 'vocab:frame.numericBelow',
  en: 'When {quantity} of {device} falls below {threshold}',
}
export const NUMERIC_CHANGES_BY: Phrase = {
  key: 'vocab:frame.numericChangesBy',
  en: 'When {quantity} of {device} changes by {delta}',
}

/** Placeholders: `{device}`, `{value}` (the value's label). */
export const BECOMES: Phrase = {
  key: 'vocab:frame.becomes',
  en: 'When {device} changes to {value}',
}

/** Placeholders: `{trigger}` (a whole trigger phrase), `{minutes}`. */
export const HELD_FOR: Phrase = {
  key: 'vocab:frame.heldFor',
  en: '{trigger} and stays that way for {minutes} minutes',
}

/** Every frame, for the catalog generator and the completeness test. */
export const VOCAB_TEMPLATES: Readonly<Record<string, Phrase>> = {
  NUMERIC_ABOVE,
  NUMERIC_BELOW,
  NUMERIC_CHANGES_BY,
  BECOMES,
  HELD_FOR,
}
