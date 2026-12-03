/**
 * Records orphaned under a runner GROUP id. `2026-11-02-records-owner-group-to-addon` re-owned a
 * hand-listed set of (group, kind) pairs; the `auth` group (addons `auth-oidc`, `auth-webauthn`)
 * was not on the list, so its sign-in connections and passkeys stayed under the owner `auth`,
 * which no addon reads any more (planning#896).
 *
 * This one has no list. The authority is the installed manifests, read through the same
 * `resolveRunnerId` the spawn paths use (`installedGroupMembers`): an owner that is a runner group
 * of installed addons is an orphan, and the member that already declares a kind of the same name
 * is its target. The rows are MOVED into that kind (ids the target already holds are kept as they
 * are and the orphan row is left in place); a kind no member declares yet goes to the group's only
 * member, and is skipped when the group has several. An orphan kind is dropped only when it is
 * empty. Secret markers inside the rows are NOT touched: the keychain is outside this transaction,
 * and each addon's own procedure migration re-homes its secrets (`auth-oidc/2026-12-03-rehome-group-secrets`).
 *
 * Every skipped or clashing row is named in the ledger note (D391). Idempotent: a second run finds
 * no group-owned kind it can place.
 */
import { existsSync } from 'node:fs'
import type { MigrationMeta } from '@dominevo/types'
import { installedGroupMembers } from '../../builtins/sqlite-storage/migrations/installed-runner-resolver.js'
import type {
  HubMigrationEnv,
  HubSqlMigration,
  MigrationDatabase,
  MigrationNote,
} from '../../builtins/sqlite-storage/migrations/migration-types.js'

export const RECORDS_GROUP_OWNER_REHOME_MIGRATION_ID = 'hub/2026-12-03-records-group-owner-rehome'

const META: MigrationMeta = {
  id: RECORDS_GROUP_OWNER_REHOME_MIGRATION_ID,
  owner: 'hub',
  level: 'hub-store',
  seq: 11,
  dependsOn: [],
  store: 'settings',
  scope: 'cluster',
  onFailure: 'tolerate',
  bodyKind: 'sql',
  description:
    'Move the records of kinds still owned by a runner group id to the member addon that declares the kind',
  fixtureMark: 'mark',
}

interface KindRow {
  readonly kindId: number
  readonly owner: string
  readonly kind: string
}

function hasTable(db: MigrationDatabase, name: string): boolean {
  return (
    db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?').get('table', name) !==
    undefined
  )
}

function num(row: unknown, key: string): number | null {
  if (typeof row !== 'object' || row === null) return null
  const value: unknown = Reflect.get(row, key)
  return typeof value === 'number' ? value : null
}

function str(row: unknown, key: string): string | null {
  if (typeof row !== 'object' || row === null) return null
  const value: unknown = Reflect.get(row, key)
  return typeof value === 'string' ? value : null
}

function allKinds(db: MigrationDatabase): readonly KindRow[] {
  return db
    .prepare('SELECT kind_id, owner, kind FROM _record_kinds ORDER BY kind_id')
    .all()
    .flatMap((row) => {
      const kindId = num(row, 'kind_id')
      const owner = str(row, 'owner')
      const kind = str(row, 'kind')
      return kindId === null || owner === null || kind === null ? [] : [{ kindId, owner, kind }]
    })
}

function rowIds(db: MigrationDatabase, sql: string, ...params: unknown[]): readonly string[] {
  return db
    .prepare(sql)
    .all(...params)
    .flatMap((row) => {
      const id = str(row, 'id')
      return id === null ? [] : [id]
    })
}

function countOf(db: MigrationDatabase, kindId: number): number {
  return (
    num(db.prepare('SELECT COUNT(*) AS n FROM records WHERE kind_id = ?').get(kindId), 'n') ?? 0
  )
}

