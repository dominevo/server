/**
 * The one-shot move from the D921 viewer row to grant items (planning#857 P2a, D1130), on REAL
 * SQLite through the real engine: devices 1, 7, 9 (a child of 7), and 12 added after the
 * migration; user A (every device, nothing blocked), B (every device but 7), C (a list minus a
 * block), an admin and a non-admin with no viewer row. A marker field on every user survives.
 */
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type MigrationWorld,
  makeMigrationWorld,
} from '../../../builtins/sqlite-storage/__tests__/support/migration-world.js'
import { RECORDS_SCHEMA_SQL } from '../../../builtins/sqlite-storage/records/records-sql.js'
import { PERSON_ACCESS_GRANTS_MIGRATION } from '../2026-12-04-person-access-grants.js'

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

interface Seeded {
  readonly id: string
  readonly isAdmin: boolean
  readonly scopes: readonly unknown[]
}

const viewer = (allow: '*' | number[], block: number[], features: string[]) => ({
  type: 'viewer',
  allow,
  block,
  features,
})

const USERS: readonly Seeded[] = [
  { id: 'A', isAdmin: false, scopes: [viewer('*', [], ['media'])] },
  {
    id: 'B',
    isAdmin: false,
    scopes: [viewer('*', [7], ['face-assignment', 'plate-assignment', 'retrain', 'scenes'])],
  },
  { id: 'C', isAdmin: false, scopes: [viewer([1, 7], [1], [])] },
  { id: 'ADMIN', isAdmin: true, scopes: [viewer('*', [], [])] },
  {
    id: 'NONE',
    isAdmin: false,
    scopes: [{ type: 'category', target: 'device', access: ['view'] }],
  },
]

function seed(db: Database.Database): void {
  db.exec(RECORDS_SCHEMA_SQL)
  db.exec(
    `CREATE TABLE "device-manager:devices" (id TEXT PRIMARY KEY NOT NULL, deviceId INTEGER NOT NULL, parentDeviceId INTEGER)`,
  )
  const dev = db.prepare('INSERT INTO "device-manager:devices" VALUES (?, ?, ?)')
  dev.run('d1', 1, null)
  dev.run('d7', 7, null)
  dev.run('d9', 9, 7)
  db.prepare(
    `INSERT INTO _record_kinds(kind_id, owner, kind, database, manifest_hash, declaration, state)
     VALUES (1, 'local-auth', 'users', 'settings', 'h', '{"class":"config","writeTrigger":"spec","retention":{"none":"spec"}}', 'declared')`,
  ).run()
  const put = db.prepare(
    `INSERT INTO records(kind_id, id, updated_at, data) VALUES (1, ?, 1, jsonb(?))`,
  )
  for (const u of USERS) {
    put.run(
      u.id,
      JSON.stringify({ username: u.id, isAdmin: u.isAdmin, scopes: u.scopes, marker: `m-${u.id}` }),
    )
  }
}

function userOf(world: MigrationWorld, id: string): Record<string, unknown> {
  const row = world.db
    .prepare(`SELECT json(data) AS data FROM records WHERE kind_id = 1 AND id = ?`)
    .get(id)
  if (typeof row !== 'object' || row === null) throw new Error(`no user ${id}`)
  const parsed: unknown = JSON.parse(String(Reflect.get(row, 'data')))
  if (typeof parsed !== 'object' || parsed === null) throw new Error('bad row')
  return Object.fromEntries(Object.entries(parsed))
}

const grants = (...items: unknown[]) => [{ type: 'grants', items }]
const ALL = { kind: 'all-devices' }
const dev = (deviceId: number) => ({ kind: 'device', deviceId })
const app = (addonId: string) => ({ kind: 'app', addonId })

async function migrated(): Promise<MigrationWorld> {
  const world = await makeMigrationWorld({
    hubCatalogue: [PERSON_ACCESS_GRANTS_MIGRATION],
    seedBefore: seed,
  })
  worlds.push(world)
  return world
}

describe('person access migration', () => {
  it('allow * with nothing blocked becomes all-devices, and a feature becomes its addon app item', async () => {
    const w = await migrated()
    expect(userOf(w, 'A')['scopes']).toEqual(grants(ALL, app('media-library')))
  })

  it('allow * minus a block becomes the root devices outside the block and its subtree; the four features collapse into one app item', async () => {
    const w = await migrated()
    expect(userOf(w, 'B')['scopes']).toEqual(grants(dev(1), app('pipeline-analytics')))
  })

  it('an allow list minus its block becomes device items for the difference', async () => {
    const w = await migrated()
    expect(userOf(w, 'C')['scopes']).toEqual(grants(dev(7)))
  })

  it('an admin keeps isAdmin and loses every scope row; a non-admin with no viewer row gets an empty grant list', async () => {
    const w = await migrated()
    expect(userOf(w, 'ADMIN')['scopes']).toEqual([])
    expect(userOf(w, 'ADMIN')['isAdmin']).toBe(true)
    expect(userOf(w, 'NONE')['scopes']).toEqual(grants())
  })

  it('a field the migration does not know about survives on every user', async () => {
    const w = await migrated()
    for (const u of USERS) expect(userOf(w, u.id)['marker']).toBe(`m-${u.id}`)
  })

  it('a device added later is reached by all-devices only, never by a snapshot of the old fleet', async () => {
    const w = await migrated()
    w.db.prepare('INSERT INTO "device-manager:devices" VALUES (?, ?, ?)').run('d12', 12, null)
    const items = (id: string) => JSON.stringify(userOf(w, id)['scopes'])
    expect(items('A')).toContain('all-devices')
    expect(items('B')).not.toContain('"deviceId":12')
  })

  it('is idempotent: the body run again (ledger row cleared) rewrites nothing', async () => {
    const w = await migrated()
    const before = USERS.map((u) => JSON.stringify(userOf(w, u.id)))
    const rev = w.db.prepare(`SELECT SUM(rev) AS r FROM records WHERE kind_id = 1`).get()
    w.db.prepare('DELETE FROM _migrations WHERE id = ?').run(PERSON_ACCESS_GRANTS_MIGRATION.meta.id)
    await w.rerunHubCatalogue()
    expect(USERS.map((u) => JSON.stringify(userOf(w, u.id)))).toEqual(before)
    expect(w.db.prepare(`SELECT SUM(rev) AS r FROM records WHERE kind_id = 1`).get()).toEqual(rev)
  })

  it('reports each user before and after in the ledger note', async () => {
    const w = await migrated()
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === PERSON_ACCESS_GRANTS_MIGRATION.meta.id,
    )
    expect(entry?.status).toBe('applied')
    const report = JSON.stringify(entry?.planSummary)
    expect(report).toContain('"B')
    expect(report).toContain('viewer allow * block 7')
  })
})
