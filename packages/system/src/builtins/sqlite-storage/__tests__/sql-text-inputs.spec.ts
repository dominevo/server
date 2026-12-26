/**
 * No input reaches the text of a statement (planning#1626). A caller in another process sends plain
 * data, and nothing between it and the engine has checked its shape: a list where a string is
 * expected is interpolated like one. Runs on real SQLite files.
 *
 * Two layers, tested apart: the DOOR (router, vector provider) parses every input with the
 * capability's own schema, and the ENGINE refuses a non-scalar wherever it composes SQL.
 *
 * Disarm: make `StoreInputDoor.parse` answer its input and the door cases fail; restore
 * `String(value)` in `defaultLiteral`, or drop a check of `sql-text.ts`, and the engine cases fail.
 */
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RecordKindDeclarationSchema } from '@dominevo/types'
import { applyEdits } from '../migrations/migration-edits.js'
import type { PlacementRouter } from '../placement-router.js'
import { planAggregate, planQuery } from '../records/records-plan.js'
import { SqliteSettingsBackend } from '../sqlite-settings-backend.js'
import { SqliteVecVectorIndex } from '../vector-index-vec.js'
import { vectorProviderOfOwnedFile } from '../vector-provider.js'
import { type Harness, makeHarness, recordingLogger } from './support/owned-files-harness.js'

/** Call a method with whatever a wire can carry: the types do not travel. */
async function send(target: object, op: string, ...input: readonly unknown[]): Promise<unknown> {
  const method: unknown = Reflect.get(target, op)
  if (typeof method !== 'function') throw new Error(`no method ${op}`)
  return Reflect.apply(method, target, input)
}

const COLUMNS = [
  { name: 'id', type: 'TEXT', primaryKey: true },
  { name: 'n', type: 'INTEGER' },
]
const VISIBLE = { collection: 'plain', columns: COLUMNS }
const SECRET = '(SELECT data FROM records)'
const CANARY = 'CREATE TABLE canary (x)'

/** Every input whose value would become SQL text, by the method that takes it. */
const HOSTILE: readonly (readonly [string, string, unknown])[] = [
  [
    'a column default that is a list',
    'declareCollection',
    {
      collection: 'made',
      columns: [COLUMNS[0], { name: 'n', type: 'INTEGER', defaultValue: [`1); ${CANARY}; --`] }],
    },
  ],
  [
    'a column default that is a list, on a table that exists',
    'declareCollection',
    {
      collection: 'plain',
      columns: [...COLUMNS, { name: 'm', type: 'INTEGER', defaultValue: [`1; ${CANARY}; --`] }],
    },
  ],
  [
    'an aggregate operation outside the three',
    'aggregate',
    {
      collection: 'plain',
      fields: [{ as: 'v', field: 'n', op: `max(1), ${SECRET} AS "a0", max` }],
    },
  ],
  [
    'an aggregate field that is a list',
    'aggregate',
    {
      collection: 'blob',
      fields: [{ as: 'v', field: [`x') + length(${SECRET}) + ('`], op: 'max' }],
    },
  ],
  [
    'a histogram field that is a list',
    'histogram',
    { collection: 'blob', field: [`x') + length(${SECRET}) + ('`], bucketSize: 1, origin: 0 },
  ],
  [
    'an ordering field that is a list',
    'query',
    {
      collection: 'blob',
      filter: { orderBy: { field: [`x'), (${SECRET}), ('`], direction: 'asc' } },
    },
  ],
  [
    'an index column that is a list',
    'declareCollection',
    {
      collection: 'made',
      columns: [COLUMNS[0], { name: 'data', type: 'TEXT' }],
      indexes: [{ name: 'made_x', columns: [[`x')); ${CANARY}; --`]] }],
    },
  ],
]

let harness: Harness
let router: PlacementRouter

function onFile<T>(run: (db: Database.Database) => T, file: 'settings' | 'events' = 'settings'): T {
  const db = new Database(harness.pathOf(file))
  try {
    return run(db)
  } finally {
    db.close()
  }
}
const hasCanary = (file?: 'settings' | 'events'): boolean =>
  onFile(
    (db) => db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'canary'").get() !== undefined,
    file,
  )

