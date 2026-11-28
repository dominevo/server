/**
 * The file-system half: which paths carry the old name, which JSON files name
 * an addon by its old id. `planFiles` only looks; `applyFiles` re-checks each
 * entry at the moment it acts, so a re-run after a crash continues and a
 * finished tree plans nothing.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import {
  hasOldName,
  NEW_MANIFEST_KEY,
  NEW_SCOPE_PREFIX,
  OLD_MANIFEST_KEY,
  OLD_SCOPE_PREFIX,
  renamedName,
} from './names.js'

export interface RenameChange {
  readonly kind: 'rename'
  readonly from: string
  readonly to: string
  readonly what: 'file' | 'directory'
  /** The destination already exists: apply refuses until an operator resolves it. */
  readonly conflict: boolean
}

export interface JsonRewriteChange {
  readonly kind: 'rewrite-json'
  readonly path: string
  /** What changes, in words; never a value. */
  readonly edits: readonly string[]
}

export interface ReportOnly {
  readonly kind: 'report-only'
  readonly path: string
  readonly bytes: number
  readonly note: string
}

export type FileChange = RenameChange | JsonRewriteChange

export interface FilePlan {
  readonly changes: readonly FileChange[]
  readonly reportOnly: readonly ReportOnly[]
  /** `*.db` files under `addons-data`, for the database stage. */
  readonly databases: readonly string[]
}

const ARCHIVE = /\.(?:tgz|tar\.gz|tar|tar\.zst|zip)$/i
const MAX_WALK_ENTRIES = 20_000

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

function sizeOf(p: string): number {
  try {
    return statSync(p).size
  } catch {
    return 0
  }
}

/** Directories whose direct entries are checked for the old name. */
function renameScopes(root: string, extraRoots: readonly string[]): string[] {
  const scopes = [root, path.join(root, 'tls'), path.join(root, 'addons'), path.join(root, 'addons', '.backups')]
  const dataDir = path.join(root, 'addons-data')
  scopes.push(dataDir)
  for (const name of safeList(dataDir)) scopes.push(path.join(dataDir, name))
  for (const scope of ['@camstack', '@dominevo']) {
    const scopeDir = path.join(root, 'addons', scope)
    for (const name of safeList(scopeDir)) scopes.push(path.join(scopeDir, name))
    const backupScope = path.join(root, 'addons', '.backups', scope)
    for (const name of safeList(backupScope)) scopes.push(path.join(backupScope, name))
  }
  for (const extra of extraRoots) scopes.push(extra)
  return scopes
}

/** Backup trees: the manifest marker sits one or two levels down. */
function backupScopes(root: string): string[] {
  const out: string[] = []
  const base = [path.join(root, 'backups'), path.join(root, 'backup-staging')]
  const stack: Array<{ dir: string; depth: number }> = base.map((dir) => ({ dir, depth: 0 }))
  let seen = 0
  while (stack.length > 0 && seen < MAX_WALK_ENTRIES) {
    const item = stack.pop()
    if (item === undefined) break
    out.push(item.dir)
    if (item.depth >= 2) continue
    for (const name of safeList(item.dir)) {
      seen += 1
      const full = path.join(item.dir, name)
      if (isDirectory(full)) stack.push({ dir: full, depth: item.depth + 1 })
    }
  }
  return out
}

function addonPackageJsons(root: string): string[] {
  const found: string[] = []
  for (const scope of ['@camstack', '@dominevo']) {
    const scopeDir = path.join(root, 'addons', scope)
    for (const name of safeList(scopeDir)) {
      const file = path.join(scopeDir, name, 'package.json')
      if (existsSync(file)) found.push(file)
    }
  }
  return found
}

const JsonSchema = z.json()
type Json = z.infer<typeof JsonSchema>

