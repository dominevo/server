#!/usr/bin/env tsx
/**
 * The set of languages is declared in ONE place: `packages/types/src/i18n/locales.ts`.
 *
 * It used to be declared 34 times (`'en' | 'it'`, `['en', 'it']`,
 * `z.enum(['en', 'it'])`, `interface { en: string; it: string }`), so a third
 * language was a 34-file change, and a list that was missed kept answering in
 * two languages with no error. Every one of them is now `Locale`,
 * `LocaleSchema` or `SUPPORTED_LOCALES` imported from the registry (D1110).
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

export type LocaleDeclarationKind = 'union' | 'list' | 'shape'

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
]

function isOutOfScope(rel: string): boolean {
  return rel === REGISTRY || rel.includes('/generated/') || rel.includes('/fixtures/')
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
