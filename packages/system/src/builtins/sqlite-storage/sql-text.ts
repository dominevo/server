/**
 * The only values that may become the TEXT of a statement (planning#1626).
 *
 * Everything else is bound with `?`. A caller in another process sends plain data, so a type
 * annotation here proves nothing: a list interpolates like the string it holds and passes a check
 * written for strings. Each function takes the value as `unknown` and answers text, or throws.
 */

export class SqlTextError extends Error {
  readonly code = 'unsafe-sql-text'
  constructor(what: string) {
    super(`unsafe-sql-text: ${what}`)
    this.name = 'SqlTextError'
  }
}

/** A column default as a literal. `null`, a string, a finite number or a boolean; nothing else. */
export function defaultLiteral(value: unknown): string {
  if (value === null) return 'NULL'
  if (typeof value === 'string') return `'${value.replaceAll("'", "''")}'`
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  throw new SqlTextError('a column default is a string, a finite number, a boolean or null')
}

const AGGREGATE_FUNCTIONS: ReadonlyMap<unknown, string> = new Map([
  ['sum', 'SUM'],
  ['min', 'MIN'],
  ['max', 'MAX'],
])

/** The SQL function of an aggregate `op`, from the closed list. */
export function aggregateFunction(op: unknown): string {
  const name = AGGREGATE_FUNCTIONS.get(op)
  if (name === undefined) throw new SqlTextError('the aggregate op is one of sum, min, max')
  return name
}

/** A row limit written into a statement. */
export function limitText(limit: unknown): string {
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0) {
    throw new SqlTextError('a row limit is a whole number, zero or more')
  }
  return String(limit)
}

/** The dimension of a vector column. */
export function dimensionText(dim: unknown): string {
  if (typeof dim !== 'number' || !Number.isSafeInteger(dim) || dim < 1) {
    throw new SqlTextError('a vector dimension is a whole number, one or more')
  }
  return String(dim)
}
