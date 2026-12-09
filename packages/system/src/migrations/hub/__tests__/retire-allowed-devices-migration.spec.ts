/**
 * The retired per-user `allowedDevices` / `allowedProviders` fields become grant items, once
 * (planning#1067), on REAL SQLite through the real engine. Devices: two cameras of `cams`
 * (cam-1 = 1, cam-2 = 2), one of `other` (3).
 *
 *   - `{ cams: '*' }`        -> a device item per camera of `cams`;
 *   - `{ cams: ['cam-1'] }`  -> that one device;
 *   - an unresolvable stable id is named in the note, never granted;
 *   - a user that already holds a device grant keeps it, the legacy fields are only dropped;
 *   - an admin only loses the fields; every other field of the body survives (marker).
 *
 * Disarm: delete the `delete` of the two keys, and the idempotence row (and the "fields gone"
 * rows) fail; drop the `hasDeviceGrant` guard and the "keeps its own grant" row fails.
 */
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type MigrationWorld,
  makeMigrationWorld,
} from '../../../builtins/sqlite-storage/__tests__/support/migration-world.js'
import { RECORDS_SCHEMA_SQL } from '../../../builtins/sqlite-storage/records/records-sql.js'
import { PERSON_ACCESS_GRANTS_MIGRATION } from '../2026-12-04-person-access-grants.js'
import { RETIRE_ALLOWED_DEVICES_MIGRATION } from '../2026-12-09-retire-allowed-devices.js'

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

interface Seeded {
  readonly id: string
  readonly isAdmin: boolean
  readonly allowedProviders?: unknown
  readonly allowedDevices?: unknown
  readonly scopes: readonly unknown[]
}

const grants = (...items: unknown[]) => [{ type: 'grants', items }]
const dev = (deviceId: number) => ({ kind: 'device', deviceId })

const USERS: readonly Seeded[] = [
  { id: 'ALL', isAdmin: false, allowedProviders: '*', allowedDevices: { cams: '*' }, scopes: [] },
  {
    id: 'ONE',
    isAdmin: false,
    allowedProviders: '*',
    allowedDevices: { cams: ['cam-1'], other: ['ghost'] },
    scopes: grants(),
  },
  {
    id: 'OWN',
    isAdmin: false,
    allowedProviders: '*',
    allowedDevices: { cams: '*' },
    scopes: grants(dev(3), { kind: 'feature', featureId: 'media.library', effect: 'grant' }),
  },
  { id: 'NOTHING', isAdmin: false, allowedProviders: '*', allowedDevices: {}, scopes: grants() },
  { id: 'ADMIN', isAdmin: true, allowedProviders: '*', allowedDevices: { cams: '*' }, scopes: [] },
  { id: 'CLEAN', isAdmin: false, scopes: grants(dev(1)) },
]

function seed(db: Database.Database): void {
  db.exec(RECORDS_SCHEMA_SQL)
  db.exec(
    `CREATE TABLE "device-manager:devices" (id TEXT PRIMARY KEY NOT NULL, deviceId INTEGER NOT NULL, addonId TEXT NOT NULL, stableId TEXT NOT NULL, parentDeviceId INTEGER)`,
  )
  const row = db.prepare('INSERT INTO "device-manager:devices" VALUES (?, ?, ?, ?, NULL)')
  row.run('d1', 1, 'cams', 'cam-1')
  row.run('d2', 2, 'cams', 'cam-2')
  row.run('d3', 3, 'other', 'thing')
  db.prepare(
    `INSERT INTO _record_kinds(kind_id, owner, kind, database, manifest_hash, declaration, state)
     VALUES (1, 'local-auth', 'users', 'settings', 'h', '{"class":"config","writeTrigger":"spec","retention":{"none":"spec"}}', 'declared')`,
  ).run()
  const put = db.prepare(
    `INSERT INTO records(kind_id, id, updated_at, data) VALUES (1, ?, 1, jsonb(?))`,
  )
  for (const u of USERS) {
    put.run(u.id, JSON.stringify({ username: u.id, ...u, marker: `m-${u.id}` }))
  }
}

