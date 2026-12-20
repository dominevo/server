/**
 * Build the localized label of every icon-catalog key (see `icon-label-data.ts`).
 * Pure: the generator calls it and the spec drives it, so a key without an
 * Italian word fails the generation instead of shipping an English fallback.
 */
import { EN_OVERRIDES, IT_OVERRIDES, IT_SAME_WORDS, IT_WORDS } from './icon-label-data.js'

export interface IconLabel {
  readonly en: string
  readonly it: string
}

const SAME: ReadonlySet<string> = new Set(IT_SAME_WORDS)

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function wordsOf(key: string): string[] {
  return key.split('-').filter((w) => w !== '')
}

/** The label of one key; `missing` collects the words that have no Italian name. */
export function labelOf(key: string, missing: Set<string>): IconLabel {
  const words = wordsOf(key)
  const en = EN_OVERRIDES[key] ?? capitalise(words.join(' '))
  const override = IT_OVERRIDES[key]
  if (override !== undefined) return { en, it: override }
  const it = words.map((w) => {
    const word = IT_WORDS[w]
    if (word !== undefined) return word
    if (SAME.has(w)) return w
    missing.add(w)
    return w
  })
  return { en, it: capitalise(it.join(' ')) }
}

/** Labels parallel to `keys`. Throws, naming the words, when any key lacks an Italian name. */
export function buildIconLabels(keys: readonly string[]): IconLabel[] {
  const missing = new Set<string>()
  const labels = keys.map((k) => labelOf(k, missing))
  if (missing.size > 0) {
    throw new Error(
      `icon labels: ${missing.size} word(s) have no Italian name — add them to scripts/icon-label-data.ts ` +
        `(IT_WORDS, or IT_SAME_WORDS when they read the same): ${[...missing].toSorted().join(', ')}`,
    )
  }
  for (const [i, label] of labels.entries()) {
    if (label.en === '' || label.it === '') throw new Error(`icon labels: empty label for ${keys[i]}`)
  }
  return labels
}
