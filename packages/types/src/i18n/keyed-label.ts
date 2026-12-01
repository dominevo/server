/**
 * A label that travels as its English text beside an optional catalog reference.
 *
 * The provider owns the vendor vocabulary and states the English; the reader
 * renders it in the recipient's language through a catalog lookup. A missing
 * key, a language with no translation or a lookup that has nothing is the
 * English `label`, never a blank or a raw key (D863).
 */
import { z } from 'zod'
import { englishLookup, phraseText, type Phrase } from './phrase.js'
import type { CatalogLookup } from './translation.js'

/** The fields a labelled value adds next to its English `label`. */
export const KeyedLabelShape = {
  /** Catalog reference of the label, `'vocab:fault.velux.unreachable'`. */
  labelKey: z.string().min(1).optional(),
  /** Values for the `{name}` placeholders of the catalog text (and of `label`'s English). */
  labelParams: z.record(z.string(), z.string()).optional(),
}

export interface KeyedLabel {
  readonly labelKey?: string | undefined
  readonly labelParams?: Readonly<Record<string, string>> | undefined
}

/**
 * The `label` / `labelKey` / `labelParams` of a phrase, ready to spread onto a
 * fault or an item: the English is the phrase's own, with `params` filled.
 */
export function keyedLabel(
  phrase: Phrase,
  params?: Readonly<Record<string, string>>,
): { readonly label: string } & KeyedLabel {
  return {
    label: phraseText(phrase, englishLookup, params),
    labelKey: phrase.key,
    ...(params !== undefined ? { labelParams: params } : {}),
  }
}

/**
 * `label` in the language `lookup` serves. `label` is the English with its
 * placeholders already filled; the catalog template is filled from
 * `labelParams`.
 */
export function keyedLabelText(label: string, ref: KeyedLabel, lookup: CatalogLookup): string {
  if (ref.labelKey === undefined) return label
  return phraseText({ key: ref.labelKey, en: label }, lookup, ref.labelParams)
}
