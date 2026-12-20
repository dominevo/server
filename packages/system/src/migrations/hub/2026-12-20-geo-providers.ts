/**
 * The address lookup and the map tiles leave the orchestrator's place settings (planning#1383).
 * Two system singletons own them now: `geocoder` (its service address) and `map-provider` (the
 * tile address and the credit line). The three cluster settings of the orchestrator move, once:
 *
 *   pipeline-orchestrator.geocoderUrl     -> geocoder.url
 *   pipeline-orchestrator.mapTileUrl      -> map-provider.tileUrl
 *   pipeline-orchestrator.mapAttribution  -> map-provider.attribution
 *
 * A stored BLANK is a decision and travels as a blank: a blank geocoder address means address
 * lookup is off, so an operator who switched it off stays off. A target that already holds a row
 * is never overwritten (the new provider's own value wins). The source rows are deleted, which is
 * what makes a second run a no-op; a value that is not a string is dropped with its row.
 */
import type { MigrationMeta } from '@dominevo/types'
import type {
  HubSqlMigration,
  MigrationDatabase,
  MigrationNote,
} from '../../builtins/sqlite-storage/migrations/migration-types.js'
import { RETIRE_ALLOWED_DEVICES_MIGRATION_ID } from './2026-12-09-retire-allowed-devices.js'

export const GEO_PROVIDERS_MIGRATION_ID = 'hub/2026-12-20-geo-providers'

const META: MigrationMeta = {
  id: GEO_PROVIDERS_MIGRATION_ID,
  owner: 'hub',
  level: 'hub-store',
  seq: 18,
  dependsOn: [RETIRE_ALLOWED_DEVICES_MIGRATION_ID],
  store: 'settings',
  scope: 'cluster',
  onFailure: 'tolerate',
  bodyKind: 'sql',
  description: 'Move the geocoder and map tile settings from the orchestrator to their providers',
  fixtureMark: 'marker',
}

const TABLE = 'addon-settings'
const SOURCE_ADDON = 'pipeline-orchestrator'

interface Move {
  readonly from: string
  readonly toAddon: string
  readonly toKey: string
}

const MOVES: readonly Move[] = [
  { from: 'geocoderUrl', toAddon: 'geocoder', toKey: 'url' },
  { from: 'mapTileUrl', toAddon: 'map-provider', toKey: 'tileUrl' },
  { from: 'mapAttribution', toAddon: 'map-provider', toKey: 'attribution' },
]

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function moveGeoProviders(db: MigrationDatabase): MigrationNote | undefined {
  const exists = db
    .prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?')
    .get('table', TABLE)
  if (exists === undefined) return undefined
  const read = db.prepare(`SELECT data FROM "${TABLE}" WHERE id = ?`)
  const insert = db.prepare(`INSERT INTO "${TABLE}" (id, data) VALUES (?, ?)`)
  const remove = db.prepare(`DELETE FROM "${TABLE}" WHERE id = ?`)
  const report: string[] = []
  for (const move of MOVES) {
    const sourceId = `${SOURCE_ADDON}.${move.from}`
    const row = read.get(sourceId)
    if (!isRecord(row) || typeof row['data'] !== 'string') continue
    const wrapper: unknown = JSON.parse(row['data'])
    const value = isRecord(wrapper) ? wrapper['value'] : undefined
    const targetId = `${move.toAddon}.${move.toKey}`
    if (typeof value !== 'string') {
      report.push(`${sourceId}: not a text value, dropped`)
    } else if (read.get(targetId) !== undefined) {
      report.push(`${sourceId}: ${targetId} already set, kept`)
    } else {
      insert.run(targetId, JSON.stringify({ addonId: move.toAddon, key: move.toKey, value }))
      report.push(`${sourceId} -> ${targetId}${value === '' ? ' (blank: off / default)' : ''}`)
    }
    remove.run(sourceId)
  }
  return report.length === 0 ? undefined : { settings: report }
}

export const GEO_PROVIDERS_MIGRATION: HubSqlMigration = {
  meta: META,
  run: (db) => moveGeoProviders(db),
}
