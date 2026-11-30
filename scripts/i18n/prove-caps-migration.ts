#!/usr/bin/env tsx
/**
 * Proof that moving the cap vocabulary to the `caps` / `vocab` catalogs lost
 * nothing (D1112, slice B2). Removed with the codemod when the dictionaries
 * have all moved (slice D).
 *
 *   npx tsx scripts/i18n/prove-caps-migration.ts --old <old-triples.json> [--rev <git rev>]
 *
 * `--old` is the `(key, en, it)` list dumped from the generated map BEFORE the
 * migration. The script rebuilds the same triples from the new map plus
 * `caps/it.json` and asserts that:
 *   1. the key sets are equal, every `en` and every `it` equal;
 *   2. every key's `sources/it.json` entry is the hash of its English, and
 *      `caps/en.json` is the English of the map;
 *   3. every Italian literal found by AST in the capability files AND the frame
 *      table at `--rev` (the second argument of `t()`, `it:` members) is a value
 *      of `caps/it.json` or `vocab/it.json`.
 */
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { Node, Project, ScriptKind, SyntaxKind } from 'ts-morph'
import { CAP_VOCABULARY } from '../../packages/types/src/generated/cap-vocabulary.ts'
import { VOCAB_TEMPLATES } from '../../packages/types/src/device/cap-vocabulary/templates.ts'
import { sourceHash } from '../../packages/types/src/i18n/source-hash.ts'
import { mapVocabLeaves, type BilingualLeaf } from './lib/cap-vocab-keys.ts'

const ROOT = path.resolve(import.meta.dirname, '../..')
const CATALOG_DIR = path.join(ROOT, 'packages/types/i18n')

function argOf(name: string): string | undefined {
  const at = process.argv.indexOf(name)
  return at < 0 ? undefined : process.argv[at + 1]
}

function readFlat(file: string): Record<string, string> {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
  const out: Record<string, string> = {}
  if (parsed !== null && typeof parsed === 'object')
    for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string') out[k] = v
  return out
}

function isPhraseLike(value: unknown): value is { readonly key: string; readonly en: string } {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof Reflect.get(value, 'key') === 'string' &&
    typeof Reflect.get(value, 'en') === 'string'
  )
}

/** The new map's leaves: key as the grammar names it, plus the key the phrase carries. */
function newLeaves(): readonly { key: string; en: string; carried: string }[] {
  const out: { key: string; en: string; carried: string }[] = []
  for (const [cap, entry] of Object.entries(CAP_VOCABULARY)) {
    mapVocabLeaves(
      cap,
      entry,
      (v) => isPhraseLike(v) && !('args' in v),
      (key, leaf) => {
        if (isPhraseLike(leaf)) out.push({ key, en: leaf.en, carried: leaf.key })
        return leaf
      },
    )
  }
  return out
}

function gitShow(rev: string, file: string): string {
  const r = spawnSync('git', ['show', `${rev}:${file}`], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  })
  return r.status === 0 ? r.stdout : ''
}

function gitList(rev: string, dir: string): readonly string[] {
  const r = spawnSync('git', ['ls-tree', '-r', '--name-only', rev, dir], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  return r.stdout.split('\n').filter((f) => f.endsWith('.cap.ts'))
}

/** Every Italian literal of the old sources: `t(en, it)` second arguments and `it:` members. */
function italianLiterals(rev: string): ReadonlySet<string> {
  const project = new Project({ skipAddingFilesFromTsConfig: true, useInMemoryFileSystem: true })
  const files = [
    ...gitList(rev, 'packages/types/src/capabilities'),
    'packages/types/src/device/cap-vocabulary/templates.ts',
  ]
  const found = new Set<string>()
  for (const file of files) {
    const text = gitShow(rev, file)
    if (text === '') continue
    const sf = project.createSourceFile(file, text, { overwrite: true, scriptKind: ScriptKind.TS })
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      if (call.getExpression().getText() !== 't') continue
      const second = call.getArguments()[1]
      if (
        second !== undefined &&
        (Node.isStringLiteral(second) || Node.isNoSubstitutionTemplateLiteral(second))
      )
        found.add(second.getLiteralText())
    }
    for (const prop of sf.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
      if (prop.getName() !== 'it') continue
      const init = prop.getInitializer()
      if (init !== undefined && Node.isStringLiteral(init)) found.add(init.getLiteralText())
    }
  }
  return found
}