beforeEach(async () => {
  harness = makeHarness()
  router = await harness.router()
  await send(router, 'declareCollection', VISIBLE)
  await send(router, 'declareCollection', {
    collection: 'blob',
    columns: [COLUMNS[0], { name: 'data', type: 'TEXT' }],
  })
  await send(router, 'insert', { collection: 'plain', record: { id: 'a', data: { n: 1 } } })
  await send(router, 'insert', { collection: 'blob', record: { id: 'a', data: { x: 1 } } })
  onFile((db) => {
    db.exec('CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, data TEXT)')
    db.exec("INSERT INTO records (id, data) VALUES ('user-1', 'private-row')")
  })
})

afterEach(async () => {
  await harness.stopAll(router)
  harness.cleanup()
})

describe('the door of the settings store', () => {
  it.each(HOSTILE)('refuses %s', async (_name, op, input) => {
    await expect(send(router, op, input)).rejects.toMatchObject({ code: 'invalid-input' })
    expect(hasCanary()).toBe(false)
  })

  it('names the field, not the value, in the error and in one WARN', async () => {
    const [, op, input] = HOSTILE[2] ?? []
    const failure: unknown = await send(router, String(op), input).catch((err: unknown) => err)
    await send(router, String(op), input).catch(() => undefined)
    expect(String(failure)).toContain('fields.0.op')
    expect(String(failure)).not.toContain('private')
    expect(String(failure)).not.toContain('SELECT')
    const warned = harness.lines.filter((l) => l.level === 'warn' && l.scope === 'Placement')
    expect(warned).toHaveLength(1)
    expect(JSON.stringify(warned)).not.toContain('SELECT')
  })
})

describe('the engine itself, with no door in front of it', () => {
  let backend: SqliteSettingsBackend

  beforeEach(async () => {
    backend = new SqliteSettingsBackend(harness.pathOf('settings'), {}, recordingLogger([]))
    await backend.initialize()
  })
  afterEach(() => backend.shutdown())

  it.each(HOSTILE)('refuses %s', async (_name, op, input) => {
    await expect(send(backend, op, input)).rejects.toThrow()
    expect(hasCanary()).toBe(false)
  })

  it.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    { a: 1 },
  ])('refuses the default %s', async (defaultValue) => {
    const columns = [COLUMNS[0], { name: 'n', type: 'INTEGER', defaultValue }]
    await expect(
      send(backend, 'declareCollection', { collection: 'made', columns }),
    ).rejects.toThrow(/default/)
  })
})

const KIND = {
  class: 'config',
  writeTrigger: 'a test',
  retention: { none: 'a test' },
  indexes: [{ name: 'by_n', fields: ['n'] }],
}

describe('records', () => {
  it('the planner composes no operation and no limit it was handed as text', async () => {
    const decl = RecordKindDeclarationSchema.parse(KIND)
    await expect(
      send({ planAggregate }, 'planAggregate', 'things', 1, decl, {
        op: `max(1), ${SECRET}, max`,
        field: 'n',
      }),
    ).rejects.toThrow(/op/)
    await expect(
      send({ planQuery }, 'planQuery', 'things', 1, decl, { limit: '(SELECT 1) + ' }),
    ).rejects.toThrow(/limit/)
  })
})

describe('the vector store', () => {
  const HOSTILE_DIM = `4], x text, y float[4`

  it('the door refuses a dimension that is not an integer', async () => {
    const provider = vectorProviderOfOwnedFile(() => router.recordsFileFor('events'))
    await expect(
      send(provider, 'declareIndex', { index: 'i', dim: HOSTILE_DIM, metric: 'cosine' }),
    ).rejects.toMatchObject({ code: 'invalid-input' })
  })

  it.each([HOSTILE_DIM, [4], 1.5, 0])('the index refuses the dimension %j', async (dim) => {
    const db = new Database(':memory:')
    const load: unknown = createRequire(import.meta.url)('sqlite-vec').getLoadablePath()
    db.loadExtension(String(load))
    const index = new SqliteVecVectorIndex({ db, logger: recordingLogger([]) })
    await expect(send(index, 'declareIndex', 'i', dim, 'cosine')).rejects.toThrow(/dimension/)
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'vec_i'").get()).toBeUndefined()
    db.close()
  })
})

describe('an addon migration plan', () => {
  it('writes no table of the engine', () => {
    const edit = { op: 'putRow' as const, table: 'records', key: { id: 'x' }, row: { data: 'y' } }
    onFile((db) => {
      const scope = { owner: 'owner-a', records: null, now: () => 0 }
      expect(() => applyEdits(db, { edits: [edit] }, scope)).toThrow(/reserved-collection/)
      expect(db.prepare('SELECT id FROM records').all()).toEqual([{ id: 'user-1' }])
    })
  })
})
