/**
 * The one-shot that gives every ownerless notification target the break-glass admin as owner
 * (planning#946), on REAL SQLite through the real engine. Each target carries a marker field and a
 * secret marker; both must survive the in-place rewrite.
 */
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type MigrationWorld,
  makeMigrationWorld,
} from '../../../builtins/sqlite-storage/__tests__/support/migration-world.js'
import { RECORDS_SCHEMA_SQL } from '../../../builtins/sqlite-storage/records/records-sql.js'
import {
  BREAK_GLASS_ADMIN_MIGRATION,
  BREAK_GLASS_ADMIN_MIGRATION_ID,
} from '../2026-12-05-break-glass-admin.js'
import {
  migrateNotificationTargetOwner,
  NOTIFICATION_TARGET_OWNER_MIGRATION,
} from '../2026-12-05-notification-target-owner.js'

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

interface SeededTarget {
  readonly id: string
  readonly kindId: 2 | 3 | 4
  readonly owner?: string
}

const TARGETS: readonly SeededTarget[] = [
  { id: 'legacy-ntfy', kindId: 2 },
  { id: 'legacy-group', kindId: 3 },
  { id: 'alices', kindId: 2, owner: 'ALICE' },
  { id: 'not-a-target', kindId: 4 },
]

function seed(
  users: readonly { id: string; breakGlass: boolean }[],
): (db: Database.Database) => void {
  return (db) => {
    db.exec(RECORDS_SCHEMA_SQL)
    const kind = db.prepare(
      `INSERT INTO _record_kinds(kind_id, owner, kind, database, manifest_hash, declaration, state)
       VALUES (?, ?, ?, 'settings', 'h', '{"class":"config","writeTrigger":"spec","retention":{"none":"spec"}}', 'declared')`,
    )
    kind.run(1, 'local-auth', 'users')
    kind.run(2, 'notifiers', 'notify-ntfy')
    kind.run(3, 'core-notifier', 'notify-group')
    kind.run(4, 'notifiers', 'something-else')
    const put = db.prepare(
      `INSERT INTO records(kind_id, id, updated_at, data) VALUES (?, ?, 1, jsonb(?))`,
    )
    for (const u of users) {
      put.run(
        1,
        u.id,
        JSON.stringify({
          username: u.id,
          isAdmin: true,
          breakGlass: u.breakGlass,
        }),
      )
    }
    for (const t of TARGETS) {
      put.run(
        t.kindId,
        t.id,
        JSON.stringify({
          name: t.id,
          enabled: true,
          topic: `topic-${t.id}`,
          token: `secret://notifiers/${t.id}/token`,
          marker: `m-${t.id}`,
          ...(t.owner === undefined ? {} : { ownerUserId: t.owner }),
        }),
      )
    }
  }
}

function targetOf(world: MigrationWorld, id: string): Record<string, unknown> {
  const row = world.db.prepare(`SELECT json(data) AS data FROM records WHERE id = ?`).get(id)
  return JSON.parse(String(Reflect.get(row ?? {}, 'data')))
}

async function migrated(
  users: readonly { id: string; breakGlass: boolean }[] = [
    { id: 'ROOT', breakGlass: true },
    { id: 'OTHER', breakGlass: false },
  ],
): Promise<MigrationWorld> {
  const world = await makeMigrationWorld({
    hubCatalogue: [BREAK_GLASS_ADMIN_MIGRATION, NOTIFICATION_TARGET_OWNER_MIGRATION],
    seedBefore: seed(users),
  })
  worlds.push(world)
  return world
}

describe('notification target owner migration', () => {
  it('assigns ownerless targets of every notify- kind to the break-glass admin', async () => {
    const w = await migrated()
    expect(targetOf(w, 'legacy-ntfy')['ownerUserId']).toBe('ROOT')
    expect(targetOf(w, 'legacy-group')['ownerUserId']).toBe('ROOT')
  })

  it('keeps every other field of the target (config, secret marker, marker field)', async () => {
    const w = await migrated()
    expect(targetOf(w, 'legacy-ntfy')).toMatchObject({
      name: 'legacy-ntfy',
      enabled: true,
      topic: 'topic-legacy-ntfy',
      token: 'secret://notifiers/legacy-ntfy/token',
      marker: 'm-legacy-ntfy',
    })
  })

  it('never overrides an existing owner and never touches another record kind', async () => {
    const w = await migrated()
    expect(targetOf(w, 'alices')['ownerUserId']).toBe('ALICE')
    expect(targetOf(w, 'not-a-target')['ownerUserId']).toBeUndefined()
  })

  it('names every assigned target in the ledger note', async () => {
    const w = await migrated()
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === NOTIFICATION_TARGET_OWNER_MIGRATION.meta.id,
    )
    const summary = JSON.stringify(entry?.planSummary)
    expect(summary).toContain('notifiers/notify-ntfy/legacy-ntfy')
    expect(summary).toContain('core-notifier/notify-group/legacy-group')
    expect(summary).not.toContain('alices')
  })

  it('is idempotent: a second run rewrites nothing', async () => {
    const w = await migrated()
    const snapshot = (): string =>
      JSON.stringify(w.db.prepare('SELECT rid, rev FROM records ORDER BY rid').all())
    const before = snapshot()
    expect(migrateNotificationTargetOwner(w.db)).toBeUndefined()
    expect(snapshot()).toBe(before)
  })

  it('with no break-glass admin writes nothing and logs it at ERROR, naming each target', async () => {
    const w = await migrated([{ id: 'ROOT', breakGlass: false }])
    expect(targetOf(w, 'legacy-ntfy')['ownerUserId']).toBeUndefined()
    const entry = (await w.engine.listLedger()).find(
      (e) => e.id === NOTIFICATION_TARGET_OWNER_MIGRATION.meta.id,
    )
    expect(JSON.stringify(entry?.planSummary)).toContain('no break-glass admin')
    const errors = w.lines.filter((l) => l.level === 'error')
    expect(JSON.stringify(errors)).toContain('notifiers/notify-ntfy/legacy-ntfy')
    expect(JSON.stringify(errors)).toContain('core-notifier/notify-group/legacy-group')
  })

  it('does NOT rerun: an admin that appears later does not get the targets', async () => {
    const w = await migrated([{ id: 'ROOT', breakGlass: false }])
    w.db
      .prepare(
        `UPDATE records SET data = jsonb_set(data, '$.breakGlass', json('true')) WHERE kind_id = 1`,
      )
      .run()
    await w.rerunHubCatalogue()
    expect(targetOf(w, 'legacy-ntfy')['ownerUserId']).toBeUndefined()
  })

  it('runs after the break-glass migration, by declaration', () => {
    expect(NOTIFICATION_TARGET_OWNER_MIGRATION.meta.dependsOn).toContain(
      BREAK_GLASS_ADMIN_MIGRATION_ID,
    )
  })
})
