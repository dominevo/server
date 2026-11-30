/**
 * A vocabulary text that travels as a catalog reference plus its English (D1112).
 *
 * The English stays on the value, so a missing key or an unknown language is the
 * English text, never a blank. Other languages are catalog data under `key`.
 */
import {
  interpolate,
  splitTranslationRef,
  type CatalogLookup,
  type TranslationParams,
} from './translation.js'

export interface Phrase {
  /** Full catalog reference, `'caps:switch.actions.switch.on.label'`. */
  readonly key: string
  /** English, with `{name}` placeholders. */
  readonly en: string
  /** Nested phrases (frames) or literal values, filled in the phrase's own language. */
  readonly params?: Readonly<Record<string, Phrase | string>>
}

/** The reserved namespaces whose catalogs are files of `@dominevo/types`. */
export const FRAMEWORK_CATALOG_NAMESPACES = ['caps', 'vocab'] as const
export type FrameworkCatalogNamespace = (typeof FRAMEWORK_CATALOG_NAMESPACES)[number]

/** A lookup that has nothing: every phrase reads as its English text. */
export const englishLookup: CatalogLookup = () => undefined

function paramValues(
  params: Readonly<Record<string, Phrase | string>>,
  lookup: CatalogLookup,
): TranslationParams {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(params)) {
    out[name] = typeof value === 'string' ? value : phraseText(value, lookup)
  }
  return out
}

/**
 * The text of `p` in the language `lookup` serves: the catalog template, else
 * `p.en`; `params` filled first (nested phrases in the same language), then
 * `values`. A placeholder nobody fills stays in place, because the caller may
 * fill it later (`{device}`).
 */
export function phraseText(p: Phrase, lookup: CatalogLookup, values?: TranslationParams): string {
  const ref = splitTranslationRef(p.key)
  const template = (ref === null ? undefined : lookup(ref.ns, ref.key)) ?? p.en
  const filled =
    p.params === undefined ? template : interpolate(template, paramValues(p.params, lookup))
  return interpolate(filled, values)
}
