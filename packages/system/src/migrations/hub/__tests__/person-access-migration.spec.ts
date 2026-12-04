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
  { id: 'D', isAdmin: false, scopes: [viewer('*', [9], [])] },
  { id: 'E', isAdmin: false, scopes: [viewer([7], [9], [])] },
  {
    id: 'NONE',
    isAdmin: false,
    scopes: [{ type: 'category', target: 'device', access: ['view'] }],
  },
]

const TOKEN_KIND = `INSERT INTO _record_kinds(kind_id, owner, kind, database, manifest_hash, declaration, state)
     VALUES (2, 'local-auth', 'oauth-sessions', 'settings', 'h', '{"class":"ledger","writeTrigger":"spec","retention":{"none":"spec"}}', 'declared')`

function seedWith(mirror: boolean): (db: Database.Database) => void {
  return (db) => seed(db, mirror)
}

function seed(db: Database.Database, mirror = true): void {
  db.exec(RECORDS_SCHEMA_SQL)
  db.exec(
    `CREATE TABLE "device-manager:devices" (id TEXT PRIMARY KEY NOT NULL, deviceId INTEGER NOT NULL, parentDeviceId INTEGER)`,
  )
  const dev = db.prepare('INSERT INTO "device-manager:devices" VALUES (?, ?, ?)')
  if (mirror) {
    dev.run('d1', 1, null)
    dev.run('d7', 7, null)
    dev.run('d9', 9, 7)
    dev.run('d10', 10, 7)
  }
  db.exec(TOKEN_KIND)
  const token = db.prepare(
    `INSERT INTO records(kind_id, id, updated_at, data) VALUES (2, ?, 1, jsonb(?))`,
  )
  token.run('T1', JSON.stringify({ userId: 'D', scopes: [viewer('*', [9], ['media'])], tag: 't1' }))
  db.prepare(
    `INSERT INTO _record_kinds(kind_id, owner, kind, database, manifest_hash, declaration, state)
     VALUES (3, 'core-auth', 'credential-tokens', 'settings', 'h', '{"class":"config","writeTrigger":"spec","retention":{"none":"spec"}}', 'declared')`,
  ).run()
  db.prepare(
    `INSERT INTO records(kind_id, id, updated_at, data) VALUES (3, 'M1', 1, jsonb(?))`,
  ).run(JSON.stringify({ subjectId: 'A', scopes: [viewer([7], [9], [])] }))
  token.run(
    'T2',
    JSON.stringify({
      userId: 'A',
      scopes: [{ type: 'category', target: 'device', access: ['view'] }],
    }),
  )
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
const feat = (featureId: string) => ({ kind: 'feature', featureId, effect: 'grant' })

async function migrated(mirror = true): Promise<MigrationWorld> {
  const world = await makeMigrationWorld({
    hubCatalogue: [PERSON_ACCESS_GRANTS_MIGRATION],
    seedBefore: seedWith(mirror),
  })
  worlds.push(world)
  return world
}

describe('person access migration', () => {
  it('allow * with nothing blocked becomes all-devices, and a feature becomes its feature grant', async () => {
    const w = await migrated()
    expect(userOf(w, 'A')['scopes']).toEqual(grants(ALL, feat('media.library')))
  })

  it('allow * minus a block becomes the root devices outside the block and its subtree; each of the four features becomes its own feature grant', async () => {
    const w = await migrated()
    expect(userOf(w, 'B')['scopes']).toEqual(
      grants(
        dev(1),
        feat('analytics.faces'),
        feat('analytics.plates'),
        feat('analytics.retrain'),
        feat('analytics.scenes'),
      ),
    )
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

  it('a blocked CHILD is never covered: its parent is not granted, its siblings are', async () => {
    const w = await migrated()
    // 9 is a child of root 7: 7 would cover 9, so 7 is replaced by its clean child 10.
    expect(userOf(w, 'D')['scopes']).toEqual(grants(dev(1), dev(10)))
  })

  it('the same through an allow list: the allowed parent of a blocked child is itemised', async () => {
    const w = await migrated()
    expect(userOf(w, 'E')['scopes']).toEqual(grants(dev(10)))
  })

  it('the note names the device that lost direct coverage and says the block became a snapshot', async () => {
    const w = await migrated()
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === PERSON_ACCESS_GRANTS_MIGRATION.meta.id,
    )
    const report = JSON.stringify(entry?.planSummary)
    expect(report).toContain('no longer directly covered (ancestor of a blocked device): 7')
    expect(report).toContain('block list is now a fixed snapshot')
  })

  it('fails loudly, and changes nothing, when a block or allow list needs a device mirror that is empty', async () => {
    const w = await migrated(false)
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === PERSON_ACCESS_GRANTS_MIGRATION.meta.id,
    )
    expect(entry?.status).toBe('failed')
    expect(JSON.stringify(userOf(w, 'B')['scopes'])).toContain('viewer')
  })

  it('a minted-token row holding a viewer row is converted with the same mapping', async () => {
    const w = await migrated()
    const read = (id: string): Record<string, unknown> => {
      const row = w.db
        .prepare(`SELECT json(data) AS data FROM records WHERE kind_id = 2 AND id = ?`)
        .get(id)
      return JSON.parse(String(Reflect.get(row ?? {}, 'data')))
    }
    expect(read('T1')['scopes']).toEqual(grants(dev(1), dev(10), feat('media.library')))
    expect(read('T1')['tag']).toBe('t1')
    const minted = w.db
      .prepare(`SELECT json(data) AS data FROM records WHERE kind_id = 3 AND id = 'M1'`)
      .get()
    expect(JSON.parse(String(Reflect.get(minted ?? {}, 'data')))['scopes']).toEqual(grants(dev(10)))
    expect(read('T2')['scopes']).toEqual([{ type: 'category', target: 'device', access: ['view'] }])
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
