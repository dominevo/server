/**
 * Rooms, zones and location labels become recursive areas (planning#961), on REAL SQLite through the
 * real engine. Every source carries a marker the conversion must keep: a zone icon, a room colour
 * and description, a legacy-map description and zone, a device room, a device label, a grant and an
 * action target that name a room by label.
 */
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type MigrationWorld,
  makeMigrationWorld,
} from '../../../builtins/sqlite-storage/__tests__/support/migration-world.js'
import { RECORDS_SCHEMA_SQL } from '../../../builtins/sqlite-storage/records/records-sql.js'
import {
  migrateRecursiveAreas,
  RECURSIVE_AREAS_MIGRATION,
  UNMATCHED_AREA_PREFIX,
} from '../2026-12-06-recursive-areas.js'

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

const DEVICES = 'device-manager:devices'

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

function seed(db: Database.Database): void {
  db.exec(RECORDS_SCHEMA_SQL)
  const kind = db.prepare(
    `INSERT INTO _record_kinds(kind_id, owner, kind, database, manifest_hash, declaration, state)
     VALUES (?, ?, ?, 'settings', 'h', '{"class":"config","writeTrigger":"spec","retention":{"none":"spec"}}', 'declared')`,
  )
  kind.run(1, 'device-manager', 'rooms')
  kind.run(2, 'device-manager', 'zones')
  kind.run(3, 'local-auth', 'users')
  kind.run(4, 'core-blocks', 'automations')
  put(db, 2, 'zone_esterno', { name: 'Esterno', icon: 'sun' })
  put(db, 2, 'zone_cantina', { name: 'Cantina', icon: 'warehouse' })
  put(db, 1, 'room_giardino', {
    name: 'Giardino',
    zoneId: 'zone_esterno',
    description: 'garden-marked',
    colour: 'tag-b',
    order: 3,
    icon: 'sofa',
  })
  // A room named like a zone: names are unique across ALL areas now.
  put(db, 1, 'room_cantina', { name: 'cantina', colour: 'tag-c' })
  db.exec(`CREATE TABLE "addon-settings" (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL)`)
  legacy(db, 'locations', ['Soffitta'])
  legacy(db, 'locationDescriptions', { soffitta: 'attic-marked' })
  legacy(db, 'siteZones', { 'interno legacy': { label: 'Interno Legacy', icon: 'warehouse' } })
  legacy(db, 'locationZones', { soffitta: 'interno legacy' })
  legacy(db, 'nextDeviceId', 9) // a key the migration must leave alone
  db.exec(`
    CREATE TABLE "${DEVICES}" (id TEXT PRIMARY KEY NOT NULL, deviceId INTEGER NOT NULL,
      location TEXT, locationId TEXT, name TEXT);
    INSERT INTO "${DEVICES}" VALUES
      ('1', 1, NULL, 'room_giardino', 'A room id'),
      ('2', 2, 'GIARDINO ', NULL, 'B label only'),
      ('3', 3, 'Nowhere', NULL, 'C dangling label'),
      ('4', 4, NULL, NULL, 'D no location');
  `)
  put(db, 3, 'alice', {
    username: 'alice',
    marker: 'user-marked',
    scopes: [
      {
        type: 'device',
        access: ['view'],
        selector: { kind: 'locations', locations: ['Giardino', 'Nowhere'] },
      },
    ],
  })
  put(db, 4, 'auto1', {
    name: 'night lights',
    marker: 'auto-marked',
    steps: [{ target: { kind: 'domain', roomId: 'giardino', deviceType: 'camera' } }],
  })
}

async function migrated(): Promise<MigrationWorld> {
  const world = await makeMigrationWorld({
    hubCatalogue: [RECURSIVE_AREAS_MIGRATION],
    seedBefore: seed,
  })
  worlds.push(world)
  return world
}

function areas(w: MigrationWorld): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>()
  for (const row of w.db
    .prepare(
      `SELECT r.id AS id, json(r.data) AS body FROM records r JOIN _record_kinds k ON k.kind_id = r.kind_id
       WHERE k.owner = 'device-manager' AND k.kind = 'areas'`,
    )
    .all()) {
    if (typeof row !== 'object' || row === null) continue
    out.set(String(Reflect.get(row, 'id')), JSON.parse(String(Reflect.get(row, 'body'))))
  }
  return out
}

function body(w: MigrationWorld, id: string): Record<string, unknown> {
  const row = w.db.prepare('SELECT json(data) AS d FROM records WHERE id = ?').get(id)
  return JSON.parse(String(Reflect.get(row ?? {}, 'd')))
}

function areaOf(w: MigrationWorld, deviceId: string): unknown {
  return Reflect.get(
    w.db.prepare(`SELECT areaId FROM "${DEVICES}" WHERE id = ?`).get(deviceId) ?? {},
    'areaId',
  )
}

