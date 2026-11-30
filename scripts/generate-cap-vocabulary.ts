#!/usr/bin/env tsx
/**
 * Codegen: the cap vocabulary (D920, D1050).
 *
 * Emits `packages/types/src/generated/cap-vocabulary.ts` — one entry per
 * capability, projected from what each `*.cap.ts` declares: actions on their
 * methods, event wording on their events, the rest in the cap's `vocabulary`
 * block. The map is typed `CapVocabularyMap`, so a method, status field, arg
 * or event a declaration names that its cap does not have is a TypeScript
 * error here. Plain data: no cap module (and no Zod graph) reaches a bundle
 * that reads the vocabulary. Every text is a `{ key, en }` phrase (D1112): the
 * English is also written to `packages/types/i18n/caps/en.json`, the key's
 * other languages live beside it.
 *
 * Run manually: npx tsx scripts/generate-cap-vocabulary.ts
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { CapabilityDefinition } from '../packages/types/src/capabilities/capability-definition.ts'
import { writeIfChanged } from './codegen-write.ts'
import { heroEnglishOfDir } from './lib/hero-phrase-english.ts'
import { phraseVocabulary } from './lib/cap-vocabulary-catalog.ts'
import { projectCapVocabularies } from './lib/cap-vocabulary-project.ts'
import { vocabEnglish } from './lib/vocab-catalog-english.ts'
import { quote, vocabLiteralBlock } from './lib/cap-vocabulary-literal.ts'
import { parseAllCaps } from './lib/parse-cap.ts'
import {
  nounStockWords,
  stockWordsSource,
  type LocaleCatalogs,
} from './lib/device-name-stock-words.ts'
import { SUPPORTED_LOCALES } from '../packages/types/src/i18n/locales.ts'

const ROOT = path.resolve(import.meta.dirname, '..')
const CAPS_DIR = path.join(ROOT, 'packages/types/src/capabilities')
const OUTPUT = path.join(ROOT, 'packages/types/src/generated/cap-vocabulary.ts')
const CATALOG_DIR = path.join(ROOT, 'packages/types/i18n')
const STOCK_WORDS_OUTPUT = path.join(
  ROOT,
  'packages/ui-library/src/composites/device-name/device-name-stock-words.generated.ts',
)

function readVocabCatalogs(english: Readonly<Record<string, string>>): LocaleCatalogs {
  const out: Record<string, Readonly<Record<string, string>>> = { en: english }
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === 'en') continue
    const file = path.join(CATALOG_DIR, 'vocab', `${locale}.json`)
    out[locale] = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
  }
  return out
}

function isCapabilityDefinition(value: unknown): value is CapabilityDefinition {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof Reflect.get(value, 'name') === 'string' &&
    typeof Reflect.get(value, 'methods') === 'object'
  )
}

async function loadDefinitions(): Promise<readonly CapabilityDefinition[]> {
  const out: CapabilityDefinition[] = []
  for (const info of parseAllCaps(CAPS_DIR)) {
    const file = info.fileName.replace(/\.js$/, '.ts')
    const mod: Record<string, unknown> = await import(pathToFileURL(path.join(CAPS_DIR, file)).href)
    const def = mod[info.exportName]
    if (isCapabilityDefinition(def)) out.push(def)
  }
  return out
}

/** A catalog file: flat, keys sorted, two-space JSON. */
function catalogJson(texts: Readonly<Record<string, string>>): string {
  const sorted = Object.fromEntries(
    Object.entries(texts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )
  return `${JSON.stringify(sorted, null, 2)}\n`
}

/** The hero texts' English, read from the `heroPhrase(...)` calls that author them. */
function heroEnglish(): Readonly<Record<string, string>> {
  const { english, refused } = heroEnglishOfDir(path.join(ROOT, 'packages/types/src/device/hero'))
  if (refused.length > 0)
    throw new Error(`hero phrase without a literal key or English: ${refused.join(', ')}`)
  return english
}

/** The union of the vocab tables and the hero texts; one key with two English texts is an error. */
function unionEnglish(
  ...parts: readonly Readonly<Record<string, string>>[]
): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const part of parts) {
    for (const [key, en] of Object.entries(part)) {
      const known = out[key]
      if (known !== undefined && known !== en)
        throw new Error(`vocab key defined twice with different English: ${key}`)
      out[key] = en
    }
  }
  return out
}

async function main(): Promise<void> {
  const projected = projectCapVocabularies(await loadDefinitions())
  const phrased = phraseVocabulary(projected)
  const body = phrased.entries
    .map(
      ({ cap, entry }) =>
        `  ${quote(cap)}: ${vocabLiteralBlock(entry, 2, undefined, 4 + cap.length + 4)},`,
    )
    .join('\n')
  const device = projected.filter((p) => p.order !== null).length
  const out = `// AUTO-GENERATED — do not edit manually.
// Regenerate with: npx tsx scripts/generate-cap-vocabulary.ts
/* eslint-disable */

import { DeviceRole, DeviceType } from '../device/device-type.js'
import type { CapVocabularyMap } from '../device/cap-vocabulary/types.js'
import { EventCategory } from '../enums/event-category.js'

/**
 * THE cap vocabulary (D920), projected from the declarations of every
 * \`*.cap.ts\` (D1050): ${projected.length} caps (${device} device, ${projected.length - device} system).
 * Device caps in their declared picker order, then system caps by name.
 */
export const CAP_VOCABULARY: CapVocabularyMap = {
${body}
}
`
  writeIfChanged(OUTPUT, out)
  writeIfChanged(path.join(CATALOG_DIR, 'caps', 'en.json'), catalogJson(phrased.english))
  const vocabEn = unionEnglish(vocabEnglish(), heroEnglish())
  writeIfChanged(path.join(CATALOG_DIR, 'vocab', 'en.json'), catalogJson(vocabEn))
  writeIfChanged(STOCK_WORDS_OUTPUT, stockWordsSource(nounStockWords(readVocabCatalogs(vocabEn))))
  // eslint-disable-next-line no-console
  console.log(`cap vocabulary → ${path.relative(ROOT, OUTPUT)} (${projected.length} caps)`)
}

void main()
