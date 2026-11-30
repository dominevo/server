/**
 * The ONE way a consumer reads a vocabulary text (D1112).
 *
 * A consumer never writes `label[locale]`, `.en` or `.it` on a vocabulary value:
 * it asks a {@link VocabText}. Today the reader picks the language out of the
 * value; when the texts move to catalogs only the implementation changes (a
 * lookup bound to a language), not one call site.
 */
import type { L10n, VocabLocale } from './types.js'

/** `{name}` placeholders in a vocabulary phrase. */
export const VOCAB_PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)\}/g

export interface VocabText {
  /** The text in the reader's language. */
  readonly text: (p: L10n) => string
  /** The text with `{name}` placeholders filled; an unknown one stays visible. */
  readonly render: (p: L10n, values: Readonly<Record<string, string>>) => string
  /** The text in every language, English first (matching words against a prompt). */
  readonly all: (p: L10n) => readonly string[]
}

/** A reader bound to one language. */
export function vocabTextFor(locale: VocabLocale): VocabText {
  const text = (p: L10n): string => p[locale]
  return {
    text,
    render: (p, values) =>
      text(p).replace(VOCAB_PLACEHOLDER_RE, (whole, name: string) => values[name] ?? whole),
    all: (p) => [p.en, p.it],
  }
}

/** The English reader: what the model and the logs see, whatever language the operator reads. */
export const englishVocabText: VocabText = vocabTextFor('en')
