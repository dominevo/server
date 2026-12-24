#!/usr/bin/env tsx
/**
 * Every admin-UI address written outside the admin UI is a declared route (D1135).
 *
 * A page that is renamed takes its new address and the old one is removed, with
 * no redirect. So a link minted anywhere else (a notification tap, an addon's
 * "open settings" button, the CLI's setup hints, a doc, a skill) that still
 * spells the OLD address now opens the not-found page, and nothing in the
 * compiler connects the two.
 *
 * The route table is read from `packages/addon-admin-ui/src/App.tsx` plus the
 * fragments that App mounts, `pages/home-routes.tsx` and `dashboards/routes.tsx`. `path="…"` literals and
 * `path={CONST}` (resolved from an `export const CONST = '…'` in the admin UI)
 * are collected; an optional segment (`:id?`) declares the address with it and without; a `:param` segment matches any segment, query strings and
 * fragments are ignored, and `*` (the not-found route) declares nothing.
 *
 * Scanned: `packages/*​/src` (the admin UI too, minus its route-table files and its
 * specs: it spells its own addresses, which the router tests cover), specs included elsewhere, `docs/**`
 * except `docs/decisions/**`, `docs/design/**` and `docs/benchmarks/**` (dated history) and
 * `docs/reference/**` (generated),
 * and `.claude/skills/**`. The viewer submodule is not scanned.
 *
 * A path is a literal that starts with one of a fixed set of first segments: the
 * namespaces that are unambiguous in prose (`/system/…`, `/devices…`,
 * `/integrations…`) and the segments the regroup retired (`/archive`, `/retrain`,
 * …). Judging every first segment the route table declares was tried and drowned
 * in the hub's own HTTP paths (`/addon/<id>/…`), regexes and disk paths. A dynamic segment (`${id}`,
 * `<id>`, `{id}`, `[id]`, `:id`) matches any one segment. A deliberate
 * exception carries `admin-path-ok: <reason>` on its line.
 *
 * Usage: tsx scripts/check-admin-paths-declared.ts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ADMIN_SRC = 'packages/addon-admin-ui/src'
const ROUTE_FILES = [
  `${ADMIN_SRC}/App.tsx`,
  `${ADMIN_SRC}/pages/home-routes.tsx`,
  `${ADMIN_SRC}/dashboards/routes.tsx`,
]

/** Admin-UI files that DECLARE routes or retire them, so they are not judged as callers. */
const ADMIN_SPEC = /(?:\/__tests__\/|\.(?:spec|test)\.tsx?$)/

/** Is this admin-UI source file judged as a caller (not a route table, not a spec)? */
export function isAdminCallerFile(rel: string): boolean {
  return !ROUTE_FILES.includes(rel) && !ADMIN_SPEC.test(rel)
}

const SKIP_DIRS = new Set(['dist', 'node_modules', '.git', 'coverage', 'generated', 'worktrees'])
const SCANNED_EXT = /\.(?:ts|tsx|mts|md|mdx|json)$/
const OK_MARKER = 'admin-path-ok:'

export interface AdminPathFinding {
  readonly file: string
  readonly line: number
  readonly literal: string
}

export interface SourceFile {
  readonly rel: string
  readonly content: string
}

