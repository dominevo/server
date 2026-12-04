/**
 * The one-shot move from stored `app` grant items to feature grants (planning#921), on REAL SQLite
 * through the real engine. A marker field on every row survives.
 */
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type MigrationWorld,
  makeMigrationWorld,
} from '../../../builtins/sqlite-storage/__tests__/support/migration-world.js'
import { RECORDS_SCHEMA_SQL } from '../../../builtins/sqlite-storage/records/records-sql.js'
import { FEATURE_GRANTS_MIGRATION } from '../2026-12-05-feature-grants.js'

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

const grants = (...items: unknown[]) => [{ type: 'grants', items }]
const dev = (deviceId: number) => ({ kind: 'device', deviceId })
const feat = (featureId: string) => ({ kind: 'feature', featureId, effect: 'grant' })
const app = (addonId: string) => ({ kind: 'app', addonId })

const KIND_SQL = (id: number, owner: string, kind: string) =>
  `INSERT INTO _record_kinds(kind_id, owner, kind, database, manifest_hash, declaration, state)
   VALUES (${id}, '${owner}', '${kind}', 'settings', 'h', '{"class":"config","writeTrigger":"spec","retention":{"none":"spec"}}', 'declared')`

function seed(db: Database.Database): void {
  db.exec(RECORDS_SCHEMA_SQL)
  db.exec(KIND_SQL(1, 'local-auth', 'users'))
  db.exec(KIND_SQL(2, 'core-auth', 'credential-tokens'))
  db.exec(KIND_SQL(3, 'local-auth', 'oauth-sessions'))
  const put = db.prepare(
    `INSERT INTO records(kind_id, id, updated_at, data) VALUES (?, ?, 1, jsonb(?))`,
  )
  const row = (isAdmin: boolean, scopes: unknown[], marker: string) =>
    JSON.stringify({ isAdmin, scopes, marker })
  put.run(1, 'U', row(false, grants(dev(42), app('pipeline-analytics')), 'm-U'))
  put.run(1, 'M', row(false, grants(app('media-library'), feat('media.library')), 'm-M'))
  put.run(1, 'X', row(false, grants(dev(5), app('weird-addon')), 'm-X'))
  put.run(1, 'ADMIN', row(true, [], 'm-ADMIN'))
  put.run(2, 'T', row(false, grants(app('pipeline-analytics')), 'm-T'))
  put.run(3, 'S', row(false, grants(dev(7), app('media-library')), 'm-S'))
  put.run(1, 'Y', row(false, grants(app('ghost-a'), app('ghost-b')), 'm-Y'))
  put.run(1, 'Z', row(false, grants({ kind: 'app' }), 'm-Z'))
}

function read(w: MigrationWorld, kindId: number, id: string): Record<string, unknown> {
  const r = w.db
    .prepare(`SELECT json(data) AS data FROM records WHERE kind_id = ? AND id = ?`)
    .get(kindId, id)
  return JSON.parse(String(Reflect.get(r ?? {}, 'data')))
}

async function migrated(): Promise<MigrationWorld> {
  const world = await makeMigrationWorld({
    hubCatalogue: [FEATURE_GRANTS_MIGRATION],
    seedBefore: seed,
  })
  worlds.push(world)
  return world
}

describe('feature grants migration', () => {
  it('pipeline-analytics becomes the four analytics grants and the device survives', async () => {
    const w = await migrated()
    expect(read(w, 1, 'U')['scopes']).toEqual(
      grants(
        dev(42),
        feat('analytics.faces'),
        feat('analytics.plates'),
        feat('analytics.scenes'),
        feat('analytics.retrain'),
      ),
    )
    expect(read(w, 1, 'U')['marker']).toBe('m-U')
  })

  it('media-library becomes media.library and app:media, without duplicating an existing grant', async () => {
    const w = await migrated()
    expect(read(w, 1, 'M')['scopes']).toEqual(grants(feat('media.library'), feat('app:media')))
  })

  it('an unknown addon is dropped and named in the note with the owner', async () => {
    const w = await migrated()
    expect(read(w, 1, 'X')['scopes']).toEqual(grants(dev(5)))
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === FEATURE_GRANTS_MIGRATION.meta.id,
    )
    expect(entry?.status).toBe('applied')
    expect(JSON.stringify(entry?.planSummary)).toContain('users/X: dropped app weird-addon')
  })

  it('a token row with an app item is converted', async () => {
    const w = await migrated()
    expect(read(w, 2, 'T')['scopes']).toEqual(
      grants(
        feat('analytics.faces'),
        feat('analytics.plates'),
        feat('analytics.scenes'),
        feat('analytics.retrain'),
      ),
    )
    expect(read(w, 2, 'T')['marker']).toBe('m-T')
  })

  it('leaves an admin row untouched', async () => {
    const w = await migrated()
    expect(read(w, 1, 'ADMIN')).toEqual({ isAdmin: true, scopes: [], marker: 'm-ADMIN' })
  })

  it('is idempotent: run again (ledger row cleared) rewrites nothing', async () => {
    const w = await migrated()
    const rev = () => w.db.prepare(`SELECT SUM(rev) AS r FROM records`).get()
    const before = rev()
    w.db.prepare('DELETE FROM _migrations WHERE id = ?').run(FEATURE_GRANTS_MIGRATION.meta.id)
    await w.rerunHubCatalogue()
    expect(rev()).toEqual(before)
  })

  it('an oauth-sessions row with an app item is converted', async () => {
    const w = await migrated()
    expect(read(w, 3, 'S')['scopes']).toEqual(
      grants(dev(7), feat('media.library'), feat('app:media')),
    )
    expect(read(w, 3, 'S')['marker']).toBe('m-S')
  })

  it('a row holding only unknown apps ends as an empty grants list, and the note names the drops', async () => {
    const w = await migrated()
    expect(read(w, 1, 'Y')['scopes']).toEqual(grants())
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === FEATURE_GRANTS_MIGRATION.meta.id,
    )
    const note = JSON.stringify(entry?.planSummary)
    expect(note).toContain('users/Y: dropped app ghost-a')
    expect(note).toContain('users/Y: dropped app ghost-b')
  })

  it('an app item with no addonId is dropped and named', async () => {
    const w = await migrated()
    expect(read(w, 1, 'Z')['scopes']).toEqual(grants())
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === FEATURE_GRANTS_MIGRATION.meta.id,
    )
    expect(JSON.stringify(entry?.planSummary)).toContain('users/Z: dropped app')
  })
})
