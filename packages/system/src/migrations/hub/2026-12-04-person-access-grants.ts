/**
 * The D921 viewer row becomes grant items (planning#857 P2a, D1130), once, for every stored user.
 *
 *   - `{ allow: '*', block: [] }`  -> `all-devices`;
 *   - `{ allow: '*', block: B }`   -> a `device` item for every ROOT device that is not in B and
 *     not under a device in B (a child follows its parent);
 *   - `{ allow: L, block: B }`     -> a `device` item for every id of L that is not in B;
 *   - each feature                 -> the `app` item of the addon that owns it;
 *   - an admin                     -> no scope row (`isAdmin` stays);
 *   - a non-admin without a viewer row -> an empty grant list.
 *
 * A user that already holds a grants row is left alone, so a second boot rewrites nothing. Every
 * other field of the user body survives (the body is read whole and written whole). The note names
 * each user before and after: the operator reads exactly what changed in the ledger and the log.
 */
import type { MigrationMeta } from '@dominevo/types'
import type {
  HubSqlMigration,
  MigrationDatabase,
  MigrationNote,
} from '../../builtins/sqlite-storage/migrations/migration-types.js'

export const PERSON_ACCESS_GRANTS_MIGRATION_ID = 'hub/2026-12-04-person-access-grants'

const META: MigrationMeta = {
  id: PERSON_ACCESS_GRANTS_MIGRATION_ID,
  owner: 'hub',
  level: 'hub-store',
  seq: 12,
  dependsOn: [],
  store: 'settings',
  scope: 'cluster',
  onFailure: 'tolerate',
  bodyKind: 'sql',
  description: 'Replace each user viewer row (devices allow/block, features) with grant items',
  fixtureMark: 'marker',
}

const DEVICES_TABLE = 'device-manager:devices'

/** The addon that owns each retired viewer feature. */
const FEATURE_ADDON: Readonly<Record<string, string>> = {
  'face-assignment': 'pipeline-analytics',
  'plate-assignment': 'pipeline-analytics',
  retrain: 'pipeline-analytics',
  scenes: 'pipeline-analytics',
  media: 'media-library',
}

type Item =
  | { readonly kind: 'all-devices' }
  | { readonly kind: 'device'; readonly deviceId: number }
  | { readonly kind: 'app'; readonly addonId: string }

