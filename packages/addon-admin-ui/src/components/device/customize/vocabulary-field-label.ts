/**
 * The operator-facing name of a capability and of a source field (D920).
 * A path with no vocabulary row and no clock phrase keeps the path, so an
 * unnamed leaf is still identifiable.
 */
import {
  CAP_VOCABULARY_BY_NAME,
  vocabTextFor,
  type Phrase,
  type VocabEntryText,
} from '@dominevo/types'

/** The clock fields every source carries, as `vocab:clockField.<field>` phrases. */
export const CLOCK_FIELD_LABELS: Readonly<Record<string, Phrase>> = {
  lastChangedAt: { key: 'vocab:clockField.lastChangedAt', en: 'Last change' },
  lastFetchedAt: { key: 'vocab:clockField.lastFetchedAt', en: 'Last update' },
  lastDetectedAt: { key: 'vocab:clockField.lastDetectedAt', en: 'Last detection' },
  lastPressedAt: { key: 'vocab:clockField.lastPressedAt', en: 'Last press' },
  pressCountSinceStart: { key: 'vocab:clockField.pressCountSinceStart', en: 'Press count' },
  since: { key: 'vocab:clockField.since', en: 'Since' },
}

function pick(pair: VocabEntryText, language: string): string {
  return vocabTextFor(language.startsWith('it') ? 'it' : 'en').text(pair)
}

function displayUnit(row: object): string | undefined {
  if (!('unit' in row)) return undefined
  const unit: unknown = row.unit
  return typeof unit === 'string' && unit.length > 0 ? unit : undefined
}

export function vocabularyCapTitle(cap: string, language: string): string {
  const noun = CAP_VOCABULARY_BY_NAME[cap]?.noun
  if (noun === undefined) {
    return cap
      .split('-')
      .filter((part) => part.length > 0)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ')
  }
  return pick(noun, language)
}

/** The name of one declared value of a state field; a value nothing names stays as it is. */
export function vocabularyValueLabel(
  cap: string,
  fieldPath: string,
  value: string,
  language: string,
): string {
  const row = CAP_VOCABULARY_BY_NAME[cap]?.state?.find((state) => state.field === fieldPath)
  if (row?.kind !== 'enum') return value
  const named = row.values.find((entry) => entry.value === value)
  return named === undefined ? value : pick(named.label, language)
}

export function vocabularyFieldLabel(cap: string, fieldPath: string, language: string): string {
  const entry = CAP_VOCABULARY_BY_NAME[cap]
  const row = entry?.state?.find((state) => state.field === fieldPath)
  if (row !== undefined) {
    const label = pick(row.label, language)
    const unit = displayUnit(row)
    return unit === undefined ? label : `${label} (${unit})`
  }
  const clock = CLOCK_FIELD_LABELS[fieldPath]
  if (clock !== undefined) return pick(clock, language)
  return fieldPath
}
