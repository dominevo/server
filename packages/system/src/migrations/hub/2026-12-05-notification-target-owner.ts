/**
 * Every notification target has an owner (planning#946): a target with none (the old "global"
 * target) is assigned, once, to the break-glass admin, so every admin rule keeps delivering exactly
 * as before.
 *
 * A target is a record of a `notify-<kind>` record kind, whichever addon owns it (the notifiers,
 * the group provider, the HA and Alexa outputs); the owner is `ownerUserId` in the body. What this
 * body does to a row is ONE field: it adds `ownerUserId`. Every other field (the config, the
 * `secret://` markers of the passwords, the switch) is untouched.
 *
 *   - a row that already has a non-empty owner is not written, so a second run rewrites nothing and
 *     an owner an operator chose is never overridden;
 *   - the break-glass admin is the user marked `breakGlass` (the migration it depends on marks one);
 *     with none, nothing is written, every ownerless target is named in the note's `errors` (the
 *     engine logs them at ERROR) and the migration is still applied: the engine NEVER reruns an
 *     applied migration. A target created later without an owner is not this migration's work:
 *     the instance door of the notifiers owns it to the break-glass admin at create time;
 *   - one `targets` line per row assigned, naming the record kind and id.
 */
import type { MigrationMeta } from '@dominevo/types'
import { BREAK_GLASS_ADMIN_MIGRATION_ID } from './2026-12-05-break-glass-admin.js'
import type {
  HubSqlMigration,
  MigrationDatabase,
  MigrationNote,
} from '../../builtins/sqlite-storage/migrations/migration-types.js'

export const NOTIFICATION_TARGET_OWNER_MIGRATION_ID = 'hub/2026-12-05-notification-target-owner'

const META: MigrationMeta = {
  id: NOTIFICATION_TARGET_OWNER_MIGRATION_ID,
  owner: 'hub',
  level: 'hub-store',
  seq: 15,
  dependsOn: [BREAK_GLASS_ADMIN_MIGRATION_ID],
  store: 'settings',
  scope: 'cluster',
  onFailure: 'tolerate',
  bodyKind: 'sql',
  description: 'Give every ownerless notification target the break-glass admin as owner',
  fixtureMark: 'marker',
}

const OWNER_KEY = 'ownerUserId'

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function hasTables(db: MigrationDatabase): boolean {
  const has = (name: string): boolean =>
    db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?').get('table', name) !==
    undefined
  return has('records') && has('_record_kinds')
}

function breakGlassAdminId(db: MigrationDatabase): string | undefined {
  const found = db
    .prepare('SELECT kind_id FROM _record_kinds WHERE owner = ? AND kind = ?')
    .get('local-auth', 'users')
  const kindId = isRecord(found) ? found['kind_id'] : undefined
  if (typeof kindId !== 'number') return undefined
  for (const row of db
    .prepare('SELECT id, json(data) AS body FROM records WHERE kind_id = ? ORDER BY rid')
    .all(kindId)) {
    if (!isRecord(row) || typeof row['body'] !== 'string') continue
    const body: unknown = JSON.parse(row['body'])
    if (isRecord(body) && body['breakGlass'] === true && body['disabled'] !== true) {
      return String(row['id'])
    }
  }
  return undefined
}

export function migrateNotificationTargetOwner(db: MigrationDatabase): MigrationNote | undefined {
  if (!hasTables(db)) return undefined
  const rows = db
    .prepare(
      `SELECT r.rid AS rid, r.id AS id, k.owner AS owner, k.kind AS kind, json(r.data) AS body
       FROM records r JOIN _record_kinds k ON k.kind_id = r.kind_id
       WHERE k.kind LIKE 'notify-%' ORDER BY r.rid`,
    )
    .all()
  const ownerless: {
    rid: number
    label: string
    body: Record<string, unknown>
  }[] = []
  for (const row of rows) {
    if (!isRecord(row) || typeof row['body'] !== 'string' || typeof row['rid'] !== 'number') {
      continue
    }
    const body: unknown = JSON.parse(row['body'])
    if (!isRecord(body)) continue
    const owner = body[OWNER_KEY]
    if (typeof owner === 'string' && owner.length > 0) continue
    ownerless.push({
      rid: row['rid'],
      label: `${String(row['owner'])}/${String(row['kind'])}/${String(row['id'])}`,
      body,
    })
  }
  if (ownerless.length === 0) return undefined

  const admin = breakGlassAdminId(db)
  if (admin === undefined) {
    return {
      targets: [],
      errors: ownerless.map((target) => `${target.label}: no break-glass admin, left ownerless`),
      warning: [`no break-glass admin: ${ownerless.length} notification target(s) stay ownerless`],
    }
  }
  const write = db.prepare(
    'UPDATE records SET data = jsonb(?), rev = rev + 1, updated_at = ? WHERE rid = ?',
  )
  const now = Date.now()
  const report: string[] = []
  for (const target of ownerless) {
    write.run(JSON.stringify({ ...target.body, [OWNER_KEY]: admin }), now, target.rid)
    report.push(`${target.label}: owner set to ${admin}`)
  }
  return { targets: report, warning: [] }
}

export const NOTIFICATION_TARGET_OWNER_MIGRATION: HubSqlMigration = {
  meta: META,
  run: (db) => migrateNotificationTargetOwner(db),
}
