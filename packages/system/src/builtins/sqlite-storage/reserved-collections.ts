/**
 * The names a caller of the settings store may not use (planning#1626, D1267).
 *
 * A collection is a table, and the caller names it. The database files also hold tables that belong
 * to the engine: the rows of every addon's records, their catalogue, the memo of the declarations,
 * the ledger of the migrations, the vector indexes, SQLite's own. Reached by name, they would skip
 * the owner check of `records`. So these names are refused for every caller and every operation,
 * the hub's own code included.
 *
 * SQLite compares names without regard to ASCII case, and every statement quotes the name with `"`:
 * a name that carries a quote or a control character could close it, so it is refused as well.
 */
import type { DeclareCollectionInput } from '@dominevo/types'

/** Why a name was refused. Travels on the error, so a caller need not read the message. */
export type CollectionRefusalReason = 'reserved-collection' | 'unsafe-identifier'

const RESERVED_NAMES: ReadonlySet<string> = new Set([
  'records',
  '_collection_declarations',
  '_migrations',
])
const RESERVED_PREFIXES: readonly string[] = ['_record_', 'sqlite_', 'vec_']
// eslint-disable-next-line no-control-regex -- control characters are exactly what it looks for
const UNSAFE_IDENTIFIER = /["\u0000-\u001f]/
const COLUMN_TYPES: ReadonlySet<string> = new Set(['TEXT', 'INTEGER', 'REAL', 'JSON', 'BOOLEAN'])

/** The longest part of a refused name an error or a log line repeats. */
const SHOWN_NAME_CHARS = 80

export class ReservedCollectionError extends Error {
  readonly code: CollectionRefusalReason
  constructor(name: string, reason: CollectionRefusalReason) {
    const shown = JSON.stringify(name.slice(0, SHOWN_NAME_CHARS))
    super(
      reason === 'reserved-collection'
        ? `${reason}: ${shown} belongs to the storage engine; the settings store does not serve it`
        : `${reason}: ${shown} is not a valid name in the settings store`,
    )
    this.name = 'ReservedCollectionError'
    this.code = reason
  }
}

/** The table a `(namespace, collection)` pair names. The one place it is composed. */
export function tableNameOf(namespace: string | undefined, collection: string): string {
  return namespace ? `${namespace}:${collection}` : collection
}

/** Whether a name may be quoted into a statement. Anything but a string is not a name. */
export function isSafeIdentifier(name: unknown): name is string {
  return typeof name === 'string' && !UNSAFE_IDENTIFIER.test(name)
}

/** Why no caller may use this table name, or `null` when it may. */
export function collectionRefusal(table: string): CollectionRefusalReason | null {
  if (!isSafeIdentifier(table)) return 'unsafe-identifier'
  const folded = table.trim().toLowerCase()
  const reserved =
    RESERVED_NAMES.has(folded) || RESERVED_PREFIXES.some((prefix) => folded.startsWith(prefix))
  return reserved ? 'reserved-collection' : null
}

/** {@link tableNameOf}, refusing a name no caller may use. */
export function callerTableName(namespace: string | undefined, collection: string): string {
  const table = tableNameOf(namespace, collection)
  const reason = collectionRefusal(table)
  if (reason !== null) throw new ReservedCollectionError(table, reason)
  return table
}

/** The column and index names of a declaration reach DDL as text: the same rule applies to them. */
export function assertDeclarationIdentifiers(input: DeclareCollectionInput): void {
  const names: readonly unknown[] = [
    ...input.columns.map((column) => column.name),
    ...(input.primaryKey ?? []),
    ...(input.indexes ?? []).flatMap((index) => [index.name, ...index.columns]),
  ]
  const unsafe =
    names.find((name) => !isSafeIdentifier(name)) ??
    input.columns.find((column) => !COLUMN_TYPES.has(column.type))?.type
  if (unsafe !== undefined) throw new ReservedCollectionError(String(unsafe), 'unsafe-identifier')
}

function stringField(value: unknown, key: string): string | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const field: unknown = Reflect.get(value, key)
  return typeof field === 'string' ? field : undefined
}

/** Every table one settings-store call names: its own, and those of a transaction. */
export function tablesNamedBy(input: unknown): readonly string[] {
  if (input === null || typeof input !== 'object') return []
  const namespace = stringField(input, 'namespace')
  const ops: unknown = Reflect.get(input, 'ops')
  return [input, Reflect.get(input, 'guard'), ...(Array.isArray(ops) ? ops : [])].flatMap(
    (part: unknown) => {
      const collection = stringField(part, 'collection')
      return collection === undefined ? [] : [tableNameOf(namespace, collection)]
    },
  )
}
