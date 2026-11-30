#!/usr/bin/env tsx
/**
 * One-shot codemod (D1112, slice B2): moves the Italian of the cap vocabulary
 * out of the capability declarations and into the `caps` / `vocab` catalogs.
 *
 *  1. Reads the CURRENT generated vocabulary map (`generated/cap-vocabulary.ts`,
 *     still `{ en, it }`) and the five sentence frames, computes every leaf's key
 *     with the shared grammar (`lib/cap-vocab-keys.ts`) and WRITES the Italian
 *     — copied, never retyped — to `i18n/caps/it.json`, `i18n/vocab/it.json` and
 *     their `sources/it.json` (the hash of the English each was translated from).
 *  2. Rewrites every `*.cap.ts`: `t('en', 'it')` and `{ en: 'a', it: 'b' }`
 *     become `'en'`, and a `{ en: string; it: string }` parameter type becomes
 *     `string`. An argument that is not a string literal is NOT touched: it is
 *     listed and left for a hand edit.
 *
 * Run it BEFORE the generator is changed (it reads the old map). Removed with
 * the proof script when the dictionaries have all moved (slice D).
 *
 *   npx tsx scripts/i18n/codemods/caps-to-catalog.ts [--dry]
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { Node, Project, SyntaxKind } from 'ts-morph'
import { CAP_VOCABULARY } from '../../../packages/types/src/generated/cap-vocabulary.ts'
import { VOCAB_TEMPLATES } from '../../../packages/types/src/device/cap-vocabulary/templates.ts'
import { sourceHash } from '../../../packages/types/src/i18n/source-hash.ts'
import { bilingualLeaves, type BilingualLeaf } from '../lib/cap-vocab-keys.ts'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const CAPS_DIR = path.join(ROOT, 'packages/types/src/capabilities')
const CATALOG_DIR = path.join(ROOT, 'packages/types/i18n')

/** `NUMERIC_ABOVE` → `numericAbove`: the frame's key under `vocab:frame.`. */
export function frameKey(name: string): string {
  const parts = name.toLowerCase().split('_')
  return `frame.${parts[0]}${parts
    .slice(1)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('')}`
}

function sorted(map: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

function writeJson(file: string, data: Readonly<Record<string, string>>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(sorted(data), null, 2)}\n`)
}

function writeCatalog(ns: string, leaves: readonly BilingualLeaf[]): void {
  const it: Record<string, string> = {}
  const sources: Record<string, string> = {}
  for (const leaf of leaves) {
    it[leaf.key] = leaf.it
    sources[leaf.key] = sourceHash(leaf.en)
  }
  writeJson(path.join(CATALOG_DIR, ns, 'it.json'), it)
  writeJson(path.join(CATALOG_DIR, ns, 'sources', 'it.json'), sources)
}

/** The Italian of the frames and of every cap leaf, from the maps as they stand. */
function moveItalian(): { readonly caps: number; readonly vocab: number } {
  const capLeaves = Object.entries(CAP_VOCABULARY).flatMap(([cap, entry]) =>
    bilingualLeaves(cap, entry),
  )
  const frameLeaves = Object.entries(VOCAB_TEMPLATES).map(
    ([name, pair]): BilingualLeaf => ({ key: frameKey(name), en: pair.en, it: pair.it }),
  )
  writeCatalog('caps', capLeaves)
  writeCatalog('vocab', frameLeaves)
  return { caps: capLeaves.length, vocab: frameLeaves.length }
}

interface Listed {
  readonly file: string
  readonly line: number
  readonly why: string
}

function literalText(node: Node): string | undefined {
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node))
    return node.getLiteralText()
  return undefined
}

function quoteLiteral(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`
}

function propValue(
  node: import('ts-morph').ObjectLiteralExpression,
  name: string,
): Node | undefined {
  const prop = node.getProperty(name)
  return prop !== undefined && Node.isPropertyAssignment(prop) ? prop.getInitializer() : undefined
}

