/**
 * The user record gains `email`, `displayName`, `disabled` and `breakGlass` (planning#857 P3),
 * and the oldest admin becomes the break-glass admin, once.
 *
 * Users are JSON bodies in the records store, so a nullable `passwordHash` needs no column change:
 * there is no `NOT NULL` to relax (the legacy `users` table is retired, D881/D900), and a body is
 * validated by the Zod schema alone. What this body does is make the STORED shape the new one,
 * in place: each row is read whole and written whole with the four fields added, every other field
 * (the hash, the scopes, a marker) untouched.
 *
 *   - a row missing a field gets its default: `email` null, `displayName` null, `disabled` false,
 *     `breakGlass` false; a value that is already there is kept;
 *   - when NO user holds `breakGlass`, the oldest admin (smallest `createdAt`, then the
 *     earliest row) gets it. When one already does, nobody else is marked: a second boot, or an
 *     operator who chose, is never overridden;
 *   - an admin with no password is never marked (it cannot sign in locally, so it cannot be the
 *     way back in); with no eligible admin nothing is marked and the note says so.
 *
 * A row that already carries all four fields is not written, so a second run rewrites nothing.
 */
import type { MigrationMeta } from '@dominevo/types'
import type {
  HubSqlMigration,
  MigrationDatabase,
  MigrationNote,
} from '../../builtins/sqlite-storage/migrations/migration-types.js'

export const BREAK_GLASS_ADMIN_MIGRATION_ID = 'hub/2026-12-05-break-glass-admin'

const META: MigrationMeta = {
  id: BREAK_GLASS_ADMIN_MIGRATION_ID,
  owner: 'hub',
  level: 'hub-store',
  seq: 14,
  dependsOn: [],
  store: 'settings',
  scope: 'cluster',
  onFailure: 'tolerate',
  bodyKind: 'sql',
  description:
    'Add email, displayName, disabled and breakGlass to each user; mark the oldest admin',
  fixtureMark: 'marker',
}

interface Row {
  readonly rid: number
  readonly label: string
  readonly body: Record<string, unknown>
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function usersOf(db: MigrationDatabase, kindId: number): readonly Row[] {
  const out: Row[] = []
  for (const row of db
    .prepare('SELECT rid, id, json(data) AS body FROM records WHERE kind_id = ? ORDER BY rid')
    .all(kindId)) {
    if (!isRecord(row) || typeof row['body'] !== 'string' || typeof row['rid'] !== 'number') {
      continue
    }
    const body: unknown = JSON.parse(row['body'])
    if (isRecord(body)) out.push({ rid: row['rid'], label: String(row['id']), body })
  }
  return out
}

function createdAtOf(row: Row): number {
  const at = row.body['createdAt']
  return typeof at === 'number' ? at : Number.MAX_SAFE_INTEGER
}

export function migrateBreakGlassAdmin(db: MigrationDatabase): MigrationNote | undefined {
  const hasTables =
    db
      .prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?')
      .get('table', 'records') !== undefined &&
    db
      .prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?')
      .get('table', '_record_kinds') !== undefined
  if (!hasTables) return undefined
  const found = db
    .prepare('SELECT kind_id FROM _record_kinds WHERE owner = ? AND kind = ?')
    .get('local-auth', 'users')
  const kindId = isRecord(found) ? found['kind_id'] : undefined
  if (typeof kindId !== 'number') return undefined
  const users = usersOf(db, kindId)
  if (users.length === 0) return undefined

  const marked = users.some((u) => u.body['breakGlass'] === true)
  const eligible = users
    .filter((u) => u.body['isAdmin'] === true && typeof u.body['passwordHash'] === 'string')
    .sort((a, b) => createdAtOf(a) - createdAtOf(b) || a.rid - b.rid)
  const chosen = marked ? undefined : eligible[0]

  const write = db.prepare(
    'UPDATE records SET data = jsonb(?), rev = rev + 1, updated_at = ? WHERE rid = ?',
  )
  const now = Date.now()
  const report: string[] = []
  for (const user of users) {
    const next: Record<string, unknown> = {
      ...user.body,
      email: user.body['email'] ?? null,
      displayName: user.body['displayName'] ?? null,
      disabled: user.body['disabled'] ?? false,
      breakGlass: user === chosen ? true : (user.body['breakGlass'] ?? false),
    }
    const complete =
      'email' in user.body &&
      'displayName' in user.body &&
      'disabled' in user.body &&
      'breakGlass' in user.body
    if (complete && user !== chosen) continue
    write.run(JSON.stringify(next), now, user.rid)
    report.push(
      user === chosen ? `${user.label}: marked break-glass admin` : `${user.label}: fields added`,
    )
  }
  const warning =
    !marked && chosen === undefined
      ? ['no admin with a password: nobody was marked break-glass']
      : []
  if (report.length === 0 && warning.length === 0) return undefined
  return { users: report, warning }
}

export const BREAK_GLASS_ADMIN_MIGRATION: HubSqlMigration = {
  meta: META,
  run: (db) => migrateBreakGlassAdmin(db),
}
