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

export interface LibraryDb {
  declare(declaration: DbCollectionDeclaration): Promise<void>
  /** Rows as `{ id, data }` records flattened to one object: the data columns, plus `id` when keyed by one. */
  query(collection: string, filter?: DbFilter): Promise<readonly DbData[]>
  count(collection: string, filter?: DbMutationFilter): Promise<number>
  upsertMany(
    collection: string,
    conflict: readonly string[],
    rows: readonly DbData[],
  ): Promise<void>
  deleteWhere(collection: string, filter: DbMutationFilter): Promise<number>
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
