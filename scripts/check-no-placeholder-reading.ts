#!/usr/bin/env tsx
/**
 * A sensor that has read nothing yet says `null`, never 0 (planning#1803, D393).
 *
 * Providers publish a cold-start slice (`lastFetchedAt: 0`) before the first reading. A 0 in it is
 * recorded by the device history as a reading, enters the minimum of the day and can fire an
 * automation with a threshold.
 *
 * Scope: `packages/<pkg>/src`, specs excluded. Textual: a slice built from variables passes.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PLACEHOLDER =
  /\b(?:temperature|humidity|pressure|illuminance|value): 0,\s*lastFetchedAt: 0\b/g
const COMMENT = /^\s*(?:\/\/|\/?\*)/

/** The lines (from 1) where a placeholder slice carries a 0. */
export function placeholderLines(source: string): readonly number[] {
  const lines = source.split('\n')
  return [...source.matchAll(PLACEHOLDER)]
    .map(({ index }) => source.slice(0, index).split('\n').length)
    .filter((line) => !COMMENT.test(lines[line - 1] ?? ''))
}

function main(): void {
  const files = execFileSync(
    'git',
    ['ls-files', '-z', 'packages/*/src/*.ts', 'packages/*/src/*.tsx'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  )
    .split('\0')
    .filter((file) => file !== '' && !/__tests__|\.(?:spec|test)\./.test(file))
  if (files.length === 0) throw new Error('no source file found: the scan proves nothing')
  const found = files.flatMap((file) =>
    placeholderLines(readFileSync(path.join(ROOT, file), 'utf8')).map((line) => `${file}:${line}`),
  )
  if (found.length > 0) {
    process.stderr.write(
      `check-no-placeholder-reading: a cold-start slice carries 0 as a reading; write null:\n${found
        .map((place) => `  ${place}`)
        .join('\n')}\n`,
    )
    process.exit(1)
  }
  process.stdout.write(`check-no-placeholder-reading: OK (${files.length} files)\n`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
