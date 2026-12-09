/**
 * The retired per-user `allowedDevices` / `allowedProviders` fields become grant items, once
 * (planning#1067). The scope model (D921, D1130) is the only access model: the API enforces it
 * and the notification centre asks the hub for it, so nothing reads the legacy fields any more.
 *
 *   - a non-admin that holds no device grant (no scopes, or a grants row without a `device` /
 *     `all-devices` item) gets a `device` item for every device the legacy map names:
 *     `{ addon: '*' }` -> every device of that addon, `{ addon: [stableId…] }` -> those devices;
 *     a stable id with no device row is named in the note and granted nothing;
 *   - a non-admin that already holds a device grant keeps it as it is (the scopes decided every
 *     API call already); the legacy map is only dropped, and the note says so;
 *   - `allowedProviders` was never enforced anywhere: it is dropped, and the note names a
 *     restricted list so the operator sees what the field said;
 *   - an admin only loses the two fields.
 *
 * Both keys are deleted from every user body, which is what makes a second run a no-op. Every
 * other field of the body survives (it is read whole and written whole). A user that needs the
 * device table while it is unreadable or empty FAILS the migration: it throws, the engine
 * records it failed, nothing is written and the next boot retries.
 */
import type { GrantItem, MigrationMeta } from '@dominevo/types'
import type {
  HubSqlMigration,
  MigrationDatabase,
  MigrationNote,
} from '../../builtins/sqlite-storage/migrations/migration-types.js'
import { PERSON_ACCESS_GRANTS_MIGRATION_ID } from './2026-12-04-person-access-grants.js'

export const RETIRE_ALLOWED_DEVICES_MIGRATION_ID = 'hub/2026-12-09-retire-allowed-devices'

const META: MigrationMeta = {
  id: RETIRE_ALLOWED_DEVICES_MIGRATION_ID,
  owner: 'hub',
  level: 'hub-store',
  seq: 17,
  dependsOn: [PERSON_ACCESS_GRANTS_MIGRATION_ID],
  store: 'settings',
  scope: 'cluster',
  onFailure: 'tolerate',
  bodyKind: 'sql',
  description: 'Replace each user allowedDevices / allowedProviders with grant items',
  fixtureMark: 'marker',
}

const DEVICES_TABLE = 'device-manager:devices'

interface DeviceRow {
  readonly deviceId: number
  readonly addonId: string
  readonly stableId: string
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function strings(v: unknown): readonly string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []
}

function deviceRows(db: MigrationDatabase): readonly DeviceRow[] {
  const exists = db
    .prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?')
    .get('table', DEVICES_TABLE)
  if (exists === undefined) return []
  const out: DeviceRow[] = []
  for (const row of db
    .prepare(`SELECT deviceId, addonId, stableId FROM "${DEVICES_TABLE}"`)
    .all()) {
    if (!isRecord(row)) continue
    const { deviceId, addonId, stableId } = row
    if (
      typeof deviceId === 'number' &&
      typeof addonId === 'string' &&
      typeof stableId === 'string'
    ) {
      out.push({ deviceId, addonId, stableId })
    }
  }
  return out
}

/** Whether the grants row of `scopes` already admits devices (`all-devices` or a `device` item). */
function hasDeviceGrant(scopes: readonly unknown[]): boolean {
  return scopes.some(
    (s) =>
      isRecord(s) &&
      s['type'] === 'grants' &&
      Array.isArray(s['items']) &&
      s['items'].some(
        (i) => isRecord(i) && (i['kind'] === 'device' || i['kind'] === 'all-devices'),
      ),
  )
}

interface Resolved {
  readonly ids: readonly number[]
  readonly unresolved: readonly string[]
  /** `{addon: '*'}` entries: no addon-wide grant item exists, so each froze at today's devices. */
  readonly frozen: readonly string[]
}

/** The device ids a legacy `allowedDevices` map names, and the entries that name none. */
function resolveLegacy(legacy: Record<string, unknown>, rows: readonly DeviceRow[]): Resolved {
  const ids = new Set<number>()
  const unresolved: string[] = []
  const frozen: string[] = []
  for (const [addonId, grant] of Object.entries(legacy)) {
    if (grant === '*') {
      let count = 0
      for (const row of rows) {
        if (row.addonId !== addonId) continue
        ids.add(row.deviceId)
        count++
      }
      frozen.push(
        `wildcard for ${addonId} frozen at ${count} devices; later devices need a new grant`,
      )
      continue
    }
    for (const stableId of strings(grant)) {
      const row = rows.find((r) => r.addonId === addonId && r.stableId === stableId)
      if (row === undefined) unresolved.push(`${addonId}/${stableId}`)
      else ids.add(row.deviceId)
    }
  }
  return { ids: [...ids].sort((a, b) => a - b), unresolved, frozen }
}

