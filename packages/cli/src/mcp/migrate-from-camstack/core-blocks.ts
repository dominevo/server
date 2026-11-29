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

export interface UnreadableBlock {
  readonly id: string
  readonly reason: string
}

interface StoredBlocks {
  readonly blocks: readonly StoredBlock[]
  /** Rows that exist but could not be read: never skipped silently, named in the inventory and the report. */
  readonly unreadable: readonly UnreadableBlock[]
}

function storedBlocks(db: DatabaseSync): StoredBlocks {
  if (!hasRecordTables(db)) return { blocks: [], unreadable: [] }
  const marks = BLOCKS_OWNERS.map(() => '?').join(', ')
  const rows = db
    .prepare(
      `SELECT r.kind_id AS kindId, r.id AS id, json(r.data) AS data FROM records r JOIN _record_kinds k ON k.kind_id = r.kind_id WHERE k.kind = 'blocks' AND k.owner IN (${marks})`,
    )
    .all(...BLOCKS_OWNERS)
  const out: StoredBlock[] = []
  const unreadable: UnreadableBlock[] = []
  for (const r of rows) {
    const kindId = r['kindId']
    const id = r['id']
    const data = r['data']
    if (typeof kindId !== 'number' || typeof id !== 'string') continue
    if (typeof data !== 'string') {
      unreadable.push({ id, reason: 'the body is not JSON' })
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      unreadable.push({ id, reason: 'the body is not valid JSON' })
      continue
    }
    const row = BlockRowSchema.safeParse(parsed)
    if (row.success) out.push({ kindId, id, row: row.data })
    else unreadable.push({ id, reason: 'the body has no block object with string code / files' })
  }
  return { blocks: out, unreadable }
}

export interface CoreBlocksFound {
  readonly toRewrite: readonly CoreBlockPlan[]
  readonly unreadable: readonly UnreadableBlock[]
  /** Every `blocks` row id, readable or not: a materialised package is touched only when its id is here. */
  readonly ids: readonly string[]
}

export function planCoreBlocks(db: DatabaseSync): CoreBlocksFound {
  const { blocks, unreadable } = storedBlocks(db)
  return {
    toRewrite: blocks
      .map((b) => ({ id: b.id, sources: rewriteRow(b.row).sources }))
      .filter((b) => b.sources > 0),
    unreadable,
    ids: [...blocks.map((b) => b.id), ...unreadable.map((u) => u.id)],
  }
}

/** Inside the caller's transaction. Returns the number of stored sources rewritten. */
export function rewriteCoreBlocks(db: DatabaseSync): number {
  let sources = 0
  for (const stored of storedBlocks(db).blocks) {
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
  /** `<data>/core-blocks/<id>` directories of an existing block whose files still import the old scope. */
  readonly stale: readonly string[]
  /** Same content but no `blocks` row: not ours to delete, reported. */
  readonly noRow: readonly string[]
}

/** True when a file in the package still has an old-scope MODULE SPECIFIER (the rule the source rewrite uses). */
function importsOldScope(dir: string): boolean {
  const stack = [dir]
  let seen = 0
  while (stack.length > 0 && seen < MAX_PACKAGE_FILES) {
    const current = stack.pop()
    if (current === undefined) break
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      seen += 1
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile() && /\.(?:ts|js|mjs|cjs)$/.test(entry.name)) {
        const text = readFileSync(full, 'utf8')
        if (rewriteSpecifiers(text) !== text) return true
      }
    }
  }
  return false
}

/** `blockIds` null: the database was not read, so nothing is judged. */
export function planMaterialised(
  root: string,
  blockIds: readonly string[] | null,
): MaterialisedPlan {
  const base = path.join(root, 'core-blocks')
  if (blockIds === null || !existsSync(base)) return { stale: [], noRow: [] }
  const stale: string[] = []
  const noRow: string[] = []
  for (const name of readdirSync(base)) {
    const dir = path.join(base, name)
    try {
      if (!statSync(dir).isDirectory() || !importsOldScope(dir)) continue
    } catch {
      continue
    }
    if (blockIds.includes(name)) stale.push(dir)
    else noRow.push(dir)
  }
  return { stale, noRow }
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
