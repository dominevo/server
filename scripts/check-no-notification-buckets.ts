#!/usr/bin/env tsx
/**
 * The notification bucket stays deleted (planning#1259, D1195 supersedes D1174).
 *
 * ## The failure this catches
 *
 * A notification bucket was a second way to post to people: its own cap, its own targets
 * (`dominevo-bucket-<id>`), its own image store (`bucket-assets`) and its own history block
 * (`bucketPost`), beside the notifier group that does the same job. The bucket path is deleted and
 * the groups are the one path; a bucket reappearing "just for this case" splits the audience, the
 * mute and the image again.
 *
 * ## What it checks
 *
 * No runtime source (`packages/*\/src`, `server/*\/src`, a package manifest) names the bucket cap,
 * its target kind, its asset directory, its history block or the legacy push image form `bi=asset:`.
 * The one-shot purge that deletes the retired records and the asset directory is the only place
 * that may name them.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')

export interface BucketFinding {
  readonly line: number
  readonly text: string
}

const RETIRED = /notification-?buckets?\b|NotificationBucket|dominevo-bucket|bucket-assets?\b|bucketPost|bi=asset:/i

/** The files that may name the retired path: the purge that deletes it, and its spec. */
const ALLOWED = [
  'packages/system/src/builtins/personal-devices/retired/retired-bucket-purge.ts',
  'packages/system/src/builtins/personal-devices/__tests__/retired-bucket-purge.spec.ts',
]

export function findRetiredBucketNames(source: string): readonly BucketFinding[] {
  const found: BucketFinding[] = []
  source.split('\n').forEach((text, index) => {
    if (RETIRED.test(text)) found.push({ line: index + 1, text: text.trim() })
  })
  return found
}

export function isAllowed(file: string): boolean {
  return ALLOWED.includes(file.split(path.sep).join('/'))
}

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === 'assets') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name) || name === 'package.json') out.push(full)
  }
}

function roots(): string[] {
  return ['packages', 'server'].flatMap((top) =>
    readdirSync(path.join(ROOT, top)).flatMap((pkg) => {
      const dir = path.join(ROOT, top, pkg)
      const found = [path.join(dir, 'src')].filter((d) => {
        try {
          return statSync(d).isDirectory()
        } catch {
          return false
        }
      })
      return [...found, path.join(dir, 'package.json')].filter((p) => {
        try {
          statSync(p)
          return true
        } catch {
          return false
        }
      })
    }),
  )
}

function main(): void {
  const files: string[] = []
  for (const root of roots()) {
    if (statSync(root).isDirectory()) walk(root, files)
    else files.push(root)
  }
  const offenders: string[] = []
  for (const full of files) {
    const file = path.relative(ROOT, full)
    if (isAllowed(file)) continue
    for (const f of findRetiredBucketNames(readFileSync(full, 'utf8'))) {
      offenders.push(`    ${file}:${f.line}\n      ${f.text}`)
    }
  }
  if (offenders.length === 0) {
    console.log(`check-no-notification-buckets: OK (${files.length} files)`)
    return
  }
  console.error('\n\x1b[31m✘ the deleted notification bucket path is named again (D1195):\x1b[0m')
  console.error('  Post to a notifier group (`notification-groups.post`) instead.\n')
  for (const o of offenders) console.error(o)
  console.error('')
  process.exit(1)
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) main()
