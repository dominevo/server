/**
 * The one-shot that converts every stored widget design to v2 (planning#1399), on REAL SQLite
 * through the real engine: the shared library rows and the per-user `viewer.widgets` preference.
 * Each template carries marker fields (id, name, label, unit, slot, author) that must survive.
 *
 * Disarm: make the body return before the rewrite and every converted-shape spec fails; drop the
 * `WidgetDesignSchema` skip and the idempotency spec fails; keep an unconvertible design and the
 * dropped specs fail.
 */
import { WidgetDesignSchema } from '@dominevo/types'
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type MigrationWorld,
  makeMigrationWorld,
} from '../../../builtins/sqlite-storage/__tests__/support/migration-world.js'
import { RECORDS_SCHEMA_SQL } from '../../../builtins/sqlite-storage/records/records-sql.js'
import {
  WIDGET_DESIGN_V2_MIGRATION,
  migrateWidgetDesignV2,
} from '../2026-12-20-widget-design-v2.js'

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

const base = {
  version: 1,
  name: 'mk-name',
  families: ['small', 'medium', 'accessoryCircular', 'accessoryRectangular', 'accessoryInline'],
  tap: 'open-app',
}
const one = { key: 'k1', deviceId: 41, path: 'state', label: 'mk-label' }

const V1: Readonly<Record<string, object>> = {
  'device-state': {
    ...base,
    id: 'ds',
    template: 'device-state',
    bindings: [one],
  },
  value: {
    ...base,
    id: 'va',
    template: 'value',
    bindings: [one],
    format: { unit: 'mk-unit', precision: 1 },
  },
  gauge: {
    ...base,
    id: 'ga',
    template: 'gauge',
    bindings: [one],
    range: {
      min: { kind: 'fixed', value: 0 },
      max: { kind: 'fixed', value: 9 },
    },
  },
  'camera-snapshot': {
    ...base,
    id: 'ca',
    families: ['small', 'medium'],
    template: 'camera-snapshot',
    bindings: [{ key: 'cam', deviceId: 3, path: 'x' }],
  },
  multi: {
    ...base,
    id: 'mu',
    template: 'multi',
    bindings: [one, { key: 'k2', deviceId: 42, path: 'level' }],
  },
}
const BROKEN = { ...base, id: 'broken', template: 'value', bindings: [] }

const KINDS = `INSERT INTO _record_kinds(kind_id, owner, kind, database, manifest_hash, declaration, state)
  VALUES (?, ?, ?, 'settings', 'h', '{"class":"config","writeTrigger":"spec","retention":{"none":"spec"}}', 'declared')`

function seed(db: Database.Database): void {
  db.exec(RECORDS_SCHEMA_SQL)
  const kind = db.prepare(KINDS)
  kind.run(1, 'device-tiles', 'widget-library')
  kind.run(2, 'local-auth', 'user-preferences')
  const put = db.prepare(
    `INSERT INTO records(kind_id, id, updated_at, data) VALUES (?, ?, 1, jsonb(?))`,
  )
  for (const [name, design] of Object.entries(V1)) {
    put.run(
      1,
      `lib-${name}`,
      JSON.stringify({
        id: `lib-${name}`,
        design,
        authorId: 'u1',
        authorName: 'mk-author',
        publishedAt: 7,
      }),
    )
  }
  put.run(
    1,
    'lib-broken',
    JSON.stringify({
      id: 'lib-broken',
      design: BROKEN,
      authorId: 'u1',
      authorName: 'a',
      publishedAt: 8,
    }),
  )
  put.run(
    2,
    'u1:viewer.widgets',
    JSON.stringify({
      userId: 'u1',
      namespace: 'viewer.widgets',
      value: { designs: [...Object.values(V1), BROKEN], slot: 'mk-slot' },
      revision: 4,
      updatedAt: 1,
    }),
  )
  // A body SQLite cannot read as JSONB, and a style colour the palette lost.
  db.prepare(
    `INSERT INTO records(kind_id, id, updated_at, data) VALUES (1, 'lib-garbage', 1, ?)`,
  ).run(Buffer.from('garbage{'))
  db.prepare(
    `INSERT INTO records(kind_id, id, updated_at, data) VALUES (2, 'u2:viewer.widgets', 1, ?)`,
  ).run(Buffer.from('garbage{'))
  put.run(
    1,
    'lib-stale-role',
    JSON.stringify({
      id: 'lib-stale-role',
      design: { ...V1['device-state'], style: { colorRole: 'gone-role' } },
      authorId: 'u1',
      authorName: 'a',
      publishedAt: 9,
    }),
  )
  put.run(
    2,
    'u1:other',
    JSON.stringify({
      userId: 'u1',
      namespace: 'other',
      value: { designs: [BROKEN] },
      revision: 1,
      updatedAt: 1,
    }),
  )
}

