#!/usr/bin/env tsx
/**
 * The set of languages is declared in ONE place: `packages/types/src/i18n/locales.ts`.
 *
 * It used to be declared 34 times (`'en' | 'it'`, `['en', 'it']`,
 * `z.enum(['en', 'it'])`, `interface { en: string; it: string }`), so a third
 * language was a 34-file change, and a list that was missed kept answering in
 * two languages with no error. Every one of them is now `Locale`,
 * `LocaleSchema` or `SUPPORTED_LOCALES` imported from the registry (D1111).
 *
 * Refused, in code (comments are not judged):
 *
 *  - `union`: a type that spells the languages, `'en' | 'it'`;
 *  - `list`:  an array that spells them, `['en', 'it']`, a `z.enum` of it included;
 *  - `shape`: an object type whose members are `en: string` then `it: string`.
 *             Those are the inline bilingual dictionaries; they are pinned per
 *             file in `scripts/i18n/baselines/check-locale-registry.json` and
 *             leave as their texts move into catalogs. The pin only shrinks.
 *
 * Scope: `packages/<pkg>/src`, `server/backend/src` and `scripts`, without
 * specs, fixtures and generated code. The viewer app is a separate repository
 * with its own checks.
 *
 *   npx tsx scripts/check-locale-registry.ts            # judge the tree
 *   npx tsx scripts/check-locale-registry.ts --update   # lower the pin after a migration
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { countByBucket, runRatchetGuard } from './i18n/lib/ratchet.ts'
import { walkSources } from './lib/walk-sources.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The registry itself. */
const REGISTRY = 'packages/types/src/i18n/locales.ts'

export type LocaleDeclarationKind = 'union' | 'list' | 'shape' | 'table'

export interface LocaleDeclarationFinding {
  readonly file: string
  readonly line: number
  readonly kind: LocaleDeclarationKind
}

export interface LocaleRegistryInput {
  readonly rel: string
  /** Source with comments blanked (`SourceFile.code`). */
  readonly code: string
}

interface LocalePattern {
  readonly kind: LocaleDeclarationKind
  readonly re: RegExp
}

const Q = `['"]`
const PATTERNS: readonly LocalePattern[] = [
  {
    kind: 'union',
    re: new RegExp(`${Q}en${Q}\\s*\\|\\s*${Q}it${Q}|${Q}it${Q}\\s*\\|\\s*${Q}en${Q}`, 'g'),
  },
  {
    kind: 'list',
    re: new RegExp(
      `\\[\\s*${Q}en${Q}\\s*,\\s*${Q}it${Q}\\s*,?\\s*\\]|\\[\\s*${Q}it${Q}\\s*,\\s*${Q}en${Q}\\s*,?\\s*\\]`,
      'g',
    ),
  },
  {
    kind: 'shape',
    re: /\b(?:readonly\s+)?en\??:\s*string\s*[;,]?\s*(?:readonly\s+)?it\??:\s*string\b/g,
  },
  {
    // A VALUE written per language, `{ en: …, it: … }`: a bilingual table. The
    // second language belongs in a catalog. A type position (`en: string`) is
    // the `shape` rule's. The two wire shapes are allowed in WIRE_SHAPE_FILES.
    kind: 'table',
    re: /\ben[ \t\n]*:[ \t\n]*(?=\S)(?!string\b|z\.)[^;{}]{1,200}?,[ \t\n]*it[ \t\n]*:[ \t\n]*(?=\S)(?!string\b|z\.)/g,
  },
]

/**
 * Where a per-language VALUE `{ en: …, it: … }` is allowed, each with its reason.
 *
 * The two WIRE shapes (they cross a process boundary to the viewer, which reads
 * `{ en, it }` strings):
 *  - `nameI18n` of a remote layout component (`remote-builtin-components.ts`
 *    spells the two members; the schema is a type, which the `shape` rule judges);
 *  - the hero text wire is built per registry locale in `hero-resolve.ts` and
 *    spells no literal, so it needs no entry.
 *
 * Two TOOLS that hold the English and Italian catalog FILES, not texts:
 *  - `scripts/i18n/catalog.ts` reads and writes the `en.json` / `it.json` pair.
 *
 * KNOWN DEBT, not a design: per-language bundles that predate the catalogs and
 * were invisible to the old guard because their values are identifiers.
 *  - the notification centre's `NC_TEXT_BUNDLES` (static imports of its shipped files);
 *  - the hub's app landing pages (`app-page-strings.ts`, D858): an English and an
 *    Italian dictionary of the page words, to move to a catalog of its own.
 */
const WIRE_SHAPE_FILES: ReadonlySet<string> = new Set([
  'packages/types/src/remote/remote-builtin-components.ts',
  'scripts/i18n/catalog.ts',
  'packages/addon-post-analysis/src/notification-center/text-catalog.ts',
  'server/backend/src/auth/app-page-strings.ts',
])

function isOutOfScope(rel: string): boolean {
  return (
    rel === REGISTRY ||
    WIRE_SHAPE_FILES.has(rel) ||
    rel.includes('/generated/') ||
    rel.includes('/fixtures/') ||
    rel.includes('/__fixtures__/')
  )
}

function lineOf(code: string, index: number): number {
  let line = 1
  for (let i = 0; i < index; i++) if (code[i] === '\n') line++
  return line
}

export function findLocaleDeclarations(
  files: readonly LocaleRegistryInput[],
): readonly LocaleDeclarationFinding[] {
  const findings: LocaleDeclarationFinding[] = []
  for (const { rel, code } of files) {
    if (isOutOfScope(rel)) continue
    for (const { kind, re } of PATTERNS) {
      for (const match of code.matchAll(re)) {
        findings.push({ file: rel, line: lineOf(code, match.index), kind })
      }
    }
  }
  return findings
}

export function scanRepository(root: string): readonly LocaleDeclarationFinding[] {
  return findLocaleDeclarations(walkSources(root, ['packages', 'server/backend/src', 'scripts']))
}

function main(): void {
  const findings = scanRepository(ROOT)
  process.exit(
    runRatchetGuard(
      {
        name: 'check-locale-registry',
        rule:
          'the languages are declared only in packages/types/src/i18n/locales.ts — ' +
          'import Locale / LocaleSchema / SUPPORTED_LOCALES instead of spelling them:',
        counts: countByBucket(findings.map((f) => f.file)),
        detail: (bucket) =>
          findings.filter((f) => f.file === bucket).map((f) => `${f.file}:${f.line}  ${f.kind}`),
      },
      process.argv.slice(2),
    ),
  )
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
