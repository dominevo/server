import type { SettingsStoreClient } from '@dominevo/types'
import type {
  DbCollectionDeclaration,
  DbData,
  DbFilter,
  DbMutationFilter,
  LibraryDb,
} from './db.js'

/** One `{ id, data }` record of the settings store. */
export interface StoreRecord {
  readonly id: string
  readonly data: Readonly<Record<string, unknown>>
}

/** The five raw calls the library needs of the settings store, as plain data. */
export interface RawStoreOps {
  declareCollection(declaration: DbCollectionDeclaration): Promise<void>
  query(
    collection: string,
    filter: DbFilter | undefined,
    columns: readonly string[] | undefined,
  ): Promise<readonly StoreRecord[]>
  count(collection: string, filter: DbMutationFilter | undefined): Promise<number>
  upsertMany(
    collection: string,
    conflict: readonly string[],
    records: readonly StoreRecord[],
  ): Promise<void>
  deleteWhere(collection: string, filter: DbMutationFilter): Promise<number>
}

/**
 * A collection keyed by ONE column keeps that key in the record `id`, not in `data`, so the
 * adapter learns the key column at `declare` and puts it back in every row it hands out.
 */
export function createLibraryDb(ops: RawStoreOps): LibraryDb {
  const keyColumns = new Map<string, string>()
  const flatten = (collection: string, record: StoreRecord): DbData => {
    const key = keyColumns.get(collection)
    return key === undefined ? record.data : { ...record.data, [key]: record.id }
  }
  const written = new Map<string, number>()
  /** Counted before the write too: a read that starts while it runs is already out of date. */
  const writing = async <T>(collection: string, write: () => Promise<T>): Promise<T> => {
    const bump = (): void => {
      written.set(collection, (written.get(collection) ?? 0) + 1)
    }
    bump()
    try {
      return await write()
    } finally {
      bump()
    }
  }
  return {
    versions: { of: (collection) => written.get(collection) ?? 0 },
    declare: async (declaration) => {
      const key = declaration.primaryKey
      if (key !== undefined && key.length === 1 && key[0] !== undefined)
        keyColumns.set(declaration.collection, key[0])
      await ops.declareCollection(declaration)
    },
    query: async (collection, filter, columns) =>
      (await ops.query(collection, filter, columns)).map((record) => flatten(collection, record)),
    count: (collection, filter) => ops.count(collection, filter),
    upsertMany: (collection, conflict, rows) =>
      writing(collection, async () => {
        const key = keyColumns.get(collection)
        await ops.upsertMany(
          collection,
          conflict,
          rows.map((row) => {
            if (key === undefined) return { id: '', data: row }
            const { [key]: keyValue, ...data } = row
            return { id: String(keyValue), data }
          }),
        )
      }),
    deleteWhere: (collection, filter) =>
      writing(collection, () => ops.deleteWhere(collection, filter)),
  }
}

/** `ctx.api.settingsStore` behind the {@link LibraryDb} door. */
export function settingsStoreDb(client: SettingsStoreClient): LibraryDb {
  return createLibraryDb({
    declareCollection: async (declaration) => {
      await client.declareCollection.mutate({ ...declaration })
    },
    query: (collection, filter, columns) =>
      client.query.query({
        collection,
        ...(filter ? { filter } : {}),
        ...(columns ? { columns } : {}),
      }),
    count: (collection, filter) =>
      client.count.query({ collection, ...(filter ? { filter } : {}) }),
    upsertMany: async (collection, conflict, records) => {
      await client.upsertMany.mutate({
        collection,
        conflict,
        records: records.map(withOptionalId),
      })
    },
    deleteWhere: async (collection, filter) =>
      (await client.deleteWhere.mutate({ collection, filter })).deleted,
  })
}

/** A composite-keyed row has no record id. */
export function withOptionalId(record: StoreRecord): {
  id?: string
  data: Record<string, unknown>
} {
  return record.id === ''
    ? { data: { ...record.data } }
    : { id: record.id, data: { ...record.data } }
}
