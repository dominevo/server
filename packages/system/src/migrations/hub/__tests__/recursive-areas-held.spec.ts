/**
 * Nothing is lost when a room, zone or label cannot become an area (planning#961): a dropped room
 * is not indexed, keeps its source and is pointed at by nothing; a device that points at an
 * unreadable room keeps its pointer; a body that throws midway rolls back and a rerun converts.
 */
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type MigrationWorld,
  makeMigrationWorld,
} from '../../../builtins/sqlite-storage/__tests__/support/migration-world.js'
import { RECORDS_SCHEMA_SQL } from '../../../builtins/sqlite-storage/records/records-sql.js'
import { RECURSIVE_AREAS_MIGRATION } from '../2026-12-06-recursive-areas.js'

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

const DEVICES = 'device-manager:devices'
const LONG_LABEL = 'L'.repeat(90)

function put(db: Database.Database, kindId: number, id: string, body: unknown): void {
  db.prepare('INSERT INTO records(kind_id, id, updated_at, data) VALUES (?, ?, 1, jsonb(?))').run(
    kindId,
    id,
    JSON.stringify(body),
  )
}

function legacy(db: Database.Database, key: string, value: unknown): void {
  db.prepare('INSERT INTO "addon-settings" (id, data) VALUES (?, ?)').run(
    `device-manager.${key}`,
    JSON.stringify({ addonId: 'device-manager', key, value }),
  )
}

function seedMinimal(db: Database.Database): void {
  db.exec(RECORDS_SCHEMA_SQL)
  const kind = db.prepare(
    `INSERT INTO _record_kinds(kind_id, owner, kind, database, manifest_hash, declaration, state)
     VALUES (?, ?, ?, 'settings', 'h', '{"class":"config","writeTrigger":"spec","retention":{"none":"spec"}}', 'declared')`,
  )
  kind.run(1, 'device-manager', 'rooms')
  kind.run(2, 'device-manager', 'zones')
  kind.run(3, 'local-auth', 'users')
  db.exec(`CREATE TABLE "addon-settings" (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL)`)
  db.exec(`CREATE TABLE "${DEVICES}" (id TEXT PRIMARY KEY NOT NULL, deviceId INTEGER NOT NULL,
    location TEXT, locationId TEXT, name TEXT)`)
}

async function worldWith(seedMore: (db: Database.Database) => void): Promise<MigrationWorld> {
  const world = await makeMigrationWorld({
    hubCatalogue: [RECURSIVE_AREAS_MIGRATION],
    seedBefore: (db) => {
      seedMinimal(db)
      seedMore(db)
    },
  })
  worlds.push(world)
  return world
}

function areaIds(w: MigrationWorld): string[] {
  return w.db
    .prepare(
      `SELECT r.id AS id FROM records r JOIN _record_kinds k ON k.kind_id = r.kind_id
       WHERE k.owner = 'device-manager' AND k.kind = 'areas'`,
    )
    .all()
    .map((row) => String(Reflect.get(row ?? {}, 'id')))
}

function bodyOf(w: MigrationWorld, id: string): Record<string, unknown> {
  const row = w.db.prepare('SELECT json(data) AS d FROM records WHERE id = ?').get(id)
  return JSON.parse(String(Reflect.get(row ?? {}, 'd')))
}

function deviceRow(w: MigrationWorld, id: string): Record<string, unknown> {
  const row = w.db.prepare(`SELECT * FROM "${DEVICES}" WHERE id = ?`).get(id)
  return typeof row === 'object' && row !== null ? { ...row } : {}
}

function legacyRowCount(w: MigrationWorld): number {
  return Number(
    Reflect.get(w.db.prepare('SELECT count(*) AS n FROM "addon-settings"').get() ?? {}, 'n'),
  )
}

async function planSummary(w: MigrationWorld): Promise<string> {
  const entry = (await w.engine.listLedger()).find((e) => e.id === RECURSIVE_AREAS_MIGRATION.meta.id)
  return JSON.stringify(entry?.planSummary)
}

describe('recursive areas migration: nothing is lost when a room cannot become an area', () => {
  it('a legacy label that is not a valid area is not indexed, nothing points at it, its source stays', async () => {
    const w = await worldWith((db) => {
      legacy(db, 'locations', [LONG_LABEL, 'Salotto'])
      db.exec(`INSERT INTO "${DEVICES}" VALUES ('1', 1, '${LONG_LABEL}', NULL, 'long label'),
        ('2', 2, 'Salotto', NULL, 'fine')`)
      put(db, 3, 'alice', {
        username: 'alice',
        scopes: [
          { type: 'device', access: ['view'], selector: { kind: 'locations', locations: [LONG_LABEL] } },
        ],
      })
    })
    const all = areaIds(w)
    expect(all).toHaveLength(1)
    const long = deviceRow(w, '1')
    expect(long['areaId']).toBeNull()
    expect(long['location']).toBe(LONG_LABEL)
    expect(deviceRow(w, '2')['areaId']).toBe(all[0])
    const grants = JSON.stringify(bodyOf(w, 'alice'))
    for (const id of all) expect(grants).not.toContain(id)
    expect(legacyRowCount(w)).toBeGreaterThan(0)
    expect(await planSummary(w)).toContain('left in place')
  })

  it('a device pointing at an unreadable room record keeps its pointer', async () => {
    const w = await worldWith((db) => {
      put(db, 1, 'room_broken', { name: '', colour: 'broken-marked' })
      db.exec(`INSERT INTO "${DEVICES}" VALUES ('1', 1, 'Broken', 'room_broken', 'points at it')`)
    })
    const row = deviceRow(w, '1')
    expect(row['locationId']).toBe('room_broken')
    expect(row['location']).toBe('Broken')
    expect(row['areaId']).toBeNull()
    expect(bodyOf(w, 'room_broken')['colour']).toBe('broken-marked')
    expect(await planSummary(w)).toContain('room_broken')
  })

  it('a body that throws midway rolls everything back, and a rerun converts everything', async () => {
    const w = await worldWith((db) => {
      put(db, 2, 'zone_a', { name: 'Alpha', icon: 'sun' })
      legacy(db, 'locations', ['Salotto'])
      db.exec(`INSERT INTO "${DEVICES}" VALUES ('1', 1, 'Salotto', NULL, 'd')`)
      db.exec(`CREATE TRIGGER boom BEFORE DELETE ON "addon-settings"
        BEGIN SELECT RAISE(ABORT, 'boom'); END`)
    })
    expect(areaIds(w)).toHaveLength(0)
    expect(deviceRow(w, '1')['areaId'] ?? null).toBeNull()
    expect(w.db.prepare("SELECT 1 FROM records WHERE id = 'zone_a'").get()).toBeDefined()
    expect(legacyRowCount(w)).toBe(1)
    const failed = (await w.engine.listLedger()).find(
      (e) => e.id === RECURSIVE_AREAS_MIGRATION.meta.id,
    )
    expect(failed?.status).not.toBe('applied')

    w.db.exec('DROP TRIGGER boom')
    await w.rerunHubCatalogue()
    expect(areaIds(w)).toHaveLength(2)
    expect(deviceRow(w, '1')['areaId']).not.toBeNull()
    expect(legacyRowCount(w)).toBe(0)
  })
})