/** Move the rows whose id the target does not hold; returns the ids moved and the ids left. */
function moveRows(
  db: MigrationDatabase,
  from: KindRow,
  to: KindRow,
): { readonly moved: number; readonly clashing: readonly string[] } {
  const clashing = rowIds(
    db,
    'SELECT o.id AS id FROM records o JOIN records t ON t.id = o.id AND t.kind_id = ? WHERE o.kind_id = ? ORDER BY o.id',
    to.kindId,
    from.kindId,
  )
  const result = db
    .prepare(
      'UPDATE records SET kind_id = ? WHERE kind_id = ? AND id NOT IN (SELECT id FROM records WHERE kind_id = ?)',
    )
    .run(to.kindId, from.kindId, to.kindId)
  const seq = db.prepare('SELECT next FROM _record_sequences WHERE kind_id = ?')
  const fromNext = num(seq.get(from.kindId), 'next')
  const toNext = num(seq.get(to.kindId), 'next')
  if (fromNext !== null && (toNext === null || fromNext > toNext)) {
    db.prepare('INSERT OR REPLACE INTO _record_sequences(kind_id, next) VALUES (?, ?)').run(
      to.kindId,
      fromNext,
    )
  }
  return { moved: Number(result.changes), clashing }
}

function dropIfEmpty(db: MigrationDatabase, kind: KindRow): boolean {
  if (countOf(db, kind.kindId) > 0) return false
  db.prepare('DELETE FROM _record_sequences WHERE kind_id = ?').run(kind.kindId)
  db.prepare('DELETE FROM _record_kinds WHERE kind_id = ?').run(kind.kindId)
  return true
}

export function rehomeGroupOwnedKinds(
  db: MigrationDatabase,
  env: HubMigrationEnv,
): MigrationNote | undefined {
  if (!hasTable(db, 'records') || !hasTable(db, '_record_kinds')) return undefined
  const kinds = allKinds(db)
  if (kinds.length === 0) return undefined
  // Without the installed manifests there is no group authority: the step must NOT be recorded
  // applied (it would never run again). It fails, the boot goes on (onFailure 'tolerate') and the
  // next boot tries again.
  if (env.addonsDir === null || !existsSync(env.addonsDir)) {
    throw new Error(
      `the installed addons directory is not available (${env.addonsDir ?? 'not given'}): group-owned records cannot be placed yet`,
    )
  }
  const groups = installedGroupMembers(env.addonsDir)
  const moved: string[] = []
  const skipped: string[] = []
  const clashes: string[] = []
  for (const orphan of kinds) {
    const members = groups.get(orphan.owner)
    if (members === undefined) continue
    const label = `${orphan.owner}/${orphan.kind}`
    const declaring = members.flatMap((addonId) =>
      kinds.filter((k) => k.owner === addonId && k.kind === orphan.kind),
    )
    if (declaring.length > 1) {
      skipped.push(
        `${label}: several members declare it (${declaring.map((k) => k.owner).join(', ')})`,
      )
      continue
    }
    const target = declaring[0]
    if (target === undefined) {
      const only = members.length === 1 ? members[0] : undefined
      if (only === undefined) {
        skipped.push(`${label}: no member of the group declares it (${members.join(', ')})`)
        continue
      }
      db.prepare('UPDATE _record_kinds SET owner = ? WHERE kind_id = ?').run(only, orphan.kindId)
      moved.push(`${label} -> ${only} (kind re-owned)`)
      continue
    }
    const out = moveRows(db, orphan, target)
    const dropped = dropIfEmpty(db, orphan)
    moved.push(`${label} -> ${target.owner}: ${out.moved} row(s)${dropped ? '' : ', kind kept'}`)
    for (const id of out.clashing) {
      clashes.push(`${label}/${id}: ${target.owner} already holds this id; the orphan row stays`)
    }
  }
  if (moved.length === 0 && skipped.length === 0 && clashes.length === 0) return undefined
  return { moved, skipped, clashes }
}

export const RECORDS_GROUP_OWNER_REHOME_MIGRATION: HubSqlMigration = {
  meta: META,
  run: rehomeGroupOwnedKinds,
}
