/**
 * The per-addon app grant becomes feature grants (planning#921), once, for every stored user
 * and every minted token that already holds a grants row.
 *
 * The person-access migration ran on hubs BEFORE the app grant was removed, so stored rows hold
 * `{ kind: 'app', addonId }` items that `GrantItemSchema` no longer parses (the read path drops
 * them). This body reads the RAW stored rows, never a parsed view, and rewrites each such item:
 *
 *   - `pipeline-analytics` -> grant `analytics.faces`, `.plates`, `.scenes`, `.retrain`;
 *   - `media-library`      -> grant `media.library` and grant `app:media`;
 *   - any other addon      -> dropped, and named in the note with the owner id.
 *
 * Device and feature items are untouched, a feature already present is not duplicated, every
 * other field of the row survives. A row with no `app` item is not written, so a second run
 * rewrites nothing.
 */
import type { MigrationMeta } from '@dominevo/types'
import type {
  HubSqlMigration,
  MigrationDatabase,
  MigrationNote,
} from '../../builtins/sqlite-storage/migrations/migration-types.js'

export const FEATURE_GRANTS_MIGRATION_ID = 'hub/2026-12-05-feature-grants'

const META: MigrationMeta = {
  id: FEATURE_GRANTS_MIGRATION_ID,
  owner: 'hub',
  level: 'hub-store',
  seq: 13,
  dependsOn: [],
  store: 'settings',
  scope: 'cluster',
  onFailure: 'tolerate',
  bodyKind: 'sql',
  description: 'Replace each stored app grant item with the feature grants it stood for',
  fixtureMark: 'marker',
}

const FEATURES_OF_APP: Readonly<Record<string, readonly string[]>> = {
  'pipeline-analytics': [
    'analytics.faces',
    'analytics.plates',
    'analytics.scenes',
    'analytics.retrain',
  ],
  'media-library': ['media.library', 'app:media'],
}

const KINDS: readonly { readonly owner: string; readonly kind: string }[] = [
  { owner: 'local-auth', kind: 'users' },
  { owner: 'core-auth', kind: 'credential-tokens' },
  { owner: 'local-auth', kind: 'oauth-sessions' },
]

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function grantFeature(featureId: string): Record<string, unknown> {
  return { kind: 'feature', featureId, effect: 'grant' }
}

function hasFeatureGrant(items: readonly unknown[], featureId: string): boolean {
  return items.some(
    (i) =>
      isRecord(i) &&
      i['kind'] === 'feature' &&
      i['featureId'] === featureId &&
      i['effect'] === 'grant',
  )
}

interface Converted {
  readonly items: readonly unknown[]
  readonly dropped: readonly string[]
}

function convertItems(items: readonly unknown[]): Converted | null {
  if (!items.some((i) => isRecord(i) && i['kind'] === 'app')) return null
  const out: unknown[] = items.filter((i) => !(isRecord(i) && i['kind'] === 'app'))
  const dropped: string[] = []
  for (const item of items) {
    if (!isRecord(item) || item['kind'] !== 'app') continue
    const addonId = String(item['addonId'])
    const features = FEATURES_OF_APP[addonId]
    if (features === undefined) {
      dropped.push(addonId)
      continue
    }
    for (const featureId of features) {
      if (!hasFeatureGrant(out, featureId)) out.push(grantFeature(featureId))
    }
  }
  return { items: out, dropped }
}

function kindIdOf(db: MigrationDatabase, owner: string, kind: string): number | undefined {
  const found = db
    .prepare('SELECT kind_id FROM _record_kinds WHERE owner = ? AND kind = ?')
    .get(owner, kind)
  const kindId = isRecord(found) ? found['kind_id'] : undefined
  return typeof kindId === 'number' ? kindId : undefined
}

export function migrateFeatureGrants(db: MigrationDatabase): MigrationNote | undefined {
  const hasTables =
    db
      .prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?')
      .get('table', 'records') !== undefined &&
    db
      .prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?')
      .get('table', '_record_kinds') !== undefined
  if (!hasTables) return undefined
  const write = db.prepare(
    'UPDATE records SET data = jsonb(?), rev = rev + 1, updated_at = ? WHERE rid = ?',
  )
  const now = Date.now()
  const converted: string[] = []
  const dropped: string[] = []
  for (const { owner, kind } of KINDS) {
    const kindId = kindIdOf(db, owner, kind)
    if (kindId === undefined) continue
    for (const row of db
      .prepare('SELECT rid, id, json(data) AS body FROM records WHERE kind_id = ?')
      .all(kindId)) {
      if (!isRecord(row) || typeof row['body'] !== 'string' || typeof row['rid'] !== 'number') {
        continue
      }
      const body: unknown = JSON.parse(row['body'])
      if (!isRecord(body) || !Array.isArray(body['scopes'])) continue
      const label = `${kind}/${String(row['id'])}`
      let changed = false
      const scopes: unknown[] = body['scopes'].map((s: unknown) => {
        if (!isRecord(s) || s['type'] !== 'grants' || !Array.isArray(s['items'])) return s
        const result = convertItems(s['items'])
        if (result === null) return s
        changed = true
        for (const addonId of result.dropped) dropped.push(`${label}: dropped app ${addonId}`)
        return { ...s, items: result.items }
      })
      if (!changed) continue
      write.run(JSON.stringify({ ...body, scopes }), now, row['rid'])
      converted.push(label)
    }
  }
  if (converted.length === 0) return undefined
  return { converted, dropped }
}

export const FEATURE_GRANTS_MIGRATION: HubSqlMigration = {
  meta: META,
  run: (db) => migrateFeatureGrants(db),
}
