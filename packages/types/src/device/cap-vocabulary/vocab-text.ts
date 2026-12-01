/**
 * The ONE way a consumer reads a vocabulary text (D1112).
 *
 * A consumer never writes `label[locale]`, `.en` or `.it` on a vocabulary value:
 * it asks a {@link VocabText}, bound to a language and to the catalogs that
 * language is served from. A {@link Phrase} reads as its catalog entry, else its
 * English.
 */
import { englishLookup, phraseText, type Phrase } from '../../i18n/phrase.js'
import { frameworkStoreLookup } from '../../i18n/framework-store.js'
import type { CatalogLookup } from '../../i18n/translation.js'
import type { Locale } from '../../i18n/locales.js'

/** `{name}` placeholders in a vocabulary phrase. */
export const VOCAB_PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)\}/g

/** A text the reader can read. */
export type VocabEntryText = Phrase

export interface VocabText {
  /** The text in the reader's language. */
  readonly text: (p: VocabEntryText) => string
  /** The text with `{name}` placeholders filled; an unknown one stays visible. */
  readonly render: (p: VocabEntryText, values: Readonly<Record<string, string>>) => string
  /** The text in English and in the reader's language (matching words against a prompt). */
  readonly all: (p: VocabEntryText) => readonly string[]
}

/**
 * A reader bound to one language. `lookup` is where its catalogs come from; the
 * default is the process-wide framework store, which the host that loaded the
 * catalogs installed them in (an unloaded language reads as English).
 */
export function vocabTextFor(
  locale: Locale,
  lookup: CatalogLookup = frameworkStoreLookup(locale),
): VocabText {
  return {
    text: (p) => phraseText(p, lookup),
    render: (p, values) => phraseText(p, lookup, values),
    all: (p) => [phraseText(p, englishLookup), phraseText(p, lookup)],
  }
}

/** The English reader: what the model and the logs see, whatever language the operator reads. */
export const englishVocabText: VocabText = vocabTextFor('en', englishLookup)
