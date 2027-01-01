/**
 * The D921 viewer row becomes grant items (planning#857 P2a, D1130), once, for every stored user.
 *
 *   - `{ allow: '*', block: [] }`  -> `all-devices`;
 *   - `{ allow: '*', block: B }`   -> the grant model has NO deny and a `device` item covers its
 *     children, so the block is itemised: every root, then (when a subtree holds a blocked
 *     device) its clean child subtrees, never a node that covers a blocked descendant;
 *   - `{ allow: L, block: B }`     -> the same itemisation for every id of L (a blocked id and
 *     anything under one is dropped);
 *   - each feature                 -> the `feature` grant item that replaces it (planning#921);
 *   - an admin                     -> no scope row (`isAdmin` stays);
 *   - a non-admin without a viewer row -> an empty grant list.
 *
 * A block list therefore becomes a FIXED snapshot: a device added later is not covered, and the
 * note says so per user, with every device that lost direct coverage (an ancestor of a blocked
 * device). A user that needs the device mirror (a block or an allow list) while it is unreadable
 * or empty FAILS the migration: it throws, the engine records it failed, nothing is written and
 * the next boot retries. The same mapping converts a minted token row (`credential-tokens`, an
 * account link's `oauth-sessions`) that stores a viewer row.
 *
 * A user that already holds a grants row is left alone, so a second boot rewrites nothing. Every
 * other field of the user body survives (the body is read whole and written whole). The note names
 * each user before and after: the operator reads exactly what changed in the ledger and the log.
 */
import type { GrantItem, MigrationMeta } from '@dominevo/types'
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

/** The feature id that replaces each retired viewer feature. */
const FEATURE_ID: Readonly<Record<string, string>> = {
  'face-assignment': 'analytics.faces',
  'plate-assignment': 'analytics.plates',
  retrain: 'analytics.retrain',
  scenes: 'analytics.scenes',
  media: 'media.library',
}

/** Where a minted token or an account link keeps scopes: the same viewer row is converted. */
const TOKEN_KINDS: readonly { readonly owner: string; readonly kind: string }[] = [
  { owner: 'core-auth', kind: 'credential-tokens' },
  { owner: 'local-auth', kind: 'oauth-sessions' },
]

/** The retired D921 row, read only to be migrated; the live model is `GrantItem`. */
interface ViewerRow {
  readonly allow: '*' | readonly number[]
  readonly block: readonly number[]
  readonly features: readonly string[]
}

interface Itemised {
  readonly items: readonly GrantItem[]
  /** Devices not granted directly because a blocked device lives under them. */
  readonly lost: readonly number[]
}

