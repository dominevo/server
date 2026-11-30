/**
 * The ONE way a consumer reads a vocabulary text (D1112).
 *
 * A consumer never writes `label[locale]`, `.en` or `.it` on a vocabulary value:
 * it asks a {@link VocabText}, bound to a language and to the catalogs that
 * language is served from. A {@link Phrase} reads as its catalog entry, else its
 * English; the dictionaries that still carry an inline `{ en, it }` pair
 * ({@link L10n}) read as the pair's member until they move (slices C and F).
 */
import { englishLookup, phraseText, type Phrase } from '../../i18n/phrase.js'
import { frameworkStoreLookup } from '../../i18n/framework-store.js'
import type { CatalogLookup } from '../../i18n/translation.js'
import type { L10n, VocabLocale } from './types.js'

/** `{name}` placeholders in a vocabulary phrase. */
export const VOCAB_PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)\}/g

/** A text the reader can read: a catalog phrase or a legacy inline pair. */
export type VocabEntryText = Phrase | L10n

export interface VocabText {
  /** The text in the reader's language. */
  readonly text: (p: VocabEntryText) => string
  /** The text with `{name}` placeholders filled; an unknown one stays visible. */
  readonly render: (p: VocabEntryText, values: Readonly<Record<string, string>>) => string
  /** The text in English and in the reader's language (matching words against a prompt). */
  readonly all: (p: VocabEntryText) => readonly string[]
}

function isPhrase(p: VocabEntryText): p is Phrase {
  return 'key' in p
}

/**
 * A reader bound to one language. `lookup` is where its catalogs come from; the
 * default is the process-wide framework store, which the host that loaded the
 * catalogs installed them in (an unloaded language reads as English).
 */
export function vocabTextFor(
  locale: VocabLocale,
  lookup: CatalogLookup = frameworkStoreLookup(locale),
): VocabText {
  const text = (p: VocabEntryText): string => (isPhrase(p) ? phraseText(p, lookup) : p[locale])
  return {
    text,
    render: (p, values) =>
      isPhrase(p)
        ? phraseText(p, lookup, values)
        : p[locale].replace(VOCAB_PLACEHOLDER_RE, (whole, name: string) => values[name] ?? whole),
    all: (p) =>
      isPhrase(p) ? [phraseText(p, englishLookup), phraseText(p, lookup)] : [p.en, p.it],
  }
}

/** The English reader: what the model and the logs see, whatever language the operator reads. */
export const englishVocabText: VocabText = vocabTextFor('en', englishLookup)