interface ViewerRow {
  readonly allow: '*' | readonly number[]
  readonly block: readonly number[]
  readonly features: readonly string[]
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function numbers(v: unknown): readonly number[] {
  return Array.isArray(v) ? v.filter((n): n is number => typeof n === 'number') : []
}

function viewerRowOf(scopes: readonly unknown[]): ViewerRow | null {
  for (const s of scopes) {
    if (!isRecord(s) || s['type'] !== 'viewer') continue
    const features = Array.isArray(s['features'])
      ? s['features'].filter((f): f is string => typeof f === 'string')
      : []
    return {
      allow: s['allow'] === '*' ? '*' : numbers(s['allow']),
      block: numbers(s['block']),
      features,
    }
  }
  return null
}

function hasGrantsRow(scopes: readonly unknown[]): boolean {
  return scopes.some((s) => isRecord(s) && s['type'] === 'grants')
}

function parentsOf(db: MigrationDatabase): ReadonlyMap<number, number | null> {
  const exists = db
    .prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?')
    .get('table', DEVICES_TABLE)
  const out = new Map<number, number | null>()
  if (exists === undefined) return out
  for (const row of db.prepare(`SELECT deviceId, parentDeviceId FROM "${DEVICES_TABLE}"`).all()) {
    if (!isRecord(row)) continue
    const id = row['deviceId']
    const parent = row['parentDeviceId']
    if (typeof id === 'number') out.set(id, typeof parent === 'number' ? parent : null)
  }
  return out
}

function underAny(
  id: number,
  blocked: ReadonlySet<number>,
  parents: ReadonlyMap<number, number | null>,
): boolean {
  const seen = new Set<number>()
  for (let at: number | null | undefined = id; at != null && !seen.has(at); at = parents.get(at)) {
    if (blocked.has(at)) return true
    seen.add(at)
  }
  return false
}

function itemsOf(row: ViewerRow, parents: ReadonlyMap<number, number | null>): readonly Item[] {
  const items: Item[] = []
  const blocked = new Set(row.block)
  if (row.allow === '*') {
    if (row.block.length === 0) items.push({ kind: 'all-devices' })
    else {
      const roots = [...parents].filter(([, parent]) => parent === null).map(([id]) => id)
      for (const id of roots.sort((a, b) => a - b)) {
        if (!underAny(id, blocked, parents)) items.push({ kind: 'device', deviceId: id })
      }
    }
  } else {
    for (const id of [...new Set(row.allow)]) {
      if (!blocked.has(id)) items.push({ kind: 'device', deviceId: id })
    }
  }
  const apps = new Set<string>()
  for (const feature of row.features) {
    const addonId = FEATURE_ADDON[feature]
    if (addonId !== undefined && !apps.has(addonId)) {
      apps.add(addonId)
      items.push({ kind: 'app', addonId })
    }
  }
  return items
}

function describeItems(items: readonly Item[]): string {
  if (items.length === 0) return 'no grants'
  return items
    .map((i) =>
      i.kind === 'all-devices'
        ? 'all-devices'
        : i.kind === 'device'
          ? `device ${i.deviceId}`
          : `app ${i.addonId}`,
    )
    .join(', ')
}

function describeRow(row: ViewerRow | null): string {
  if (row === null) return 'no viewer row'
  const allow = row.allow === '*' ? '*' : row.allow.join(',')
  const block = row.block.length === 0 ? 'none' : row.block.join(',')
  return `viewer allow ${allow} block ${block} features ${row.features.join(',') || 'none'}`
}

export function migratePersonAccess(db: MigrationDatabase): MigrationNote | undefined {
  const hasTables =
    db
      .prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?')
      .get('table', 'records') !== undefined &&
    db
      .prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?')
      .get('table', '_record_kinds') !== undefined
  if (!hasTables) return undefined
  const kind = db
    .prepare('SELECT kind_id FROM _record_kinds WHERE owner = ? AND kind = ?')
    .get('local-auth', 'users')
  const kindId = isRecord(kind) ? kind['kind_id'] : undefined
  if (typeof kindId !== 'number') return undefined
  const parents = parentsOf(db)
  const write = db.prepare(
    'UPDATE records SET data = jsonb(?), rev = rev + 1, updated_at = ? WHERE rid = ?',
  )
  const report: string[] = []
  const now = Date.now()
  for (const row of db
    .prepare('SELECT rid, id, json(data) AS body FROM records WHERE kind_id = ?')
    .all(kindId)) {
    if (!isRecord(row) || typeof row['body'] !== 'string' || typeof row['rid'] !== 'number')
      continue
    const body: unknown = JSON.parse(row['body'])
    if (!isRecord(body)) continue
    const scopes: readonly unknown[] = Array.isArray(body['scopes']) ? body['scopes'] : []
    const admin = body['isAdmin'] === true
    if (hasGrantsRow(scopes) || (admin && scopes.length === 0)) continue
    const viewerRow = viewerRowOf(scopes)
    const next: readonly unknown[] = admin
      ? []
      : [{ type: 'grants', items: viewerRow === null ? [] : itemsOf(viewerRow, parents) }]
    write.run(JSON.stringify({ ...body, scopes: next }), now, row['rid'])
    const after = admin
      ? 'admin'
      : describeItems(viewerRow === null ? [] : itemsOf(viewerRow, parents))
    report.push(`${String(row['id'])}: ${describeRow(viewerRow)} -> ${after}`)
  }
  return report.length === 0 ? undefined : { users: report }
}

export const PERSON_ACCESS_GRANTS_MIGRATION: HubSqlMigration = {
  meta: META,
  run: (db) => migratePersonAccess(db),
}
