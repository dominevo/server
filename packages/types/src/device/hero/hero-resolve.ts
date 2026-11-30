/**
 * Draft to wire (D1112): every {@link Phrase} of a hero draft becomes a
 * {@link HeroText} holding the text for EACH locale of the registry.
 *
 * The caller names where each language's catalog comes from (`HeroLookups`):
 * the hub passes the catalog registry, a process that cannot reach it passes
 * `frameworkCatalogLookup` per language. Nothing here reads an ambient store.
 * A language with no translation for a key reads the phrase's English.
 */
import { phraseText, type Phrase } from '../../i18n/phrase.js'
import { SUPPORTED_LOCALES, type Locale } from '../../i18n/locales.js'
import type { CatalogLookup } from '../../i18n/translation.js'
import type { Draft } from './hero-draft.js'
import { HeroMeasurementSchema, type HeroMeasurement } from './hero-measurement.js'
import { HeroModelSchema, type HeroModel } from './hero-model.js'
import { HeroRowModelSchema, type HeroRowModel } from './hero-row.js'
import { HeroTextSchema, type HeroText } from './hero-text.js'

/** Where each shipped language's catalog text comes from: a lookup per locale of the registry. */
export type HeroLookups = (locale: Locale) => CatalogLookup

const PHRASE_FIELDS = new Set(['key', 'en', 'params'])

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isPhrase(v: unknown): v is Phrase {
  return (
    isRecord(v) &&
    typeof v['key'] === 'string' &&
    typeof v['en'] === 'string' &&
    Object.keys(v).every((k) => PHRASE_FIELDS.has(k))
  )
}

/** One phrase in every locale. */
export function resolveHeroText(p: Phrase, lookups: HeroLookups): HeroText {
  return HeroTextSchema.parse(
    Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, phraseText(p, lookups(locale))])),
  )
}

function resolveTree(v: unknown, lookups: HeroLookups): unknown {
  if (isPhrase(v)) return resolveHeroText(v, lookups)
  if (Array.isArray(v)) return v.map((item) => resolveTree(item, lookups))
  if (isRecord(v)) {
    return Object.fromEntries(
      Object.entries(v).map(([name, value]) => [name, resolveTree(value, lookups)]),
    )
  }
  return v
}

/** The wire model of a draft; the schema parse is the typed boundary. */
export function resolveHeroModel(draft: Draft<HeroModel>, lookups: HeroLookups): HeroModel {
  return HeroModelSchema.parse(resolveTree(draft, lookups))
}

/** The wire row of a draft row. */
export function resolveHeroRow(draft: Draft<HeroRowModel>, lookups: HeroLookups): HeroRowModel {
  return HeroRowModelSchema.parse(resolveTree(draft, lookups))
}

/** The wire reading of a draft measurement (a sensor tile, a spec's expectation). */
export function resolveHeroMeasurement(
  draft: Draft<HeroMeasurement>,
  lookups: HeroLookups,
): HeroMeasurement {
  return HeroMeasurementSchema.parse(resolveTree(draft, lookups))
}
