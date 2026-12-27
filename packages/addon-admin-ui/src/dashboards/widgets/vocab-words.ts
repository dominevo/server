/** The words the vocabulary of a capability has for a field of its state, and for a value of it. */
import { CAP_VOCABULARY_BY_NAME, historyFieldLabel, vocabTextFor } from '@dominevo/types'
import { heroLang } from '@dominevo/ui-library'

const stateOf = (cap: string, field: string) =>
  CAP_VOCABULARY_BY_NAME[cap]?.state?.find((one) => one.field === field)

/** "Humidity"; null for a field neither the vocabulary nor the history labels name. */
export function fieldWord(cap: string, field: string, language: string): string | null {
  const label = stateOf(cap, field)?.label ?? historyFieldLabel(cap, field)
  return label === null ? null : vocabTextFor(heroLang(language)).text(label)
}

/** "Charging from mains"; null for a value the vocabulary does not name. */
export function valueWord(
  cap: string,
  field: string,
  value: string,
  language: string,
): string | null {
  const state = stateOf(cap, field)
  const found = state?.kind === 'enum' ? state.values.find((one) => one.value === value) : undefined
  return found ? vocabTextFor(heroLang(language)).text(found.label) : null
}

/** The key of the icon the vocabulary gives a field. */
export const fieldIcon = (cap: string, field: string): string | undefined =>
  stateOf(cap, field)?.icon