function parseJson(file: string): Json | undefined {
  try {
    const parsed = JsonSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

function isRecord(value: Json | undefined): value is { [key: string]: Json } {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
}

/** Every string KEY and VALUE with the old scope, rewritten; `count` says how many strings moved. */
function rewriteScope(value: Json, tally: { count: number }): Json {
  if (typeof value === 'string') {
    if (!value.includes(OLD_SCOPE_PREFIX)) return value
    tally.count += 1
    return value.split(OLD_SCOPE_PREFIX).join(NEW_SCOPE_PREFIX)
  }
  if (Array.isArray(value)) return value.map((item) => rewriteScope(item, tally))
  if (value !== null && typeof value === 'object') {
    const next: { [key: string]: Json } = {}
    for (const [key, inner] of Object.entries(value)) {
      const newKey = key.includes(OLD_SCOPE_PREFIX) ? key.split(OLD_SCOPE_PREFIX).join(NEW_SCOPE_PREFIX) : key
      if (newKey !== key) tally.count += 1
      next[newKey] = rewriteScope(inner, tally)
    }
    return next
  }
  return value
}

interface JsonRewrite {
  readonly next: Json
  readonly edits: readonly string[]
}

/** A package.json: scope everywhere, and the `camstack` manifest key. `null` = nothing to do. */
function rewritePackageJson(doc: Json): JsonRewrite | null {
  const tally = { count: 0 }
  const edits: string[] = []
  let next = rewriteScope(doc, tally)
  if (tally.count > 0) edits.push(`${tally.count} @camstack/ names -> @dominevo/`)
  if (isRecord(next) && OLD_MANIFEST_KEY in next) {
    const { [OLD_MANIFEST_KEY]: manifest, ...rest } = next
    if (NEW_MANIFEST_KEY in rest) {
      edits.push('both manifest keys present: the old one is dropped')
      next = rest
    } else if (manifest !== undefined) {
      edits.push(`manifest key ${OLD_MANIFEST_KEY} -> ${NEW_MANIFEST_KEY}`)
      next = { ...rest, [NEW_MANIFEST_KEY]: manifest }
    }
  }
  return edits.length > 0 ? { next, edits } : null
}

function rewriteManifestJson(doc: Json): JsonRewrite | null {
  const tally = { count: 0 }
  const next = rewriteScope(doc, tally)
  return tally.count > 0 ? { next, edits: [`${tally.count} @camstack/ names -> @dominevo/`] } : null
}

function planRenames(scopes: readonly string[]): RenameChange[] {
  const out: RenameChange[] = []
  const seen = new Set<string>()
  for (const dir of scopes) {
    for (const name of safeList(dir)) {
      if (!hasOldName(name)) continue
      const from = path.join(dir, name)
      if (seen.has(from)) continue
      seen.add(from)
      const to = path.join(dir, renamedName(name))
      out.push({
        kind: 'rename',
        from,
        to,
        what: isDirectory(from) ? 'directory' : 'file',
        conflict: existsSync(to),
      })
    }
  }
  return out
}

function planReportOnly(root: string): { reportOnly: ReportOnly[]; databases: string[] } {
  const reportOnly: ReportOnly[] = []
  const databases: string[] = []
  const dataDir = path.join(root, 'addons-data')
  for (const addon of safeList(dataDir)) {
    for (const name of safeList(path.join(dataDir, addon))) {
      if (!/\.db$/.test(name)) continue
      const full = path.join(dataDir, addon, name)
      databases.push(full)
    }
  }
  for (const dir of backupScopes(root)) {
    for (const name of safeList(dir)) {
      if (!ARCHIVE.test(name)) continue
      const full = path.join(dir, name)
      reportOnly.push({
        kind: 'report-only',
        path: full,
        bytes: sizeOf(full),
        note: 'an archive is never rewritten; if it carries .camstack-backup-manifest.json, rename that entry inside it before a restore',
      })
    }
  }
  return { reportOnly, databases }
}

/** Depth first: children are renamed before the directory that holds them. */
function byDepthDescending(a: RenameChange, b: RenameChange): number {
  return b.from.split(path.sep).length - a.from.split(path.sep).length
}

export function planFiles(root: string, extraRoots: readonly string[]): FilePlan {
  const jsons: JsonRewriteChange[] = []
  const manifest = path.join(root, 'addons', 'manifest.json')
  const targets: Array<{ file: string; rewrite: (doc: Json) => JsonRewrite | null }> = [
    ...addonPackageJsons(root).map((file) => ({ file, rewrite: rewritePackageJson })),
    { file: manifest, rewrite: rewriteManifestJson },
  ]
  for (const { file, rewrite } of targets) {
    const doc = parseJson(file)
    const result = doc === undefined ? null : rewrite(doc)
    if (result !== null) jsons.push({ kind: 'rewrite-json', path: file, edits: result.edits })
  }
  const scopes = [...renameScopes(root, extraRoots), ...backupScopes(root)]
  const renames = planRenames(scopes)
  const rootName = path.basename(root)
  if (hasOldName(rootName)) {
    const to = path.join(path.dirname(root), renamedName(rootName))
    renames.push({ kind: 'rename', from: root, to, what: 'directory', conflict: existsSync(to) })
  }
  const { reportOnly, databases } = planReportOnly(root)
  return {
    changes: [...jsons, ...renames.sort(byDepthDescending)],
    reportOnly,
    databases,
  }
}

export interface FileApplyResult {
  readonly done: readonly string[]
  readonly skipped: readonly string[]
}

/** Rewrites first (paths still old), then renames deepest first. Each entry is re-checked as it runs. */
export function applyFiles(plan: FilePlan): FileApplyResult {
  const done: string[] = []
  const skipped: string[] = []
  for (const change of plan.changes) {
    if (change.kind !== 'rewrite-json') continue
    const doc = parseJson(change.path)
    const isManifest = path.basename(change.path) === 'manifest.json'
    const result = doc === undefined ? null : (isManifest ? rewriteManifestJson : rewritePackageJson)(doc)
    if (result === null) {
      skipped.push(`${change.path}: already rewritten`)
      continue
    }
    writeFileSync(change.path, `${JSON.stringify(result.next, null, 2)}\n`)
    done.push(`rewrote ${change.path}: ${result.edits.join('; ')}`)
  }
  for (const change of plan.changes) {
    if (change.kind !== 'rename') continue
    if (!existsSync(change.from) && !isDanglingLink(change.from)) {
      skipped.push(`${change.from}: gone (a checkpoint or an earlier run removed it)`)
      continue
    }
    if (existsSync(change.to)) {
      skipped.push(`${change.from}: target exists, left alone`)
      continue
    }
    renameSync(change.from, change.to)
    done.push(`renamed ${change.from} -> ${change.to}`)
  }
  return { done, skipped }
}

function isDanglingLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}
