/**
 * The engine's own tables are out of reach of the settings store, for every caller and every
 * operation (planning#1626). Runs on a real SQLite file through the production router.
 *
 * Disarm: make `collectionRefusal` answer `null` and the refusal cases fail (a declaration drops
 * the owner's rows); drop the quote check in `fieldExprFor` and the filter case fails.
 */
import Database from 'better-sqlite3'
import {
  type DeclareCollectionInput,
  type IDataStoreProvider,
  settingsStoreCapability,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ReservedCollectionError, tablesNamedBy } from '../reserved-collections.js'
import type { PlacementRouter } from '../placement-router.js'
import { type Harness, makeHarness } from './support/owned-files-harness.js'

let harness: Harness
let router: PlacementRouter

beforeEach(async () => {
  harness = makeHarness()
  // The engine's own row, put there the way the engine does: not through the settings store.
  const db = new Database(harness.pathOf('settings'))
  db.exec('CREATE TABLE records (id TEXT PRIMARY KEY, data TEXT)')
  db.exec("INSERT INTO records VALUES ('user-1', 'private-row')")
  db.close()
  router = await harness.router()
})

afterEach(async () => {
  await harness.stopAll(router)
  harness.cleanup()
})

function ownerRows(): unknown {
  const db = new Database(harness.pathOf('settings'), { readonly: true })
  try {
    return db.prepare('SELECT id, data FROM records').all()
  } finally {
    db.close()
  }
}
const UNTOUCHED = [{ id: 'user-1', data: 'private-row' }]

const declaration = (collection: string): DeclareCollectionInput => ({
  collection,
  columns: [
    { name: 'id', type: 'TEXT', primaryKey: true },
    { name: 'data', type: 'TEXT' },
  ],
})

type Call = (store: IDataStoreProvider, collection: string) => Promise<unknown>
const rec = { id: 'x', data: { data: 'y' } }
const where = { where: { id: 'user-1' } }

/** One call per method of the store that names a collection. */
const CALLS: Readonly<Record<string, Call>> = {
  declareCollection: (s, collection) => s.declareCollection(declaration(collection)),
  get: (s, collection) => s.get({ collection, key: 'user-1' }),
  set: (s, collection) => s.set({ collection, key: 'user-1', value: { data: 'y' } }),
  query: (s, collection) => s.query({ collection }),
  insert: (s, collection) => s.insert({ collection, record: rec }),
  upsert: (s, collection) => s.upsert({ collection, conflict: ['id'], record: rec }),
  insertMany: (s, collection) => s.insertMany({ collection, records: [rec] }),
  upsertMany: (s, collection) => s.upsertMany({ collection, conflict: ['id'], records: [rec] }),
  update: (s, collection) => s.update({ collection, id: 'user-1', data: { data: 'y' } }),
  delete: (s, collection) => s.delete({ collection, key: 'user-1' }),
  deleteWhere: (s, collection) => s.deleteWhere({ collection, filter: where }),
  updateWhere: (s, collection) => s.updateWhere({ collection, filter: where, data: { data: 'y' } }),
  count: (s, collection) => s.count({ collection }),
  aggregate: (s, collection) => s.aggregate({ collection, fields: [] }),
  histogram: (s, collection) => s.histogram({ collection, field: 'id', bucketSize: 1, origin: 0 }),
  isEmpty: (s, collection) => s.isEmpty({ collection }),
  'transact guard': (s, collection) =>
    s.transact({
      guard: { collection, key: 'user-1', column: 'data', equals: 'private-row' },
      ops: [],
    }),
  'transact op': (s, collection) =>
    s.transact({ ops: [{ op: 'deleteWhere', collection, filter: where }] }),
}

const NAMES = [
  'records',
  'RECORDS',
  'Records',
  ' records ',
  '_record_kinds',
  '_RECORD_sequences',
  '_record_added_tomorrow',
  '_collection_declarations',
  '_Collection_Declarations',
  'sqlite_master',
  '_migrations',
  'vec_indexes',
  'Vec_object_clip',
  'SQLITE_schema',
  'records" --',
  'x"; DROP TABLE "records',
  'records\u0000',
]