/** Rewrites one file; returns what it changed and what it left. */
function rewriteFile(
  sourceFile: import('ts-morph').SourceFile,
  listed: Listed[],
): { readonly calls: number; readonly objects: number; readonly types: number } {
  const file = path.relative(ROOT, sourceFile.getFilePath())
  let calls = 0
  let objects = 0
  let types = 0
  const edits: { readonly node: Node; readonly text: string }[] = []

  sourceFile.forEachDescendant((node) => {
    if (Node.isCallExpression(node) && node.getExpression().getText() === 't') {
      const [en, it, ...rest] = node.getArguments()
      const text = en === undefined ? undefined : literalText(en)
      if (
        en === undefined ||
        it === undefined ||
        rest.length > 0 ||
        text === undefined ||
        literalText(it) === undefined
      ) {
        listed.push({
          file,
          line: node.getStartLineNumber(),
          why: `t() with a non-literal argument: ${node.getText().slice(0, 60)}`,
        })
        return
      }
      edits.push({ node, text: quoteLiteral(text) })
      calls += 1
      return
    }
    if (Node.isObjectLiteralExpression(node)) {
      const names = node
        .getProperties()
        .map((p) => (Node.isPropertyAssignment(p) ? p.getName() : ''))
      if (names.length === 2 && names.includes('en') && names.includes('it')) {
        const en = propValue(node, 'en')
        const it = propValue(node, 'it')
        const text = en === undefined ? undefined : literalText(en)
        if (text === undefined || it === undefined || literalText(it) === undefined) {
          listed.push({
            file,
            line: node.getStartLineNumber(),
            why: `{ en, it } with a non-literal member: ${node.getText().slice(0, 60)}`,
          })
          return
        }
        edits.push({ node, text: quoteLiteral(text) })
        objects += 1
      }
      return
    }
    if (Node.isTypeLiteral(node)) {
      const members = node.getMembers().map((m) => (Node.isPropertySignature(m) ? m.getName() : ''))
      if (members.length === 2 && members.includes('en') && members.includes('it')) {
        edits.push({ node, text: 'string' })
        types += 1
      }
    }
  })

  // Replace innermost-last would double-edit; the nodes never nest (a leaf is a leaf).
  for (const { node, text } of [...edits].sort((a, b) => b.node.getStart() - a.node.getStart())) {
    node.replaceWithText(text)
  }

  // Drop the `t` import when nothing uses it any more.
  const importDecl = sourceFile
    .getImportDeclarations()
    .find((d) => d.getModuleSpecifierValue().endsWith('cap-vocabulary/l10n.js'))
  if (importDecl !== undefined) {
    const used = sourceFile
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .some((c) => c.getExpression().getText() === 't')
    if (!used) importDecl.remove()
  }
  return { calls, objects, types }
}

function main(): void {
  const dry = process.argv.includes('--dry')
  const moved = dry ? { caps: 0, vocab: 0 } : moveItalian()
  const project = new Project({ skipAddingFilesFromTsConfig: true, useInMemoryFileSystem: false })
  project.addSourceFilesAtPaths(path.join(CAPS_DIR, '*.cap.ts'))
  const listed: Listed[] = []
  let calls = 0
  let objects = 0
  let types = 0
  for (const sourceFile of project.getSourceFiles()) {
    const r = rewriteFile(sourceFile, listed)
    calls += r.calls
    objects += r.objects
    types += r.types
  }
  if (!dry) project.saveSync()
  console.log(
    `caps-to-catalog: Italian moved caps=${moved.caps} vocab=${moved.vocab}; rewrote t()=${calls} {en,it}=${objects} types=${types}`,
  )
  for (const l of listed) console.log(`  LEFT ${l.file}:${l.line}  ${l.why}`)
  if (listed.length > 0) process.exitCode = 1
}

main()
