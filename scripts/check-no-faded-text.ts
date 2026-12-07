#!/usr/bin/env tsx
/**
 * No faded text (planning#959, phase 3).
 *
 * The four foreground tokens (`foreground`, `-muted`, `-subtle`, `-disabled`) are the whole
 * contrast ladder, and the first three meet AA in both themes. An opacity modifier on one of them
 * (`text-foreground-subtle/60`) lands below that, in no theme guaranteed. `ui:check` reports it as
 * `faded-text` but only warns; this guard makes it fail. There is no baseline: the last sites were
 * paid when the guard landed, and a new one is replaced by the quieter token.
 *
 * Reuses the `faded-text` rule of `scripts/ui/lib/ui-check.ts`, so the two cannot disagree.
 *
 * Usage: npx tsx scripts/check-no-faded-text.ts
 */
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkUiSource, type UiFinding } from './ui/lib/ui-check.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export function fadedTextFindings(file: string, source: string): UiFinding[] {
  return checkUiSource(file, source).filter((f) => f.rule === 'faded-text')
}

function main(): number {
  const listed = execFileSync(
    'git',
    ['ls-files', '-z', '--', 'packages/*/src/**', 'server/*/src/**'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  )
  const findings: UiFinding[] = []
  for (const file of listed.split('\0')) {
    if (file === '' || !/\.(tsx?|css)$/.test(file)) continue
    const abs = path.join(ROOT, file)
    if (!fs.existsSync(abs)) continue
    findings.push(...fadedTextFindings(file, fs.readFileSync(abs, 'utf8')))
  }
  if (findings.length === 0) {
    process.stdout.write('check-no-faded-text: OK\n')
    return 0
  }
  process.stderr.write(`check-no-faded-text: ${findings.length} faded text site(s)\n`)
  for (const f of findings) process.stderr.write(`  ${f.file}:${f.line}  ${f.match}\n`)
  process.stderr.write(
    'Use the quieter token itself (text-foreground-muted -> -subtle -> -disabled), never an opacity modifier.\n',
  )
  return 1
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) process.exit(main())
