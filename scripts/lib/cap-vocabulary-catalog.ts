/**
 * Turns the English a capability declares into catalog references (D1112):
 * every text leaf becomes `{ key: 'caps:<path>', en }`, and the English of all of
 * them is the `caps` catalog's `en.json`. Pure — the generator and its spec
 * share it.
 */
import { DECLARED_TEXT, mapVocabLeaves } from '../i18n/lib/cap-vocab-keys.ts'

export interface PhrasedVocabularyEntry {
  readonly cap: string
  readonly order: number | null
  /** The entry with every text as a `{ key, en }` phrase. */
  readonly entry: unknown
}

export interface PhrasedVocabulary {
  readonly entries: readonly PhrasedVocabularyEntry[]
  /** `caps/en.json`: key (without the namespace) to English. */
  readonly english: Readonly<Record<string, string>>
}

export function phraseVocabulary(projected: readonly PhrasedVocabularyEntry[]): PhrasedVocabulary {
  const english: Record<string, string> = {}
  const entries = projected.map(({ cap, order, entry }): PhrasedVocabularyEntry => {
    const phrased = mapVocabLeaves(cap, entry, DECLARED_TEXT, (key, leaf) => {
      if (typeof leaf !== 'string') return leaf
      english[key] = leaf
      return { key: `caps:${key}`, en: leaf }
    })
    return { cap, order, entry: phrased }
  })
  return { entries, english }
}
