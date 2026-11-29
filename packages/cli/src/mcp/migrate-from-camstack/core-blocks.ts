/**
 * User-authored core blocks. Their TypeScript lives in the settings database
 * (`records`, kind `blocks`, owner `core-blocks`; the body is a jsonb BLOB the
 * generic text-cell rewrite never sees) and imports `@camstack/*`. Apply rewrites
 * the MODULE SPECIFIERS in `block.code` and `block.files[*]`, in the same
 * transaction as the other cell rewrites, and deletes the materialised packages
 * under `<data>/core-blocks/<id>/`: the supervisor rebuilds every package from
 * the row on each launch (`materializeBlock` removes `src/` and rewrites
 * `dist/` and `package.json`), so a deleted copy is simply regenerated.
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { NEW_SCOPE_PREFIX } from './names.js'

const BLOCKS_OWNERS: readonly string[] = [
  'core-blocks',
  '@camstack/core-blocks',
  '@dominevo/core-blocks',
]
const MAX_PACKAGE_FILES = 5_000

/**
 * `from '…'`, `import '…'`, `import('…')` and `require('…')` followed by a quoted
 * old-scope specifier. A scope name inside prose, a comment sentence or an
 * ordinary string is not preceded by one of those keywords and stays.
 */
const SPECIFIER = /(\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"`])@camstack\//g

export function rewriteSpecifiers(source: string): string {
  return source.replace(
    SPECIFIER,
    (_m, head: string, quote: string) => `${head}${quote}${NEW_SCOPE_PREFIX}`,
  )
}

const BlockRowSchema = z.looseObject({
  block: z.looseObject({
    code: z.string().optional(),
    files: z.record(z.string(), z.string()).optional(),
  }),
})
type BlockRow = z.infer<typeof BlockRowSchema>

export interface CoreBlockPlan {
  readonly id: string
  /** How many stored sources (code plus each file) carry an old specifier. */
  readonly sources: number
}

interface RewrittenRow {
  readonly body: BlockRow
  readonly sources: number
}

function rewriteRow(body: BlockRow): RewrittenRow {
  let sources = 0
  const move = (text: string): string => {
    const next = rewriteSpecifiers(text)
    if (next !== text) sources += 1
    return next
  }
  const { code, files } = body.block
  const block = {
    ...body.block,
    ...(code === undefined ? {} : { code: move(code) }),
    ...(files === undefined
      ? {}
      : { files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, move(v)])) }),
  }
  return { body: { ...body, block }, sources }
}

interface StoredBlock {
  readonly kindId: number
  readonly id: string
  readonly row: BlockRow
}

function hasRecordTables(db: DatabaseSync): boolean {
  const names = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((r) => r['name'])
  return names.includes('records') && names.includes('_record_kinds')
}

function storedBlocks(db: DatabaseSync): StoredBlock[] {
  if (!hasRecordTables(db)) return []
  const marks = BLOCKS_OWNERS.map(() => '?').join(', ')
  const rows = db
    .prepare(
      `SELECT r.kind_id AS kindId, r.id AS id, json(r.data) AS data FROM records r JOIN _record_kinds k ON k.kind_id = r.kind_id WHERE k.kind = 'blocks' AND k.owner IN (${marks})`,
    )
    .all(...BLOCKS_OWNERS)
  const out: StoredBlock[] = []
  for (const r of rows) {
    const kindId = r['kindId']
    const id = r['id']
    const data = r['data']
    if (typeof kindId !== 'number' || typeof id !== 'string' || typeof data !== 'string') continue
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      continue
    }
    const row = BlockRowSchema.safeParse(parsed)
    if (row.success) out.push({ kindId, id, row: row.data })
  }
  return out
}

export function planCoreBlocks(db: DatabaseSync): CoreBlockPlan[] {
  return storedBlocks(db)
    .map((b) => ({ id: b.id, sources: rewriteRow(b.row).sources }))
    .filter((b) => b.sources > 0)
}

/** Inside the caller's transaction. Returns the number of stored sources rewritten. */
export function rewriteCoreBlocks(db: DatabaseSync): number {
  let sources = 0
  for (const stored of storedBlocks(db)) {
    const next = rewriteRow(stored.row)
    if (next.sources === 0) continue
    db.prepare('UPDATE records SET data = jsonb(?) WHERE kind_id = ? AND id = ?').run(
      JSON.stringify(next.body),
      stored.kindId,
      stored.id,
    )
    sources += next.sources
  }
  return sources
}

// ── materialised packages ──────────────────────────────────────────────────

export interface MaterialisedPlan {
  /** `<data>/core-blocks/<id>` directories whose files still name the old scope. */
  readonly stale: readonly string[]
}

function carriesOldName(dir: string): boolean {
  const stack = [dir]
  let seen = 0
  while (stack.length > 0 && seen < MAX_PACKAGE_FILES) {
    const current = stack.pop()
    if (current === undefined) break
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      seen += 1
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (
        entry.isFile() &&
        /\.(?:ts|js|mjs|cjs|json)$/.test(entry.name) &&
        /camstack/i.test(readFileSync(full, 'utf8'))
      )
        return true
    }
  }
  return false
}

export function planMaterialised(root: string): MaterialisedPlan {
  const base = path.join(root, 'core-blocks')
  if (!existsSync(base)) return { stale: [] }
  const stale: string[] = []
  for (const name of readdirSync(base)) {
    const dir = path.join(base, name)
    try {
      if (statSync(dir).isDirectory() && carriesOldName(dir)) stale.push(dir)
    } catch {
      continue
    }
  }
  return { stale }
}

/** Removes the stale copies; the supervisor rebuilds each from its (rewritten) row. */
export function applyMaterialised(plan: MaterialisedPlan): string[] {
  const done: string[] = []
  for (const dir of plan.stale) {
    rmSync(dir, { recursive: true, force: true })
    done.push(dir)
  }
  return done
}
