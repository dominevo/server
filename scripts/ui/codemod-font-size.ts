#!/usr/bin/env tsx
/**
 * npm run … tsx scripts/ui/codemod-font-size.ts [--write] [paths…]
 *
 * Rewrites `text-[Npx]` to the type-scale token (`text-label`, `text-body` …).
 * Dry-run by default: it prints per-file counts and what it left (arbitrary
 * rem/em, template strings). `--write` applies. Default paths: the admin-ui
 * and ui-library sources. Mapping and rationale: `lib/font-size-codemod.ts`,
 * `docs/ui/conventions.md` → "Type scale".
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { transformFontSizes } from './lib/font-size-codemod.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const DEFAULT_PATHS = ['packages/addon-admin-ui/src', 'packages/ui-library/src']
const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo'])

function walk(target: string, files: string[]): void {
  const stat = fs.statSync(target)
  if (stat.isFile()) {
    if (/\.(tsx?|css)$/.test(target) && !target.endsWith('.d.ts')) files.push(target)
    return
  }
  for (const entry of fs.readdirSync(target)) {
    if (!SKIP_DIRS.has(entry)) walk(path.join(target, entry), files)
  }
}

function main(): void {
  const args = process.argv.slice(2)
  const write = args.includes('--write')
  const given = args.filter((a) => !a.startsWith('--'))
  const files: string[] = []
  for (const p of given.length > 0 ? given : DEFAULT_PATHS) walk(path.resolve(ROOT, p), files)
  let mapped = 0
  let changedFiles = 0
  const leftAll: string[] = []
  for (const file of files.sort()) {
    const source = fs.readFileSync(file, 'utf8')
    const result = transformFontSizes(source)
    const rel = path.relative(ROOT, file)
    for (const l of result.left) leftAll.push(`${rel}:${l.line}  ${l.text}`)
    if (result.output === source) continue
    mapped += result.mapped
    changedFiles += 1
    console.log(`${String(result.mapped).padStart(4)}  ${rel}`)
    if (write) fs.writeFileSync(file, result.output)
  }
  console.log(
    `\n${write ? 'rewrote' : 'would rewrite'} ${mapped} class(es) in ${changedFiles} file(s)`,
  )
  if (leftAll.length > 0) {
    console.log(`\nleft (${leftAll.length}) — map by hand:`)
    for (const l of leftAll) console.log(`  ${l}`)
  }
  if (!write && mapped > 0) console.log('\ndry run — pass --write to apply')
}

main()