async function noteOf(w: MigrationWorld): Promise<string> {
  const entry = (await w.engine.listLedger()).find((e) => e.id === RECURSIVE_AREAS_MIGRATION.meta.id)
  return JSON.stringify(entry?.planSummary)
}

describe('recursive areas migration', () => {
  it('turns a zone into a root area with the same id and keeps its icon', async () => {
    const a = areas(await migrated())
    expect(a.get('zone_esterno')).toMatchObject({ name: 'Esterno', icon: 'sun', parentId: null })
  })

  it('turns a room into a child of its zone with the same id and keeps every field', async () => {
    const a = areas(await migrated())
    expect(a.get('room_giardino')).toMatchObject({
      name: 'Giardino',
      parentId: 'zone_esterno',
      description: 'garden-marked',
      colour: 'tag-b',
      order: 3,
      icon: 'sofa',
    })
  })

  it('renames a room that shares a zone name, naming both ids in the note', async () => {
    const w = await migrated()
    const a = areas(w)
    expect(a.get('zone_cantina')?.['name']).toBe('Cantina')
    expect(a.get('room_cantina')).toMatchObject({ name: 'cantina (Cantina)', colour: 'tag-c' })
    const note = await noteOf(w)
    expect(note).toContain('room_cantina')
    expect(note).toContain('zone_cantina')
  })

  it('folds the legacy maps first: a label-only room keeps its description and zone', async () => {
    const a = areas(await migrated())
    const zone = [...a.entries()].find(([, v]) => v['name'] === 'Interno Legacy')
    expect(zone?.[1]).toMatchObject({ icon: 'warehouse', parentId: null })
    const attic = [...a.values()].find((v) => v['name'] === 'Soffitta')
    expect(attic).toMatchObject({ description: 'attic-marked', parentId: zone?.[0] })
  })

  it('assigns devices from the room id, or from a label folded by entityNameKey', async () => {
    const w = await migrated()
    expect(areaOf(w, '1')).toBe('room_giardino')
    expect(areaOf(w, '2')).toBe('room_giardino')
  })

  it('leaves a dangling or empty device unassigned and names the dangling label', async () => {
    const w = await migrated()
    expect(areaOf(w, '3')).toBeNull()
    expect(areaOf(w, '4')).toBeNull()
    expect(await noteOf(w)).toContain('Nowhere')
  })

  it('rewrites a locations grant to area ids; a dangling label selects nothing and is named', async () => {
    const w = await migrated()
    const user = body(w, 'alice')
    expect(user['marker']).toBe('user-marked')
    expect(user['scopes']).toEqual([
      {
        type: 'device',
        access: ['view'],
        selector: { kind: 'areas', areas: ['room_giardino', `${UNMATCHED_AREA_PREFIX}Nowhere`] },
      },
    ])
    expect(JSON.stringify(w.lines.filter((l) => l.level === 'error'))).toContain('Nowhere')
  })

  it('rewrites an action target roomId label to areaId and keeps the rest of the record', async () => {
    const w = await migrated()
    expect(body(w, 'auto1')).toEqual({
      name: 'night lights',
      marker: 'auto-marked',
      steps: [{ target: { kind: 'domain', areaId: 'room_giardino', deviceType: 'camera' } }],
    })
  })

  it('deletes the rooms, zones and legacy map rows, and leaves other addon keys', async () => {
    const w = await migrated()
    const left = w.db.prepare('SELECT COUNT(*) AS n FROM records WHERE kind_id IN (1, 2)').get()
    expect(Reflect.get(left ?? {}, 'n')).toBe(0)
    expect(w.db.prepare('SELECT id FROM "addon-settings" ORDER BY id').all()).toEqual([
      { id: 'device-manager.nextDeviceId' },
    ])
  })

  it('declares the areas kind the way the engine does', async () => {
    const w = await migrated()
    const row = w.db
      .prepare(`SELECT state FROM _record_kinds WHERE owner = 'device-manager' AND kind = 'areas'`)
      .get()
    expect(Reflect.get(row ?? {}, 'state')).toBe('declared')
  })

  it('is idempotent: a second run writes nothing', async () => {
    const w = await migrated()
    const snapshot = (): string =>
      JSON.stringify([
        w.db.prepare('SELECT rid, rev FROM records ORDER BY rid').all(),
        w.db.prepare(`SELECT * FROM "${DEVICES}" ORDER BY id`).all(),
      ])
    const before = snapshot()
    expect(migrateRecursiveAreas(w.db)).toBeUndefined()
    expect(snapshot()).toBe(before)
  })

  it('applies cleanly on a hub with no rooms, zones, devices or legacy maps', async () => {
    const w = await makeMigrationWorld({
      hubCatalogue: [RECURSIVE_AREAS_MIGRATION],
      seedBefore: (db) => db.exec(RECORDS_SCHEMA_SQL),
    })
    worlds.push(w)
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === RECURSIVE_AREAS_MIGRATION.meta.id,
    )
    expect(entry?.status).toBe('applied')
    expect(areas(w).size).toBe(0)
  })
})