function userOf(world: MigrationWorld, id: string): Record<string, unknown> {
  const row = world.db
    .prepare(`SELECT json(data) AS data FROM records WHERE kind_id = 1 AND id = ?`)
    .get(id)
  return JSON.parse(String(Reflect.get(row ?? {}, 'data')))
}

async function migrated(withDevices = true): Promise<MigrationWorld> {
  const world = await makeMigrationWorld({
    hubCatalogue: [PERSON_ACCESS_GRANTS_MIGRATION, RETIRE_ALLOWED_DEVICES_MIGRATION],
    seedBefore: (db) => {
      seed(db)
      if (!withDevices) db.exec('DELETE FROM "device-manager:devices"')
    },
  })
  worlds.push(world)
  return world
}

describe('retire allowedDevices migration', () => {
  it('an addon wildcard becomes a device item per device of that addon', async () => {
    const w = await migrated()
    expect(userOf(w, 'ALL')['scopes']).toEqual(grants(dev(1), dev(2)))
  })

  it('a stable-id list becomes those devices; an unresolvable id is dropped', async () => {
    const w = await migrated()
    expect(userOf(w, 'ONE')['scopes']).toEqual(grants(dev(1)))
  })

  it('a user that already holds a device grant keeps its own grant untouched', async () => {
    const w = await migrated()
    expect(userOf(w, 'OWN')['scopes']).toEqual(
      grants(dev(3), { kind: 'feature', featureId: 'media.library', effect: 'grant' }),
    )
  })

  it('an admin and a user with nothing legacy are unchanged but for the dropped fields', async () => {
    const w = await migrated()
    expect(userOf(w, 'ADMIN')['scopes']).toEqual([])
    expect(userOf(w, 'NOTHING')['scopes']).toEqual(grants())
    expect(userOf(w, 'CLEAN')['scopes']).toEqual(grants(dev(1)))
  })

  it('both retired fields are gone from every user and every other field survives', async () => {
    const w = await migrated()
    for (const u of USERS) {
      const body = userOf(w, u.id)
      expect(body).not.toHaveProperty('allowedDevices')
      expect(body).not.toHaveProperty('allowedProviders')
      expect(body['marker']).toBe(`m-${u.id}`)
    }
  })

  it('converts once: the body run again (ledger row cleared) rewrites nothing', async () => {
    const w = await migrated()
    const before = USERS.map((u) => JSON.stringify(userOf(w, u.id)))
    const rev = w.db.prepare(`SELECT SUM(rev) AS r FROM records WHERE kind_id = 1`).get()
    w.db
      .prepare('DELETE FROM _migrations WHERE id = ?')
      .run(RETIRE_ALLOWED_DEVICES_MIGRATION.meta.id)
    await w.rerunHubCatalogue()
    expect(USERS.map((u) => JSON.stringify(userOf(w, u.id)))).toEqual(before)
    expect(w.db.prepare(`SELECT SUM(rev) AS r FROM records WHERE kind_id = 1`).get()).toEqual(rev)
  })

  it('names each converted user, and what was dropped, in the ledger note', async () => {
    const w = await migrated()
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === RETIRE_ALLOWED_DEVICES_MIGRATION.meta.id,
    )
    expect(entry?.status).toBe('applied')
    const report = JSON.stringify(entry?.planSummary)
    expect(report).toContain('ALL: allowedDevices')
    expect(report).toContain('-> device 1, device 2')
    expect(report).toContain('unresolved other/ghost')
    expect(report).toContain('keeps its own device grants')
    expect(report).toContain(
      'wildcard for cams frozen at 2 devices; later devices need a new grant',
    )
    expect(report).toContain("the map's devices were NOT added")
  })

  it('fails loudly, and changes nothing, when a device list needs a device mirror that is empty', async () => {
    const w = await migrated(false)
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === RETIRE_ALLOWED_DEVICES_MIGRATION.meta.id,
    )
    expect(entry?.status).toBe('failed')
    expect(userOf(w, 'ALL')).toHaveProperty('allowedDevices')
  })
})