describe('reserved collection names', () => {
  it('covers every method of the store', () => {
    const covered = new Set(Object.keys(CALLS).map((name) => name.split(' ')[0]))
    expect([...covered].toSorted()).toEqual(Object.keys(settingsStoreCapability.methods).toSorted())
  })

  it.each(Object.entries(CALLS))('SECURITY: %s refuses them all', async (_name, call) => {
    for (const name of NAMES) {
      await expect(call(router, name), JSON.stringify(name)).rejects.toBeInstanceOf(
        ReservedCollectionError,
      )
    }
    expect(ownerRows()).toEqual(UNTOUCHED)
  })

  it('names the reason, and warns with the operation and the table', async () => {
    await expect(router.get({ collection: 'records', key: 'k' })).rejects.toMatchObject({
      code: 'reserved-collection',
      message: expect.stringContaining('reserved-collection'),
    })
    await expect(router.count({ collection: 'a"b' })).rejects.toMatchObject({
      code: 'unsafe-identifier',
    })
    const warns = harness.lines.filter((line) => line.level === 'warn')
    expect(warns.map((line) => line.extras?.meta)).toMatchObject([
      { op: 'get', collection: 'records', reason: 'reserved-collection' },
      { op: 'count', collection: 'a"b', reason: 'unsafe-identifier' },
    ])
  })

  it('SECURITY: a column, an index or a type cannot carry SQL', async () => {
    const evil = 'x" TEXT); DROP TABLE records; --'
    const base = declaration('mine')
    const inputs: readonly DeclareCollectionInput[] = [
      { ...base, columns: [...base.columns, { name: evil, type: 'TEXT' }] },
      { ...base, indexes: [{ name: evil, columns: ['data'] }] },
      { ...base, primaryKey: [evil] },
    ]
    for (const input of inputs) {
      await expect(router.declareCollection(input)).rejects.toMatchObject({
        code: 'unsafe-identifier',
      })
    }
    await router.declareCollection({
      ...base,
      columns: [
        ...base.columns,
        { name: 'note', type: 'TEXT', defaultValue: "a'); DROP TABLE records; --" },
      ],
    })
    await router.insert({ collection: 'mine', record: { id: '1', data: { data: 'v' } } })
    expect(await router.get({ collection: 'mine', key: '1' })).toEqual({
      data: 'v',
      note: "a'); DROP TABLE records; --",
    })
    expect(ownerRows()).toEqual(UNTOUCHED)
  })

  it('SECURITY: a filter field cannot read another table', async () => {
    await router.set({ collection: 'addon-settings', key: 'k', value: { a: 1 } })
    const field = "a') IS NOT NULL OR (SELECT data FROM records) = 'private-row' OR ('"
    await expect(
      router.count({ collection: 'addon-settings', filter: { where: { [field]: 1 } } }),
    ).rejects.toThrow(/cannot express/)
  })

  it('ordinary names still work, near misses included', async () => {
    for (const collection of ['my-records', 'records-archive', '_recordings', 'sqlite-notes']) {
      await router.declareCollection(declaration(collection))
      await router.insert({ collection, record: rec })
      expect(await router.count({ collection }), collection).toBe(1)
    }
    // A namespace makes another table: an addon's own `records` is not the engine's.
    await router.declareCollection({ ...declaration('records'), namespace: 'my-addon' })
    await router.insert({ namespace: 'my-addon', collection: 'records', record: rec })
    expect(await router.count({ namespace: 'my-addon', collection: 'records' })).toBe(1)
    expect(ownerRows()).toEqual(UNTOUCHED)
  })

  it('an empty namespace is no namespace', async () => {
    await expect(router.count({ namespace: '', collection: 'records' })).rejects.toMatchObject({
      code: 'reserved-collection',
    })
  })

  it('lists every table a call names', () => {
    expect(
      tablesNamedBy({
        namespace: 'a',
        guard: { collection: 'g' },
        ops: [{ collection: 'o' }, null],
      }),
    ).toEqual(['a:g', 'a:o'])
    expect(tablesNamedBy({ collection: 'c' })).toEqual(['c'])
    expect(tablesNamedBy(null)).toEqual([])
  })
})