/** `export const NAME = '/x'` values across the admin UI, to resolve `path={NAME}`. */
export function collectPathConstants(files: readonly SourceFile[]): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  for (const f of files) {
    for (const m of f.content.matchAll(
      /(?:export\s+)?const\s+(\w+)\s*=\s*['"`](\/[^'"`$]*)['"`]/g,
    )) {
      out.set(m[1]!, m[2]!)
    }
  }
  return out
}

/**
 * The declared route patterns (`/devices/:deviceId`), from the route sources.
 * `<Route index>` declares `/`; a `*` path declares nothing.
 */
export function extractRouteTable(
  routeSources: readonly SourceFile[],
  constants: ReadonlyMap<string, string>,
): ReadonlySet<string> {
  const routes = new Set<string>()
  for (const f of routeSources) {
    for (const m of f.content.matchAll(/<Route\b[^>]*?\bindex\b/g)) {
      void m
      routes.add('/')
    }
    for (const m of f.content.matchAll(
      /\bpath=(?:"([^"]+)"|'([^']+)'|\{\s*(?:["'`]([^"'`]+)["'`]|(\w+))\s*\})/g,
    )) {
      const literal = m[1] ?? m[2] ?? m[3]
      const resolved = literal ?? (m[4] !== undefined ? constants.get(m[4]) : undefined)
      if (resolved === undefined || !resolved.startsWith('/')) continue
      for (const route of withOptionalSegments(resolved)) routes.add(route)
    }
  }
  return routes
}

/** `/a/:b?/:c?` is `/a`, `/a/:b`, `/a/:c` and `/a/:b/:c`: a `?` ends a segment, it is no query. */
function withOptionalSegments(route: string): readonly string[] {
  if (route === '/') return ['/']
  return route
    .slice(1)
    .split('/')
    .reduce<readonly string[]>(
      (paths, segment) => {
        const optional = segment.endsWith('?')
        const name = optional ? segment.slice(0, -1) : stripQuery(segment)
        const longer = paths.map((path) => `${path}/${name}`)
        return optional ? [...paths, ...longer] : longer
      },
      [''],
    )
}

function stripQuery(p: string): string {
  const cut = p.search(/[?#]/)
  return cut === -1 ? p : p.slice(0, cut)
}

function segmentsOf(p: string): string[] {
  const trimmed = p.replace(/\/+$/, '')
  return trimmed === '' ? [] : trimmed.slice(1).split('/')
}

const DYNAMIC = /[${}<>[\]*]|^:/

/** Does the written address match a declared pattern? A dynamic segment matches any one. */
export function isDeclared(written: string, routes: ReadonlySet<string>): boolean {
  const w = segmentsOf(stripQuery(written))
  for (const route of routes) {
    const r = segmentsOf(route)
    if (r.length !== w.length) continue
    if (r.every((seg, i) => seg.startsWith(':') || DYNAMIC.test(w[i]!) || seg === w[i])) return true
  }
  return false
}

/**
 * Which first segments are judged. Many admin first segments are ordinary words
 * that other code uses for files and foreign HTTP paths (`/recordings/<id>` on a
 * disk, `/library/sections` on a media server, `/addon/<id>/…` on the hub's own
 * HTTP surface), so a literal is judged only when the segment is unambiguous:
 *
 * - `system` (two segments or more: a bare `/system` is a vendor path in places);
 * - `devices` and `integrations`;
 * - the segments the regroup retired (`/archive`, `/locations`, `/build`, …), which
 *   are never valid whatever they are next to.
 */
const JUDGED_ADMIN_SEGMENTS: ReadonlySet<string> = new Set(['system', 'devices', 'integrations'])
const RETIRED_SEGMENTS: ReadonlySet<string> = new Set([
  'archive',
  'locations',
  'build',
  'dashboard',
  'cameras',
  'automation',
  'retrain',
])

/** The first segments judged: the unambiguous ones the table owns, and the retired ones. */
export function ownedFirstSegments(routes: ReadonlySet<string>): ReadonlySet<string> {
  const out = new Set<string>(RETIRED_SEGMENTS)
  for (const r of routes) {
    const first = segmentsOf(r)[0]
    if (first !== undefined && JUDGED_ADMIN_SEGMENTS.has(first)) out.add(first)
  }
  return out
}

/**
 * Admin path literals in one text: a `/seg[/seg…][?query]` token that is not
 * glued to a preceding word, `/`, `.`, `:` or `-` (a URL host or a relative
 * file path) and whose first segment the route table owns.
 */
export function findAdminPathLiterals(
  content: string,
  owned: ReadonlySet<string>,
): ReadonlyArray<{ readonly line: number; readonly literal: string }> {
  if (owned.size === 0) return []
  const first = [...owned].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const re = new RegExp(
    `(?<![\\w/.:\\-@~$})\\]])(\\/(?:${first})(?:\\/[^\\s'"\`)\\],;<>|?#\\\\]*[^\\s'"\`)\\],;<>|?#.\\\\])?(?:[?#][^\\s'"\`)\\]]*)?)(?![\\w-])`,
    'g',
  )
  const out: Array<{ line: number; literal: string }> = []
  const lines = content.split('\n')
  lines.forEach((text, i) => {
    if (text.includes(OK_MARKER)) return
    for (const m of text.matchAll(re)) {
      const literal = m[1]!
      // A bare `/system` is a vendor path in places; the namespace is judged from two segments.
      if (stripQuery(literal) === '/system') continue
      out.push({ line: i + 1, literal })
    }
  })
  return out
}

export function findUndeclaredAdminPaths(
  files: readonly SourceFile[],
  routes: ReadonlySet<string>,
): AdminPathFinding[] {
  const owned = ownedFirstSegments(routes)
  const findings: AdminPathFinding[] = []
  for (const f of files) {
    for (const hit of findAdminPathLiterals(f.content, owned)) {
      if (!isDeclared(hit.literal, routes)) {
        findings.push({ file: f.rel, line: hit.line, literal: hit.literal })
      }
    }
  }
  return findings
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
    const st = statSync(full)
    if (st.isDirectory()) walk(full, out)
    else if (SCANNED_EXT.test(name) && !name.endsWith('.d.ts')) out.push(full)
  }
}

function read(rel: string): SourceFile {
  return { rel, content: readFileSync(path.join(ROOT, rel), 'utf8') }
}

function listFiles(rel: string): string[] {
  const out: string[] = []
  walk(path.join(ROOT, rel), out)
  return out.map((f) => path.relative(ROOT, f))
}

function scannedFiles(): SourceFile[] {
  const rels: string[] = []
  for (const pkg of readdirSync(path.join(ROOT, 'packages'))) {
    rels.push(
      ...listFiles(`packages/${pkg}/src`).filter(
        (r) => pkg !== 'addon-admin-ui' || isAdminCallerFile(r),
      ),
    )
  }
  rels.push(
    ...listFiles('docs').filter(
      (r) => !/^docs\/(?:decisions|reference|design|benchmarks)\//.test(r),
    ),
  )
  rels.push(...listFiles('.claude/skills'))
  return rels.map(read)
}

function main(): void {
  const constants = collectPathConstants(listFiles(ADMIN_SRC).map(read))
  const routes = extractRouteTable(ROUTE_FILES.map(read), constants)
  if (routes.size < 10) {
    console.error(
      `check-admin-paths-declared: only ${routes.size} routes read from ${ROUTE_FILES.join(', ')}; the scrape broke`,
    )
    process.exit(1)
  }
  const findings = findUndeclaredAdminPaths(scannedFiles(), routes)
  if (findings.length === 0) {
    console.log(`check-admin-paths-declared: OK (${routes.size} routes)`)
    return
  }
  console.error(
    `check-admin-paths-declared: ${findings.length} address(es) no admin route declares:`,
  )
  for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.literal}`)
  console.error(
    'A renamed page keeps no redirect (D1135): write the new address, or mark a deliberate one with `admin-path-ok: <reason>`.',
  )
  process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main()
}