interface Planned {
  readonly rid: number
  readonly label: string
  readonly body: Record<string, unknown>
  readonly scopes: readonly unknown[]
  readonly viewerRow: ViewerRow | null
  readonly admin: boolean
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

function childrenOf(
  parents: ReadonlyMap<number, number | null>,
): ReadonlyMap<number, readonly number[]> {
  const out = new Map<number, number[]>()
  for (const [id, parent] of parents) {
    if (parent === null) continue
    out.set(parent, [...(out.get(parent) ?? []), id])
  }
  for (const list of out.values()) list.sort((a, b) => a - b)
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

/** Whether the row can only be itemised with the device mirror in hand. */
function needsMirror(row: ViewerRow): boolean {
  return row.block.length > 0 || (row.allow !== '*' && row.allow.length > 0)
}

/** Itemises the devices of `row` with no deny: a granted node never covers a blocked descendant. */
function devicesOf(row: ViewerRow, parents: ReadonlyMap<number, number | null>): Itemised {
  if (row.allow === '*' && row.block.length === 0) {
    return { items: [{ kind: 'all-devices' }], lost: [] }
  }
  const blocked = new Set(row.block)
  const children = childrenOf(parents)
  const emitted = new Set<number>()
  const lost = new Set<number>()
  const holdsBlocked = (id: number, seen: Set<number>): boolean => {
    if (blocked.has(id)) return true
    if (seen.has(id)) return false
    seen.add(id)
    return (children.get(id) ?? []).some((c) => holdsBlocked(c, seen))
  }
  const cover = (id: number, seen: Set<number>): void => {
    if (blocked.has(id) || seen.has(id)) return
    seen.add(id)
    if (!holdsBlocked(id, new Set())) {
      emitted.add(id)
      return
    }
    lost.add(id)
    for (const child of children.get(id) ?? []) cover(child, seen)
  }
  const starts =
    row.allow === '*'
      ? [...parents].filter(([, parent]) => parent === null).map(([id]) => id)
      : [...new Set(row.allow)].filter((id) => !underAny(id, blocked, parents))
  const seen = new Set<number>()
  for (const id of starts.sort((a, b) => a - b)) cover(id, seen)
  return {
    items: [...emitted]
      .sort((a, b) => a - b)
      .map((deviceId): GrantItem => ({ kind: 'device', deviceId })),
    lost: [...lost].sort((a, b) => a - b),
  }
}

function itemsOf(row: ViewerRow, parents: ReadonlyMap<number, number | null>): Itemised {
  const devices = devicesOf(row, parents)
  const features: GrantItem[] = []
  const seen = new Set<string>()
  for (const feature of row.features) {
    const featureId = FEATURE_ID[feature]
    if (featureId !== undefined && !seen.has(featureId)) {
      seen.add(featureId)
      features.push({ kind: 'feature', featureId, effect: 'grant' })
    }
  }
  return { items: [...devices.items, ...features], lost: devices.lost }
}

function describeItems(items: readonly GrantItem[]): string {
  if (items.length === 0) return 'no grants'
  return items
    .map((i) =>
      i.kind === 'all-devices'
        ? 'all-devices'
        : i.kind === 'device'
          ? `device ${i.deviceId}`
          : i.kind === 'feature'
            ? `${i.effect} ${i.featureId}`
            : i.kind,
    )
    .join(', ')
}

function describeRow(row: ViewerRow | null): string {
  if (row === null) return 'no viewer row'
  const allow = row.allow === '*' ? '*' : row.allow.join(',')
  const block = row.block.length === 0 ? 'none' : row.block.join(',')
  return `viewer allow ${allow} block ${block} features ${row.features.join(',') || 'none'}`
}

function describeLoss(row: ViewerRow, result: Itemised): string {
  const parts: string[] = []
  if (row.block.length > 0) {
    parts.push('block list is now a fixed snapshot: devices added later are not covered')
  }
  if (result.lost.length > 0) {
    parts.push(
      `no longer directly covered (ancestor of a blocked device): ${result.lost.join(', ')}`,
    )
  }
  return parts.length === 0 ? '' : ` [${parts.join('; ')}]`
}

function kindIdOf(db: MigrationDatabase, owner: string, kind: string): number | undefined {
  const found = db
    .prepare('SELECT kind_id FROM _record_kinds WHERE owner = ? AND kind = ?')
    .get(owner, kind)
  const kindId = isRecord(found) ? found['kind_id'] : undefined
  return typeof kindId === 'number' ? kindId : undefined
}

function bodiesOf(db: MigrationDatabase, kindId: number): readonly Planned[] {
  const out: Planned[] = []
  for (const row of db
    .prepare('SELECT rid, id, json(data) AS body FROM records WHERE kind_id = ?')
    .all(kindId)) {
    if (!isRecord(row) || typeof row['body'] !== 'string' || typeof row['rid'] !== 'number') {
      continue
    }
    const body: unknown = JSON.parse(row['body'])
    if (!isRecord(body)) continue
    const scopes: readonly unknown[] = Array.isArray(body['scopes']) ? body['scopes'] : []
    out.push({
      rid: row['rid'],
      label: String(row['id']),
      body,
      scopes,
      viewerRow: viewerRowOf(scopes),
      admin: body['isAdmin'] === true,
    })
  }
  return out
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
  const usersKind = kindIdOf(db, 'local-auth', 'users')
  if (usersKind === undefined) return undefined
  const users = bodiesOf(db, usersKind).filter(
    (u) => !(hasGrantsRow(u.scopes) || (u.admin && u.scopes.length === 0)),
  )
  const tokens = TOKEN_KINDS.flatMap(({ owner, kind }) => {
    const kindId = kindIdOf(db, owner, kind)
    return kindId === undefined
      ? []
      : bodiesOf(db, kindId)
          .filter((t) => t.viewerRow !== null && !hasGrantsRow(t.scopes))
          .map((t) => ({ ...t, label: `${kind}/${t.label}` }))
  })
  const parents = parentsOf(db)
  const blind = [...users.filter((u) => !u.admin), ...tokens]
    .filter((p) => p.viewerRow !== null && needsMirror(p.viewerRow))
    .map((p) => p.label)
  if (blind.length > 0 && parents.size === 0) {
    throw new Error(
      `person access migration: the device mirror (${DEVICES_TABLE}) is unreadable or empty, so a block or allow list cannot be itemised for: ${blind.join(', ')}`,
    )
  }
  const write = db.prepare(
    'UPDATE records SET data = jsonb(?), rev = rev + 1, updated_at = ? WHERE rid = ?',
  )
  const now = Date.now()
  const report: string[] = []
  for (const user of users) {
    const viewerRow = user.admin ? null : user.viewerRow
    const result: Itemised =
      viewerRow === null ? { items: [], lost: [] } : itemsOf(viewerRow, parents)
    const next: readonly unknown[] = user.admin ? [] : [{ type: 'grants', items: result.items }]
    write.run(JSON.stringify({ ...user.body, scopes: next }), now, user.rid)
    const after = user.admin ? 'admin' : describeItems(result.items)
    const loss = viewerRow === null ? '' : describeLoss(viewerRow, result)
    report.push(`${user.label}: ${describeRow(user.viewerRow)} -> ${after}${loss}`)
  }
  const tokenReport: string[] = []
  for (const token of tokens) {
    if (token.viewerRow === null) continue
    const result = itemsOf(token.viewerRow, parents)
    const next = token.scopes.map((s) =>
      isRecord(s) && s['type'] === 'viewer' ? { type: 'grants', items: result.items } : s,
    )
    write.run(JSON.stringify({ ...token.body, scopes: next }), now, token.rid)
    const loss = describeLoss(token.viewerRow, result)
    tokenReport.push(
      `${token.label}: ${describeRow(token.viewerRow)} -> ${describeItems(result.items)}${loss}`,
    )
  }
  if (report.length === 0 && tokenReport.length === 0) return undefined
  return { users: report, tokens: tokenReport }
}

export const PERSON_ACCESS_GRANTS_MIGRATION: HubSqlMigration = {
  meta: META,
  run: (db) => migratePersonAccess(db),
}