function main(): number {
  const oldFile = argOf('--old')
  if (oldFile === undefined) {
    console.error('usage: prove-caps-migration.ts --old <old-triples.json> [--rev <git rev>]')
    return 2
  }
  const rev = argOf('--rev') ?? 'HEAD'
  const raw: unknown = JSON.parse(fs.readFileSync(oldFile, 'utf8'))
  const old: readonly BilingualLeaf[] = Array.isArray(raw)
    ? raw.filter(
        (l): l is BilingualLeaf =>
          l !== null &&
          typeof l === 'object' &&
          typeof Reflect.get(l, 'key') === 'string' &&
          typeof Reflect.get(l, 'en') === 'string' &&
          typeof Reflect.get(l, 'it') === 'string',
      )
    : []
  const itCaps = readFlat(path.join(CATALOG_DIR, 'caps', 'it.json'))
  const itVocab = readFlat(path.join(CATALOG_DIR, 'vocab', 'it.json'))
  const srcCaps = readFlat(path.join(CATALOG_DIR, 'caps', 'sources', 'it.json'))
  const srcVocab = readFlat(path.join(CATALOG_DIR, 'vocab', 'sources', 'it.json'))
  const enCaps = readFlat(path.join(CATALOG_DIR, 'caps', 'en.json'))
  const leaves = newLeaves()

  const problems: string[] = []
  const oldByKey = new Map(old.map((l) => [l.key, l]))
  const newByKey = new Map(leaves.map((l) => [l.key, l]))
  if (old.length === 0) problems.push('no old triples read')
  let mismatches = 0
  for (const l of old) {
    const n = newByKey.get(l.key)
    if (n === undefined) {
      problems.push(`missing key ${l.key}`)
      continue
    }
    if (n.carried !== `caps:${l.key}`) problems.push(`${l.key}: the phrase carries ${n.carried}`)
    if (n.en !== l.en) {
      mismatches += 1
      problems.push(`${l.key}: en changed`)
    }
    if (itCaps[l.key] !== l.it) {
      mismatches += 1
      problems.push(`${l.key}: it changed`)
    }
    if (srcCaps[l.key] !== sourceHash(n.en))
      problems.push(`${l.key}: source hash is not the hash of the English`)
    if (enCaps[l.key] !== n.en) problems.push(`${l.key}: caps/en.json differs from the map`)
  }
  for (const l of leaves) if (!oldByKey.has(l.key)) problems.push(`new key ${l.key}`)
  for (const key of Object.keys(itCaps))
    if (!newByKey.has(key)) problems.push(`orphan it key ${key}`)
  for (const [name, frame] of Object.entries(VOCAB_TEMPLATES)) {
    const key = frame.key.replace(/^vocab:/, '')
    if (itVocab[key] === undefined) problems.push(`vocab: ${name} has no Italian`)
    if (srcVocab[key] !== sourceHash(frame.en)) problems.push(`vocab: ${name} source hash is stale`)
  }

  const itValues = new Set([...Object.values(itCaps), ...Object.values(itVocab)])
  const literals = italianLiterals(rev)
  let lost = 0
  for (const literal of literals)
    if (!itValues.has(literal)) {
      lost += 1
      problems.push(`Italian literal lost: ${literal}`)
    }

  console.log(
    `leaves old=${old.length} new=${leaves.length}; distinct Italian old=${new Set(old.map((l) => l.it)).size} new=${new Set(Object.values(itCaps)).size}; ` +
      `mismatches=${mismatches}; AST Italian literals at ${rev}=${literals.size} lost=${lost}; frames=${Object.keys(itVocab).length}`,
  )
  for (const p of problems.slice(0, 40)) console.log(`  ${p}`)
  console.log(problems.length === 0 ? 'PROOF OK' : `PROOF FAILED (${problems.length})`)
  return problems.length === 0 ? 0 : 1
}

process.exitCode = main()
