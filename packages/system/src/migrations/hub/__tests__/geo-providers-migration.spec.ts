/**
 * The geocoder and map tile settings leave the orchestrator for their providers (planning#1383),
 * on REAL SQLite through the real engine. A marker value travels with each; a stored blank
 * geocoder address stays blank (address lookup stays OFF); an existing target is not overwritten.
 *
 * Disarm: replace `value` with a default in the insert and the marker rows fail; skip the `remove`
 * and the "source rows gone" and idempotence rows fail; treat a blank as absent and the blank=off
 * row fails.
 */
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type MigrationWorld,
  makeMigrationWorld,
} from '../../../builtins/sqlite-storage/__tests__/support/migration-world.js'
import { PERSON_ACCESS_GRANTS_MIGRATION } from '../2026-12-04-person-access-grants.js'
import { GEO_PROVIDERS_MIGRATION } from '../2026-12-20-geo-providers.js'
import { RETIRE_ALLOWED_DEVICES_MIGRATION } from '../2026-12-09-retire-allowed-devices.js'

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

function put(db: Database.Database, addonId: string, key: string, value: unknown): void {
  db.prepare('INSERT INTO "addon-settings" (id, data) VALUES (?, ?)').run(
    `${addonId}.${key}`,
    JSON.stringify({ addonId, key, value }),
  )
}

function valueOf(db: Database.Database, id: string): unknown {
  const row = db.prepare('SELECT data FROM "addon-settings" WHERE id = ?').get(id)
  if (typeof row !== 'object' || row === null || !('data' in row) || typeof row.data !== 'string') {
    return undefined
  }
  const parsed: unknown = JSON.parse(row.data)
  return typeof parsed === 'object' && parsed !== null && 'value' in parsed ? parsed.value : undefined
}

async function migrated(seed: (db: Database.Database) => void): Promise<MigrationWorld> {
  const world = await makeMigrationWorld({
    hubCatalogue: [PERSON_ACCESS_GRANTS_MIGRATION, RETIRE_ALLOWED_DEVICES_MIGRATION, GEO_PROVIDERS_MIGRATION],
    seedBefore: (db) => {
      db.exec('CREATE TABLE IF NOT EXISTS "addon-settings" (id TEXT PRIMARY KEY, data TEXT NOT NULL)')
      seed(db)
    },
  })
  worlds.push(world)
  return world
}

const PO = 'pipeline-orchestrator'

describe('geo providers migration', () => {
  it('carries each value to its provider and removes the orchestrator rows', async () => {
    const w = await migrated((db) => {
      put(db, PO, 'geocoderUrl', 'https://geo.marker.example/search')
      put(db, PO, 'mapTileUrl', 'https://tiles.marker.example/{z}/{x}/{y}.png')
      put(db, PO, 'mapAttribution', 'marker attribution')
      put(db, PO, 'someOtherSetting', 'untouched-marker')
    })
    expect(valueOf(w.db, 'geocoder.url')).toBe('https://geo.marker.example/search')
    expect(valueOf(w.db, 'map-provider.tileUrl')).toBe('https://tiles.marker.example/{z}/{x}/{y}.png')
    expect(valueOf(w.db, 'map-provider.attribution')).toBe('marker attribution')
    expect(valueOf(w.db, `${PO}.geocoderUrl`)).toBeUndefined()
    expect(valueOf(w.db, `${PO}.mapTileUrl`)).toBeUndefined()
    expect(valueOf(w.db, `${PO}.mapAttribution`)).toBeUndefined()
    expect(valueOf(w.db, `${PO}.someOtherSetting`)).toBe('untouched-marker')
  })

  it('keeps a blank geocoder address blank, so lookup stays off', async () => {
    const w = await migrated((db) => put(db, PO, 'geocoderUrl', ''))
    expect(valueOf(w.db, 'geocoder.url')).toBe('')
    expect(valueOf(w.db, `${PO}.geocoderUrl`)).toBeUndefined()
  })

  it('never overwrites a value the new provider already holds', async () => {
    const w = await migrated((db) => {
      put(db, PO, 'geocoderUrl', 'https://old.example/search')
      put(db, 'geocoder', 'url', 'https://new.example/search')
    })
    expect(valueOf(w.db, 'geocoder.url')).toBe('https://new.example/search')
    expect(valueOf(w.db, `${PO}.geocoderUrl`)).toBeUndefined()
  })

  it('writes nothing for a setting that was never stored', async () => {
    const w = await migrated((db) => put(db, PO, 'mapAttribution', 'only-this'))
    expect(valueOf(w.db, 'geocoder.url')).toBeUndefined()
    expect(valueOf(w.db, 'map-provider.tileUrl')).toBeUndefined()
    expect(valueOf(w.db, 'map-provider.attribution')).toBe('only-this')
  })

  it('is a no-op the second time', async () => {
    const w = await migrated((db) => {
      put(db, PO, 'geocoderUrl', 'https://geo.marker.example/search')
    })
    // A source row that appears after the first boot is not touched by a second boot.
    put(w.db, PO, 'mapAttribution', 'late-marker')
    await w.rerunHubCatalogue()
    expect(valueOf(w.db, 'geocoder.url')).toBe('https://geo.marker.example/search')
    expect(valueOf(w.db, `${PO}.mapAttribution`)).toBe('late-marker')
    expect(valueOf(w.db, 'map-provider.attribution')).toBeUndefined()
  })
})
