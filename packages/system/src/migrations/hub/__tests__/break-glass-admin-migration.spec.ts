/**
 * The one-shot that makes the stored user the P3 shape and marks the oldest admin break-glass
 * (planning#857), on REAL SQLite through the real engine. Every user carries a marker field and a
 * password hash; both must survive the in-place rewrite (a copy that dropped a field would pass a
 * test that only looked at `breakGlass`).
 *
 * Users: `NEW` (admin, created last), `OLD` (admin, created first, row inserted LAST so row order
 * and age disagree), `MID` (admin, middle age), `VIEW` (non-admin, oldest of all), `PASSLESS`
 * (admin without a hash, created before everyone).
 */
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type MigrationWorld,
  makeMigrationWorld,
} from '../../../builtins/sqlite-storage/__tests__/support/migration-world.js'
import { RECORDS_SCHEMA_SQL } from '../../../builtins/sqlite-storage/records/records-sql.js'
import {
  migrateBreakGlassAdmin,
  BREAK_GLASS_ADMIN_MIGRATION,
} from '../2026-12-05-break-glass-admin.js'

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

interface Seeded {
  readonly id: string
  readonly isAdmin: boolean
  readonly createdAt: number
  readonly passwordHash: string | null
  readonly extra?: Record<string, unknown>
}

const BASE: readonly Seeded[] = [
  { id: 'NEW', isAdmin: true, createdAt: 3000, passwordHash: 'h-new' },
  { id: 'MID', isAdmin: true, createdAt: 2000, passwordHash: 'h-mid' },
  { id: 'VIEW', isAdmin: false, createdAt: 50, passwordHash: 'h-view' },
  { id: 'PASSLESS', isAdmin: true, createdAt: 10, passwordHash: null },
  { id: 'OLD', isAdmin: true, createdAt: 1000, passwordHash: 'h-old' },
]

function seedWith(users: readonly Seeded[]): (db: Database.Database) => void {
  return (db) => {
    db.exec(RECORDS_SCHEMA_SQL)
    db.prepare(
      `INSERT INTO _record_kinds(kind_id, owner, kind, database, manifest_hash, declaration, state)
       VALUES (1, 'local-auth', 'users', 'settings', 'h', '{"class":"config","writeTrigger":"spec","retention":{"none":"spec"}}', 'declared')`,
    ).run()
    const put = db.prepare(
      `INSERT INTO records(kind_id, id, updated_at, data) VALUES (1, ?, 1, jsonb(?))`,
    )
    for (const u of users) {
      put.run(
        u.id,
        JSON.stringify({
          username: u.id.toLowerCase(),
          passwordHash: u.passwordHash,
          isAdmin: u.isAdmin,
          scopes: [],
          createdAt: u.createdAt,
          updatedAt: u.createdAt,
          marker: `m-${u.id}`,
          ...u.extra,
        }),
      )
    }
  }
}

function userOf(world: MigrationWorld, id: string): Record<string, unknown> {
  const row = world.db
    .prepare(`SELECT json(data) AS data FROM records WHERE kind_id = 1 AND id = ?`)
    .get(id)
  return JSON.parse(String(Reflect.get(row ?? {}, 'data')))
}

async function migrated(users: readonly Seeded[] = BASE): Promise<MigrationWorld> {
  const world = await makeMigrationWorld({
    hubCatalogue: [BREAK_GLASS_ADMIN_MIGRATION],
    seedBefore: seedWith(users),
  })
  worlds.push(world)
  return world
}

describe('break-glass admin migration', () => {
  it('marks the OLDEST admin that can sign in with a password, and nobody else', async () => {
    const w = await migrated()
    expect(userOf(w, 'OLD')['breakGlass']).toBe(true)
    for (const id of ['NEW', 'MID', 'VIEW', 'PASSLESS']) {
      expect(userOf(w, id)['breakGlass']).toBe(false)
    }
  })

  it('keeps every other field through the in-place rewrite: marker, hash, scopes, dates', async () => {
    const w = await migrated()
    for (const u of BASE) {
      const row = userOf(w, u.id)
      expect(row['marker']).toBe(`m-${u.id}`)
      expect(row['passwordHash']).toBe(u.passwordHash)
      expect(row['isAdmin']).toBe(u.isAdmin)
      expect(row['createdAt']).toBe(u.createdAt)
      expect(row['scopes']).toEqual([])
      expect(row['username']).toBe(u.id.toLowerCase())
    }
  })

  it('adds the new fields with their defaults to every user, and keeps a value already there', async () => {
    const w = await migrated([
      ...BASE,
      {
        id: 'KEPT',
        isAdmin: false,
        createdAt: 5,
        passwordHash: 'h-kept',
        extra: { email: 'k@example.com', displayName: 'Kay', disabled: true },
      },
    ])
    expect(userOf(w, 'NEW')).toMatchObject({
      email: null,
      displayName: null,
      disabled: false,
    })
    expect(userOf(w, 'KEPT')).toMatchObject({
      email: 'k@example.com',
      displayName: 'Kay',
      disabled: true,
      breakGlass: false,
    })
  })

  it('leaves an existing break-glass admin alone: nobody else is marked', async () => {
    const w = await migrated(
      BASE.map((u) => (u.id === 'NEW' ? { ...u, extra: { breakGlass: true } } : u)),
    )
    expect(userOf(w, 'NEW')['breakGlass']).toBe(true)
    expect(userOf(w, 'OLD')['breakGlass']).toBe(false)
  })

  it('marks nobody, and says so, when no admin has a password', async () => {
    const w = await migrated([
      { id: 'A', isAdmin: true, createdAt: 1, passwordHash: null },
      { id: 'V', isAdmin: false, createdAt: 2, passwordHash: 'h' },
    ])
    expect(userOf(w, 'A')['breakGlass']).toBe(false)
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === BREAK_GLASS_ADMIN_MIGRATION.meta.id,
    )
    expect(JSON.stringify(entry?.planSummary)).toContain('nobody was marked break-glass')
  })

  it('is idempotent: a second run rewrites nothing', async () => {
    const w = await migrated()
    const before = JSON.stringify(
      w.db.prepare('SELECT rid, rev FROM records WHERE kind_id = 1 ORDER BY rid').all(),
    )
    expect(migrateBreakGlassAdmin(w.db)).toBeUndefined()
    const after = JSON.stringify(
      w.db.prepare('SELECT rid, rev FROM records WHERE kind_id = 1 ORDER BY rid').all(),
    )
    expect(after).toBe(before)
  })

  it('does nothing on a hub with no users kind', async () => {
    const world = await makeMigrationWorld({
      hubCatalogue: [BREAK_GLASS_ADMIN_MIGRATION],
      seedBefore: (db) => db.exec(RECORDS_SCHEMA_SQL),
    })
    worlds.push(world)
    const entry = (await world.engine.listLedger()).find(
      (e) => e.id === BREAK_GLASS_ADMIN_MIGRATION.meta.id,
    )
    expect(entry?.status).toBe('applied')
  })
})
