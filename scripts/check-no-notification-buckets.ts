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
 * No runtime source (`packages/*\/src`, `server/*\/src`, a package manifest, a hand-written
 * `index.d.ts`, an i18n catalog) names the bucket cap, its target kind and constant, the audience
 * target, the history block, the legacy system route, the asset directory, the legacy push image
 * form `bi=asset:` or a notification `bucketId`. The one-shot purge that deletes the retired
 * records and the asset directory is the only place that may name them.
 *
 * Unrelated buckets (histogram, token bucket, rollup) never match: the patterns are the retired
 * names, not the word. `bucketId` is also the field of an external notifier product's own API; that
 * is exempted by path (`isExternalProductFile`: the notifiers addon, files naming that product),
 * never by a broad allowlist. The sealed push keys `bid` / `bn` / `bi` / `bc` are native-read wire
 * names and are not this word.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')

export interface BucketFinding {
  readonly line: number
  readonly text: string
}

const RETIRED =
  /notification-?buckets?\b|NotificationBucket|dominevo-bucket|dominevo-audience|bucket-assets?\b|bucketPost|bi=asset:|BUCKET_TARGET_KIND|legacySystemBucketRoute|\bbucketId\b/i

/** An external notifier product's own `bucketId` (its API field and form key), in the notifiers addon only. */
const EXTERNAL_PRODUCT = /zentik/i

export function isExternalProductFile(file: string, source: string): boolean {
  const norm = file.split(path.sep).join('/')
  return norm.startsWith('packages/addon-notifiers/') && (EXTERNAL_PRODUCT.test(norm) || EXTERNAL_PRODUCT.test(source))
}

/** The files that may name the retired path: the purge that deletes it, and its spec. */
const ALLOWED = [
  'packages/system/src/builtins/personal-devices/retired/retired-bucket-purge.ts',
  'packages/system/src/builtins/personal-devices/__tests__/retired-bucket-purge.spec.ts',
]

export function findRetiredBucketNames(
  source: string,
  file = '',
): readonly BucketFinding[] {
  if (isExternalProductFile(file, source)) return []
  const found: BucketFinding[] = []
  source.split('\n').forEach((text, index) => {
    if (RETIRED.test(text)) found.push({ line: index + 1, text: text.trim() })
  })
  return found
}

export function isAllowed(file: string): boolean {
  return ALLOWED.includes(file.split(path.sep).join('/'))
}

/** Sources, manifests and i18n catalogs; other JSON (fixtures, lockfiles) is not scanned. */
function wanted(full: string): boolean {
  const rel = full.split(path.sep).join('/')
  if (/\.(ts|tsx)$/.test(rel)) return true
  return rel.endsWith('/package.json') || /\/i18n\/[^/]+\.json$/.test(rel)
}

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === 'assets') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx|json)$/.test(name) && wanted(full)) out.push(full)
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
      const extra = [
        path.join(dir, 'package.json'),
        path.join(dir, 'index.d.ts'),
        path.join(dir, 'i18n'),
      ]
      return [...found, ...extra].filter((p) => {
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
    for (const f of findRetiredBucketNames(readFileSync(full, 'utf8'), file)) {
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
