#!/usr/bin/env tsx
/**
 * A record kind that keeps a secret of ONE person is named `personal-…` (D1320).
 *
 * ## What the name does
 *
 * The keychain and the generic doors to rows decide by the NAME of a kind whether an administrator
 * is shown its rows and its secrets (`isPersonalRecordKind`, `isPersonalSecretRef`). Nothing in the
 * types ties the name to what the kind holds, so a kind that names a person and keeps a secret, and
 * is called something else, would be handled as one of the house's without anybody deciding it.
 *
 * ## What it checks
 *
 * Every kind declared in the repo, loaded the way an addon loads it: when its schema has a field
 * that says which person (at any depth) and a field marked `secret`, its name starts with
 * `personal-`, or it is in {@link ALLOWED} with the reason why it is not the person's alone. An
 * entry that no kind needs any more fails too, and so does a kind that cannot be loaded.
 *
 * It does not see a kind whose row ID is the person: such a kind has no field that says so.
 *
 * Usage: npx tsx scripts/check-personal-kinds-named.ts
 */
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import { z } from 'zod'
import type { DefinedRecordKind } from '../packages/types/src/records/record-kind.js'
import { isPersonalRecordKind } from '../packages/types/src/records/secret-paths.js'
import { kindsOfModule } from './check-records-index-served.js'
import { scanKindSpecs } from './lib/parse-records.js'
import { collectSourceFiles } from './lib/parse-storage.js'

const ROOT = path.resolve(import.meta.dirname ?? __dirname, '..')
/** `require` and not `import()`, for the reason given in `check-records-index-served`. */
const load = createRequire(import.meta.url)

/** `<file>#<kind>` and why its secret is not one that only the person may handle. */
export const ALLOWED: ReadonlyMap<string, string> = new Map([
  [
    'packages/addon-export-alexa/src/skill-records.ts#skill-links',
    "what the hub itself holds to report to the skill, one entry per linked user: part of the house's integration, which an administrator sets up and repairs",
  ],
])

/** `userId`, `ownerUserId`, `personIds`, `createdBy`…; not `username`, which is a login somewhere. */
const PERSON_FIELD =
  /^(?:user|person|member|owner|[a-z]+(?:User|Person|Member|Owner))(?:Ids?)?$|^[a-z]+By(?:UserId)?$/

/** The fields of a kind that say which person, as dotted paths. */
export function personFieldsOf(kind: Pick<DefinedRecordKind, 'schema'>): readonly string[] {
  const found = new Set<string>()
  const visit = (node: unknown, at: string): void => {
    if (typeof node !== 'object' || node === null) return
    if (Array.isArray(node)) {
      for (const each of node) visit(each, at)
      return
    }
    for (const [key, value] of Object.entries(node)) {
      if (key !== 'properties' || typeof value !== 'object' || value === null) {
        visit(value, at)
        continue
      }
      for (const [field, schema] of Object.entries(value)) {
        const here = at === '' ? field : `${at}.${field}`
        if (PERSON_FIELD.test(field)) found.add(here)
        visit(schema, here)
      }
    }
  }
  visit(z.toJSONSchema(kind.schema, { io: 'input', unrepresentable: 'any' }), '')
  return [...found]
}

export interface KindInFile {
  readonly file: string
  readonly kind: Pick<DefinedRecordKind, 'name' | 'schema' | 'declaration'>
}

export function findViolations(
  kinds: readonly KindInFile[],
  allowed: ReadonlyMap<string, string> = ALLOWED,
): readonly string[] {
  const needed = new Set<string>()
  const problems = new Set<string>()
  for (const { file, kind } of kinds) {
    if (kind.declaration.secretPaths.length === 0 || isPersonalRecordKind(kind.name)) continue
    const people = personFieldsOf(kind)
    if (people.length === 0) continue
    const key = `${file}#${kind.name}`
    needed.add(key)
    if ((allowed.get(key) ?? '').trim() !== '') continue
    problems.add(
      `${key}: says which person (${people.join(', ')}) and keeps a secret ` +
        `(${kind.declaration.secretPaths.join(', ')}); name it "personal-…", or say in ALLOWED ` +
        'why the secret is not that person’s alone',
    )
  }
  for (const key of allowed.keys()) {
    if (!needed.has(key)) problems.add(`${key}: is in ALLOWED and needs no entry; remove it`)
  }
  return [...problems]
}

const DEFINES_KINDS = /\bdefine(?:RecordKinds|EntryKind|[A-Za-z]*Instances?)\b/

function readKinds(): {
  readonly kinds: readonly KindInFile[]
  readonly unread: readonly string[]
} {
  const kinds: KindInFile[] = []
  const unread: string[] = []
  for (const abs of collectSourceFiles(ROOT, ['packages', 'server'])) {
    const file = path.relative(ROOT, abs)
    if (!file.endsWith('.ts') || /(^|\/)(__tests__|dist|assets)\/|\.(spec|test)\.ts$/.test(file)) {
      continue
    }
    const source = fs.readFileSync(abs, 'utf-8')
    if (!DEFINES_KINDS.test(source)) continue
    const written = scanKindSpecs(file, source)
    const loaded: Record<string, unknown> = load(abs)
    const here = kindsOfModule(loaded)
    kinds.push(...here.map((kind) => ({ file, kind })))
    const names = new Set(here.map(({ name }) => name))
    for (const { kind } of written) {
      if (!names.has(kind)) unread.push(`${file}#${kind}: not exported, so it cannot be judged`)
    }
  }
  return { kinds, unread }
}

function main(): void {
  const { kinds, unread } = readKinds()
  const problems = [...unread, ...findViolations(kinds)]
  if (problems.length > 0) {
    console.error(`\x1b[31m✘ ${problems.length} kind(s) of a person not named so\x1b[0m:`)
    for (const problem of problems) console.error(`    ${problem}`)
    process.exit(1)
  }
  console.log(
    `  ✔ record kinds: ${kinds.length} read, every secret of one person is named personal-`,
  )
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename ?? '')
) {
  main()
}