function withDeviceItems(scopes: readonly unknown[], ids: readonly number[]): readonly unknown[] {
  const items: readonly GrantItem[] = ids.map(
    (deviceId): GrantItem => ({ kind: 'device', deviceId }),
  )
  const at = scopes.findIndex((s) => isRecord(s) && s['type'] === 'grants')
  if (at < 0) return [...scopes, { type: 'grants', items }]
  return scopes.map((s, i) => {
    if (i !== at || !isRecord(s)) return s
    const kept: readonly unknown[] = Array.isArray(s['items']) ? s['items'] : []
    return { ...s, items: [...items, ...kept] }
  })
}

function legacyOf(body: Record<string, unknown>): Record<string, unknown> {
  const devices = body['allowedDevices']
  return isRecord(devices) ? devices : {}
}

function describeProviders(body: Record<string, unknown>): string {
  const providers = body['allowedProviders']
  return Array.isArray(providers) && providers.length > 0
    ? ` [allowedProviders ${JSON.stringify(providers)} was never enforced and is dropped]`
    : ''
}

export function retireAllowedDevices(db: MigrationDatabase): MigrationNote | undefined {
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

  const pending: { rid: number; id: string; body: Record<string, unknown> }[] = []
  for (const row of db
    .prepare('SELECT rid, id, json(data) AS body FROM records WHERE kind_id = ?')
    .all(kindId)) {
    if (!isRecord(row) || typeof row['body'] !== 'string' || typeof row['rid'] !== 'number')
      continue
    const body: unknown = JSON.parse(row['body'])
    if (!isRecord(body)) continue
    if (!('allowedDevices' in body) && !('allowedProviders' in body)) continue
    pending.push({ rid: row['rid'], id: String(row['id']), body })
  }
  if (pending.length === 0) return undefined

  const rows = deviceRows(db)
  const blind = pending
    .filter((u) => {
      const scopes = Array.isArray(u.body['scopes']) ? u.body['scopes'] : []
      return (
        u.body['isAdmin'] !== true &&
        Object.keys(legacyOf(u.body)).length > 0 &&
        !hasDeviceGrant(scopes)
      )
    })
    .map((u) => u.id)
  if (blind.length > 0 && rows.length === 0) {
    throw new Error(
      `retire allowedDevices migration: the device table (${DEVICES_TABLE}) is unreadable or empty, so the legacy device lists cannot be converted for: ${blind.join(', ')}`,
    )
  }

  const write = db.prepare(
    'UPDATE records SET data = jsonb(?), rev = rev + 1, updated_at = ? WHERE rid = ?',
  )
  const now = Date.now()
  const report: string[] = []
  for (const user of pending) {
    const { allowedDevices: _devices, allowedProviders: _providers, ...rest } = user.body
    const legacy = legacyOf(user.body)
    const legacyText = JSON.stringify(legacy)
    const scopes: readonly unknown[] = Array.isArray(rest['scopes']) ? rest['scopes'] : []
    const providers = describeProviders(user.body)
    if (user.body['isAdmin'] === true || Object.keys(legacy).length === 0) {
      write.run(JSON.stringify(rest), now, user.rid)
      report.push(`${user.id}: fields dropped${providers}`)
      continue
    }
    if (hasDeviceGrant(scopes)) {
      write.run(JSON.stringify(rest), now, user.rid)
      report.push(
        `${user.id}: allowedDevices ${legacyText} dropped, keeps its own device grants [the map's devices were NOT added: the existing scopes decide; a device only the map allowed needs a new grant]${providers}`,
      )
      continue
    }
    const resolved = resolveLegacy(legacy, rows)
    write.run(
      JSON.stringify({ ...rest, scopes: withDeviceItems(scopes, resolved.ids) }),
      now,
      user.rid,
    )
    const granted =
      resolved.ids.length === 0 ? 'no devices' : resolved.ids.map((i) => `device ${i}`).join(', ')
    const lost =
      resolved.unresolved.length === 0 ? '' : ` [unresolved ${resolved.unresolved.join(', ')}]`
    const frozen = resolved.frozen.length === 0 ? '' : ` [${resolved.frozen.join('; ')}]`
    report.push(
      `${user.id}: allowedDevices ${legacyText} -> ${granted}${lost}${frozen}${providers}`,
    )
  }
  return { users: report }
}

export const RETIRE_ALLOWED_DEVICES_MIGRATION: HubSqlMigration = {
  meta: META,
  run: (db) => retireAllowedDevices(db),
}
