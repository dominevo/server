#!/usr/bin/env tsx
/**
 * No internal id is spelled into a path that leaves the hub (planning#1404).
 *
 * A notification hands a phone or a notifier three things: an `art_` artifact id, a `dlv_`
 * delivery reference and a link ticket. All three are opaque. The hub paths that carry a delivery
 * (`live/<dlv>`, `controls/<dlv>`, `action/<dlv>/<code>`, `push/delivery/<dlv>`) take the
 * reference and nothing else: never the internal delivery id (`<rule>:<kind>:<target>:<ts>:<group>`
 * names the rule, the camera and the event label) and never a camera id. The path-safe spelling
 * helpers that existed to make such ids fit a segment (`deliveryPathSegment`, `deliveryAlias`,
 * `idOfSegment` and the `~h` alias scan) are deleted; an old form is refused, never translated.
 *
 * What it refuses, in runtime source (`packages/<pkg>/src`, `server/backend/src`; specs, generated
 * code and comment-only lines are skipped):
 *  1. a deleted helper coming back by name;
 *  2. a template literal that composes one of the delivery path prefixes with an internal-id
 *     variable (`deliveryId`, `cameraDeviceId`, `cameraId`, `deviceId`, `notificationId`, ...);
 *  3. a call of a delivery path builder (`livePathOf`, `controlsPathOf`, `deliveryPathOf`)
 *     whose argument names an internal id.
 *
 * What a line regex cannot catch: a path assembled across lines or with `join`, an id passed
 * through a variable with a neutral name (`const x = deliveryId; livePathOf(x)`), a name built
 * at runtime, and an id spelled into a query string or a header. It guards the obvious way back;
 * the specs of the planes (old forms answer 404) are what catch the rest.
 *
 * Usage: tsx scripts/check-no-internal-id-paths.ts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const DELETED_HELPERS = /\b(?:deliveryPathSegment|deliveryAlias|deliveryIdOfSegment|idOfSegment|PATH_SEGMENT_MAX)\b/
const INTERNAL_ID = '(?:deliveryId|cameraDeviceId|cameraId|deviceId|notificationId|eventId|trackId|entry\\.id|record\\.deliveryId)'
const PREFIXED_INTERPOLATION = new RegExp(
  '(?:\\blive|\\bcontrols|\\baction|\\bmedia|push/delivery|\\$\\{(?:LIVE_EXCHANGE_PREFIX|CONTROLS_EXCHANGE_PREFIX|RULE_ACTION_PREFIX|PUSH_DELIVERY_PREFIX|PUSH_DELIVERY_SEGMENT)\\})/\\$\\{[^}]*' +
    INTERNAL_ID +
    '[^}]*\\}',
)
const BUILDER_CALL = new RegExp(
  '\\b(?:livePathOf|controlsPathOf|deliveryPathOf)\\(\\s*[^)]*' + INTERNAL_ID,
)

const SKIP_DIRS = new Set(['dist', 'node_modules', '.git', 'coverage', 'generated', '__tests__', '__mocks__'])
const SOURCE_RE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/
const NON_RUNTIME_RE = /\.(?:spec|test|d)\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/

export interface InternalIdPathFinding {
  readonly file: string
  readonly line: number
  readonly why: string
  readonly text: string
}

function walk(dir: string, out: string[]): void {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue
    const full = path.join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) walk(full, out)
    else if (SOURCE_RE.test(name) && !NON_RUNTIME_RE.test(name)) out.push(full)
  }
}

function runtimeRoots(): string[] {
  const roots = [path.join(ROOT, 'server/backend/src')]
  for (const pkg of readdirSync(path.join(ROOT, 'packages'))) roots.push(path.join(ROOT, 'packages', pkg, 'src'))
  return roots
}

function isCommentLine(text: string): boolean {
  const t = text.trimStart()
  return t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')
}

export function findInternalIdPaths(
  files: readonly { readonly rel: string; readonly content: string }[],
): InternalIdPathFinding[] {
  const findings: InternalIdPathFinding[] = []
  for (const { rel, content } of files) {
    for (const [i, text] of content.split('\n').entries()) {
      if (isCommentLine(text)) continue
      const why = DELETED_HELPERS.test(text)
        ? 'a deleted path-spelling helper is back'
        : PREFIXED_INTERPOLATION.test(text)
          ? 'a delivery path composes an internal id'
          : BUILDER_CALL.test(text)
            ? 'a delivery path builder is handed an internal id'
            : undefined
      if (why !== undefined) findings.push({ file: rel, line: i + 1, why, text: text.trim() })
    }
  }
  return findings
}

function main(): void {
  const paths: string[] = []
  for (const root of runtimeRoots()) walk(root, paths)
  const files = paths.map((p) => ({
    rel: path.relative(ROOT, p).split(path.sep).join('/'),
    content: readFileSync(p, 'utf-8'),
  }))
  const findings = findInternalIdPaths(files)
  if (findings.length === 0) {
    console.log(`check-no-internal-id-paths: ${files.length} runtime files, no internal id in an outbound path`)
    return
  }
  console.error(
    'check-no-internal-id-paths: an outbound delivery path carries the opaque dlv_ reference only ' +
      '(live/<dlv>, controls/<dlv>, action/<dlv>/<code>, push/delivery/<dlv>); never a delivery id or a camera id:',
  )
  for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.why}: ${f.text}`)
  process.exit(1)
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main()
}
