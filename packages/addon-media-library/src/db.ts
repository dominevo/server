import { z } from 'zod'

/**
 * The narrow door the library keeps its rows behind. Production adapts it to
 * `ctx.api.settingsStore`; a spec adapts it to the real SQLite backend. The
 * rows come back as plain records and are PARSED by a schema at the edge of
 * every reader (`rows.ts`), never trusted.
 */

export type DbScalar = string | number | boolean | null

export interface DbFilter {
  readonly where?: Readonly<Record<string, DbScalar>>
  readonly whereIn?: Readonly<Record<string, DbScalar[]>>
  readonly whereNot?: Readonly<Record<string, DbScalar>>
  /** Both bounds included. */
  readonly whereBetween?: Record<string, [DbScalar, DbScalar]>
  readonly orderBy?: {
    readonly field: string
    readonly direction: 'asc' | 'desc'
  }
  readonly limit?: number
  readonly offset?: number
}

export interface DbMutationFilter {
  readonly where?: Readonly<Record<string, DbScalar>>
  readonly whereIn?: Readonly<Record<string, DbScalar[]>>
  /** Compared with what is stored, whatever a read makes of it. An empty list excludes nothing. */
  readonly whereNotIn?: Readonly<Record<string, DbScalar[]>>
}

export type DbData = Readonly<Record<string, unknown>>

export interface DbColumn {
  readonly name: string
  readonly type: 'TEXT' | 'INTEGER' | 'REAL' | 'JSON' | 'BOOLEAN'
  readonly primaryKey?: boolean
  readonly notNull?: boolean
}

export interface DbCollectionDeclaration {
  readonly collection: string
  readonly columns: readonly DbColumn[]
  readonly indexes?: readonly {
    readonly name: string
    readonly columns: readonly string[]
  }[]
  readonly primaryKey?: readonly string[]
  readonly withoutRowid?: boolean
}

/**
 * How many times each collection was written through this door. Whatever keeps rows in memory
 * compares the number it read at with the number now: every writer goes through the door, so none
 * can change a collection without moving its number.
 */
export interface CollectionVersions {
  of(collection: string): number
}

/** One write of several that go together. */
export type DbWrite =
  | {
      readonly op: 'upsertMany'
      readonly collection: string
      readonly conflict: readonly string[]
      readonly rows: readonly DbData[]
    }
  | { readonly op: 'deleteWhere'; readonly collection: string; readonly filter: DbMutationFilter }

export interface LibraryDb {
  readonly versions: CollectionVersions
  declare(declaration: DbCollectionDeclaration): Promise<void>
  /**
   * Rows as `{ id, data }` records flattened to one object: the data columns, plus `id` when keyed by one.
   * `columns` reads only those (and the key): the store refuses a column the collection lacks.
   */
  query(
    collection: string,
    filter?: DbFilter,
    columns?: readonly string[],
  ): Promise<readonly DbData[]>
  count(collection: string, filter?: DbMutationFilter): Promise<number>
  upsertMany(
    collection: string,
    conflict: readonly string[],
    rows: readonly DbData[],
  ): Promise<void>
  deleteWhere(collection: string, filter: DbMutationFilter): Promise<number>
  /** These writes in this order, in one transaction: all of them or, when it throws, none. */
  transact(writes: readonly DbWrite[]): Promise<void>
}

/** Rows per page of a whole-collection read; under the store's 2 000-row default cap. */
export const READ_ALL_PAGE = 1_000

/**
 * Every row of `collection` matching `filter`, paged in `orderField` order. A query with no `limit`
 * is capped by the store (2 000 rows), so a whole-collection read that does not page silently sees
 * a fraction of a large library.
 */
export async function queryAll(
  db: LibraryDb,
  collection: string,
  orderField: string,
  filter: Pick<DbFilter, 'where' | 'whereIn' | 'whereNot'> = {},
): Promise<DbData[]> {
  const out: DbData[] = []
  for (let offset = 0; ; offset += READ_ALL_PAGE) {
    const page = await db.query(collection, {
      ...filter,
      orderBy: { field: orderField, direction: 'asc' },
      limit: READ_ALL_PAGE,
      offset,
    })
    out.push(...page)
    if (page.length < READ_ALL_PAGE) return out
  }
}

/** Values per `IN` list of {@link queryAllIn}. */
const IN_LIST_MAX = 500

/**
 * Every row of `collection` matching `where` whose `column` is one of `values`, asked for
 * {@link IN_LIST_MAX} values at a time instead of one by one. Rows that share a value come in `orderField` order.
 */
export async function queryAllIn(
  db: LibraryDb,
  collection: string,
  orderField: string,
  column: string,
  values: Iterable<DbScalar>,
  where: Readonly<Record<string, DbScalar>> = {},
): Promise<DbData[]> {
  const wanted = [...new Set(values)]
  const out: DbData[] = []
  for (let i = 0; i < wanted.length; i += IN_LIST_MAX)
    out.push(
      ...(await queryAll(db, collection, orderField, {
        where,
        whereIn: { [column]: wanted.slice(i, i + IN_LIST_MAX) },
      })),
    )
  return out
}

/** The largest string a TEXT key compares below: the upper bound of an open keyset range. */
const KEY_CEILING = '\u{10FFFF}'

/**
 * Every row of `collection` matching `where`, read in pages of {@link READ_ALL_PAGE} along the TEXT
 * column `keyField` (unique within the filter), each page starting AT the last key of the one before.
 * A row written or removed meanwhile moves no other row out of the walk, which an offset would.
 * A page that brings nothing new ends the walk, so a store that ignores the range cannot loop it.
 */
export async function walkByKey(
  db: LibraryDb,
  collection: string,
  keyField: string,
  where: Readonly<Record<string, DbScalar>>,
  columns: readonly string[],
): Promise<DbData[]> {
  const seen = new Map<string, DbData>()
  let from = ''
  for (;;) {
    const page = await db.query(
      collection,
      {
        where,
        whereBetween: { [keyField]: [from, KEY_CEILING] },
        orderBy: { field: keyField, direction: 'asc' },
        limit: READ_ALL_PAGE,
      },
      columns,
    )
    const before = seen.size
    let last = from
    for (const row of page) {
      const key = row[keyField]
      if (typeof key !== 'string') continue
      seen.set(key, row)
      if (key > last) last = key
    }
    if (page.length < READ_ALL_PAGE || seen.size === before || last === from) break
    from = last
  }
  return [...seen.values()]
}

/** Parse every row with `schema`; a row that does not parse is dropped and reported to `onInvalid`. */
export function parseRows<S extends z.ZodType>(
  schema: S,
  rows: readonly DbData[],
  onInvalid: (message: string) => void,
): z.infer<S>[] {
  const out: z.infer<S>[] = []
  for (const row of rows) {
    const parsed = schema.safeParse(row)
    if (parsed.success) out.push(parsed.data)
    else onInvalid(parsed.error.message)
  }
  return out
}
