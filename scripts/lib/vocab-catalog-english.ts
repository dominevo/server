/**
 * The English of the `vocab` catalog (D1112): every dictionary of the framework
 * that carries its texts as `{ key: 'vocab:…', en }` phrases is listed here, and
 * `packages/types/i18n/vocab/en.json` is exactly their union. The other
 * languages are hand-kept files beside it, held to this English by
 * `check-catalogs` (parity and source hash). Pure — the generator and its spec
 * share it.
 */
import * as path from 'node:path'
import { heroEnglishOfDir } from './hero-phrase-english.ts'
import { CLOCK_FIELD_LABELS } from '../../packages/addon-admin-ui/src/components/device/customize/vocabulary-field-label.ts'
import {
  DEVICE_ROLE_NOUNS,
  DEVICE_TYPE_NOUNS,
  FALLBACK_NOUN,
} from '../../packages/ui-library/src/composites/device-name/device-name-nouns.ts'
import { DEVICE_TEMPLATE_CATALOGUE_TEXT } from '../../packages/types/src/device-template-catalogue.ts'
import { EVENT_CATEGORY_CATALOG } from '../../packages/types/src/enums/event-category-catalog.ts'
import { VOCAB_TEMPLATES } from '../../packages/types/src/device/cap-vocabulary/templates.ts'
import { EVENT_KIND_LABELS } from '../../packages/types/src/i18n/event-kind-labels.ts'
import { HISTORY_FIELD_LABELS } from '../../packages/types/src/i18n/history-field-labels.ts'
import type { Phrase } from '../../packages/types/src/i18n/phrase.ts'
import {
  DEVICE_ROLE_NAMES,
  DEVICE_TYPE_NAMES,
} from '../../packages/types/src/search/device-kind-names.ts'
import { PROVIDER_LABELS } from '../../packages/types/src/i18n/provider-labels.ts'
import {
  NC_SENSOR_DWELL_MEANINGS,
  NC_SENSOR_TRANSITION_MEANINGS,
} from '../../packages/types/src/notification/sensor-transition-meanings.ts'
import { BUILTIN_REMOTE_COMPONENT_NAMES } from '../../packages/types/src/remote/remote-builtin-components.ts'
import { REMOTE_ROLE_VOCABULARY } from '../../packages/types/src/remote/remote-role-vocabulary.ts'
import { STATE_LABELS } from '../../packages/types/src/i18n/state-labels.ts'

const VOCAB_PREFIX = 'vocab:'

export type PhraseTable = Readonly<Record<string, Phrase>>

/** Every table of phrases the `vocab` catalog is built from. */
export const VOCAB_PHRASE_TABLES: readonly PhraseTable[] = [
  VOCAB_TEMPLATES,
  PROVIDER_LABELS,
  STATE_LABELS,
  HISTORY_FIELD_LABELS,
  EVENT_KIND_LABELS,
  Object.fromEntries(
    Object.entries(REMOTE_ROLE_VOCABULARY).map(([role, entry]) => [role, entry.label]),
  ),
  BUILTIN_REMOTE_COMPONENT_NAMES,
  Object.fromEntries(
    Object.entries(NC_SENSOR_TRANSITION_MEANINGS).flatMap(([kind, meaning]) => [
      [`${kind}.starts`, meaning.starts],
      [`${kind}.finishes`, meaning.finishes],
    ]),
  ),
  Object.fromEntries(
    Object.entries(NC_SENSOR_DWELL_MEANINGS).flatMap(([kind, meaning]) => [
      [`${kind}.raised`, meaning.raised],
      [`${kind}.cleared`, meaning.cleared],
    ]),
  ),
  DEVICE_TEMPLATE_CATALOGUE_TEXT,
  CLOCK_FIELD_LABELS,
  DEVICE_TYPE_NAMES,
  DEVICE_ROLE_NAMES,
  Object.fromEntries(
    Object.entries(EVENT_CATEGORY_CATALOG).map(([id, entry]) => [id, entry.label]),
  ),
  ...[DEVICE_ROLE_NOUNS, DEVICE_TYPE_NOUNS, [FALLBACK_NOUN]].map((specs) =>
    Object.fromEntries(
      specs.flatMap((spec) => [
        [`${spec.id}.label`, spec.label],
        [`${spec.id}.short`, spec.short],
      ]),
    ),
  ),
]

/** key (without the namespace) to English; a key written twice with two Englishes is refused. */
export function vocabEnglish(
  tables: readonly PhraseTable[] = VOCAB_PHRASE_TABLES,
): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const table of tables) {
    for (const phrase of Object.values(table)) {
      if (!phrase.key.startsWith(VOCAB_PREFIX)) {
        throw new Error(`vocab phrase "${phrase.key}" is not in the vocab namespace`)
      }
      const key = phrase.key.slice(VOCAB_PREFIX.length)
      const seen = out[key]
      if (seen !== undefined && seen !== phrase.en) {
        throw new Error(`vocab key "${key}" has two English texts: "${seen}" and "${phrase.en}"`)
      }
      out[key] = phrase.en
    }
  }
  return out
}

/**
 * Everything `vocab/en.json` holds: the dictionaries' phrases ({@link vocabEnglish})
 * and the hero texts, whose English is read from the `heroPhrase('key', 'en')`
 * literals under `packages/types/src/device/hero`. One key with two English
 * texts is refused, so neither source can erase the other's keys.
 */
export function vocabCatalogEnglish(root: string): Readonly<Record<string, string>> {
  const heroDir = heroEnglishOfDir(path.join(root, 'packages/types/src/device/hero'))
  // The tile's own phrases (action labels, "Ready") are authored in the same way.
  const tileDir = heroEnglishOfDir(path.join(root, 'packages/types/src/device/tile'))
  const english = { ...heroDir.english, ...tileDir.english }
  const refused = [...heroDir.refused, ...tileDir.refused]
  if (refused.length > 0)
    throw new Error(`hero phrase without a literal key or English: ${refused.join(', ')}`)
  const out: Record<string, string> = { ...vocabEnglish() }
  for (const [key, en] of Object.entries(english)) {
    const seen = out[key]
    if (seen !== undefined && seen !== en) {
      throw new Error(`vocab key "${key}" has two English texts: "${seen}" and "${en}"`)
    }
    out[key] = en
  }
  return out
}