async function migrated(): Promise<MigrationWorld> {
  const world = await makeMigrationWorld({
    hubCatalogue: [WIDGET_DESIGN_V2_MIGRATION],
    seedBefore: seed,
  })
  worlds.push(world)
  return world
}

function bodyOf(world: MigrationWorld, id: string): Record<string, unknown> | null {
  const row = world.db.prepare('SELECT json(data) AS data FROM records WHERE id = ?').get(id)
  return row === undefined || row === null ? null : JSON.parse(String(Reflect.get(row, 'data')))
}

describe('widget design v2 migration', () => {
  it.each(
    Object.keys(V1),
  )('library: converts a %s design, keeping the author and time', async (name) => {
    const w = await migrated()
    const row = bodyOf(w, `lib-${name}`)
    expect(row).toMatchObject({
      authorId: 'u1',
      authorName: 'mk-author',
      publishedAt: 7,
    })
    const design = WidgetDesignSchema.parse(row?.['design'])
    expect(design.name).toBe('mk-name')
    expect(design.sources.length).toBeGreaterThan(0)
  })

  it('library: a design that cannot be converted is deleted and named', async () => {
    const w = await migrated()
    expect(bodyOf(w, 'lib-broken')).toBeNull()
    const errors = JSON.stringify(w.lines.filter((l) => l.level === 'error'))
    expect(errors).toContain('lib-broken')
  })

  it('preferences: converts every design of the list, keeps slot, bumps revision, drops the broken one by id', async () => {
    const w = await migrated()
    const row = bodyOf(w, 'u1:viewer.widgets')
    const value = row?.['value']
    const designs: unknown = Reflect.get(Object(value), 'designs')
    expect(
      Array.isArray(designs) ? designs.map((d) => WidgetDesignSchema.parse(d).id) : [],
    ).toEqual(['ds', 'va', 'ga', 'ca', 'mu'])
    expect(Reflect.get(Object(value), 'slot')).toBe('mk-slot')
    expect(row?.['revision']).toBe(5)
    expect(JSON.stringify(w.lines.filter((l) => l.level === 'error'))).toContain('broken')
  })

  it('an unreadable row is named by id and never throws: a library row is deleted, a preference row is left', async () => {
    const w = await migrated()
    const errors = JSON.stringify(w.lines.filter((l) => l.level === 'error'))
    expect(errors).toContain('lib-garbage')
    expect(errors).toContain('u2:viewer.widgets')
    expect(bodyOf(w, 'lib-garbage')).toBeNull()
    const kept = w.db.prepare('SELECT 1 AS k FROM records WHERE id = ?').get('u2:viewer.widgets')
    expect(kept).toBeDefined()
    expect(bodyOf(w, 'lib-device-state')).not.toBeNull()
  })

  it('a stale colour role drops only that field; the design stays', async () => {
    const w = await migrated()
    const design = WidgetDesignSchema.parse(bodyOf(w, 'lib-stale-role')?.['design'])
    expect(design.name).toBe('mk-name')
    expect(design.style?.colorRole).toBeUndefined()
  })

  it('touches no other namespace', async () => {
    const w = await migrated()
    expect(bodyOf(w, 'u1:other')?.['revision']).toBe(1)
  })

  it('is idempotent: a second run rewrites nothing', async () => {
    const w = await migrated()
    const snapshot = (): string =>
      JSON.stringify(w.db.prepare('SELECT rid, rev FROM records ORDER BY rid').all())
    const before = snapshot()
    // Only the preference row nobody can read is named again; nothing is converted or written.
    const again = migrateWidgetDesignV2(w.db)
    expect(again?.targets ?? []).toEqual([])
    expect(again?.errors).toEqual([expect.stringContaining('u2:viewer.widgets')])
    expect(snapshot()).toBe(before)
  })
})
