/**
 * Every stored widget design becomes a v2 design (planning#1399): the v1 template-plus-bindings
 * shape is converted ONCE into the tree of primitives, in place.
 *
 * Two stores hold designs, both rewritten here:
 *   - the shared library: kind `widget-library` of owner `device-tiles`, one design per row
 *     (`{id, design, authorId, authorName, publishedAt}`);
 *   - the per-user account preference: kind `user-preferences` of owner `local-auth`, the row whose
 *     `namespace` is `viewer.widgets`, whose `value` is `{designs: [...], slot?}`.
 *
 * What the body does to a row: it replaces the design(s) and nothing else (`slot`, the author, the
 * time stay). A preference row's `revision` is bumped so a client holding the old list re-fetches.
 *
 *   - a design already v2 is kept untouched, so a second run rewrites nothing;
 *   - a design that cannot be converted is NAMED in the note's `errors` (the engine logs them at
 *     ERROR) and is removed: from a user's list, and a library row is deleted. Nothing unconvertible
 *     is kept to be served; the pre-migration snapshot is the safety net;
 *   - one `targets` line per row rewritten.
 */
import {
  WidgetDesignSchema,
  convertWidgetDesignList,
  convertWidgetDesignV1,
  type MigrationMeta,
} from '@dominevo/types'
import type {
  HubSqlMigration,
  MigrationDatabase,
  MigrationNote,
} from '../../builtins/sqlite-storage/migrations/migration-types.js'

export const WIDGET_DESIGN_V2_MIGRATION_ID = 'hub/2026-12-20-widget-design-v2'

const META: MigrationMeta = {
  id: WIDGET_DESIGN_V2_MIGRATION_ID,
  owner: 'hub',
  level: 'hub-store',
  seq: 18,
  dependsOn: [],
  store: 'settings',
  scope: 'cluster',
  onFailure: 'tolerate',
  bodyKind: 'sql',
  description: 'Convert every stored widget design (library and per-user) to the v2 tree',
  fixtureMark: 'marker',
}

const LIBRARY_OWNER = 'device-tiles'
const LIBRARY_KIND = 'widget-library'
const PREFERENCES_OWNER = 'local-auth'
const PREFERENCES_KIND = 'user-preferences'
const WIDGETS_NAMESPACE = 'viewer.widgets'

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function hasTables(db: MigrationDatabase): boolean {
  const has = (name: string): boolean =>
    db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?').get('table', name) !==
    undefined
  return has('records') && has('_record_kinds')
}

interface StoredRow {
  readonly rid: number
  readonly id: string
  readonly body: Record<string, unknown>
}

/** A row whose stored body is not readable JSON (or not an object): named, never thrown. */
interface UnreadableRow {
  readonly rid: number
  readonly id: string
}

interface RowsOf {
  readonly rows: StoredRow[]
  readonly unreadable: UnreadableRow[]
}

function rowsOf(db: MigrationDatabase, owner: string, kind: string): RowsOf {
  const found: StoredRow[] = []
  const unreadable: UnreadableRow[] = []
  const rows = db
    .prepare(
      `SELECT r.rid AS rid, r.id AS id, CASE WHEN json_valid(r.data, 8) THEN json(r.data) END AS body
       FROM records r JOIN _record_kinds k ON k.kind_id = r.kind_id
       WHERE k.owner = ? AND k.kind = ? ORDER BY r.rid`,
    )
    .all(owner, kind)
  for (const row of rows) {
    if (!isRecord(row) || typeof row['rid'] !== 'number') continue
    const id = String(row['id'])
    if (typeof row['body'] !== 'string') {
      unreadable.push({ rid: row['rid'], id })
      continue
    }
    let body: unknown
    try {
      body = JSON.parse(row['body'])
    } catch {
      unreadable.push({ rid: row['rid'], id })
      continue
    }
    if (isRecord(body)) found.push({ rid: row['rid'], id, body })
    else unreadable.push({ rid: row['rid'], id })
  }
  return { rows: found, unreadable }
}

export function migrateWidgetDesignV2(db: MigrationDatabase): MigrationNote | undefined {
  if (!hasTables(db)) return undefined
  const write = db.prepare(
    'UPDATE records SET data = jsonb(?), rev = rev + 1, updated_at = ? WHERE rid = ?',
  )
  const remove = db.prepare('DELETE FROM records WHERE rid = ?')
  const now = Date.now()
  const targets: string[] = []
  const errors: string[] = []
  const warning: string[] = []

  const library = rowsOf(db, LIBRARY_OWNER, LIBRARY_KIND)
  for (const row of library.unreadable) {
    errors.push(`${LIBRARY_OWNER}/${LIBRARY_KIND}/${row.id}: unreadable body, deleted`)
    remove.run(row.rid)
  }
  for (const row of library.rows) {
    if (WidgetDesignSchema.safeParse(row.body['design']).success) continue
    const result = convertWidgetDesignV1(row.body['design'])
    if (result.status === 'unconvertible') {
      errors.push(
        `${LIBRARY_OWNER}/${LIBRARY_KIND}/${row.id}: ${result.failure.reason} (${result.failure.detail}), deleted`,
      )
      remove.run(row.rid)
      continue
    }
    write.run(JSON.stringify({ ...row.body, design: result.design }), now, row.rid)
    targets.push(`${LIBRARY_OWNER}/${LIBRARY_KIND}/${row.id}: converted`)
    for (const note of result.notes) warning.push(`${LIBRARY_KIND}/${row.id}: ${note}`)
  }

  const preferences = rowsOf(db, PREFERENCES_OWNER, PREFERENCES_KIND)
  // A user's preference row is theirs: an unreadable one is named, never deleted.
  for (const row of preferences.unreadable) {
    errors.push(`${PREFERENCES_KIND}/${row.id}: unreadable body, left as it is`)
  }
  for (const row of preferences.rows) {
    if (row.body['namespace'] !== WIDGETS_NAMESPACE) continue
    const value = row.body['value']
    const list = convertWidgetDesignList(value)
    if (!list.isList) continue
    for (const gone of list.dropped) {
      errors.push(
        `${PREFERENCES_KIND}/${row.id}: design ${gone.id ?? '(no id)'} dropped, ${gone.failure.reason} (${gone.failure.detail})`,
      )
    }
    for (const note of list.notes) warning.push(`${PREFERENCES_KIND}/${row.id}: ${note}`)
    if (list.converted === 0 && list.dropped.length === 0) continue
    const revision = typeof row.body['revision'] === 'number' ? row.body['revision'] : 0
    write.run(
      JSON.stringify({
        ...row.body,
        value: { ...(isRecord(value) ? value : {}), designs: list.designs },
        revision: revision + 1,
      }),
      now,
      row.rid,
    )
    targets.push(
      `${PREFERENCES_KIND}/${row.id}: ${list.converted} converted, ${list.dropped.length} dropped`,
    )
  }

  if (targets.length === 0 && errors.length === 0 && warning.length === 0) return undefined
  return { targets, errors, warning }
}

export const WIDGET_DESIGN_V2_MIGRATION: HubSqlMigration = {
  meta: META,
  run: (db) => migrateWidgetDesignV2(db),
}
