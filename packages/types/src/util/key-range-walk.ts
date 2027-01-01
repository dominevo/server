/**
 * Read a whole ordered set from a store that answers a bounded number of rows
 * per query, page by page, over a KEY RANGE.
 *
 * A store with a ceiling answers a larger ask with a short array and no error,
 * so a reader that needs every row cannot ask for them in one query and cannot
 * take a short answer for the end. This walk is the one place that rule is
 * written down.
 *
 * ## Why a key range and not an offset
 *
 * Rows are written and deleted while a walk reads. An `offset` over a set that
 * changes between two pages skips a row for every one deleted ahead of it and
 * repeats one for every insert. So each page is bounded by the ordered KEY
 * instead: the cursor becomes the last key the page reached — that key may
 * have been cut by the page's end, so it is read again, whole. Rows before the
 * cursor are never asked about again and rows after it have not been asked
 * about yet, so a change on either side can neither hide a row nor show one
 * twice.
 *
 * The end is a page that answers EMPTY past everything read, never a page that
 * came back short.
 *
 * ## What it cannot finish, and says
 *
 * - `row-cap`: the caller's `maxRows` stopped it.
 * - `range-ignored`: the store answered with keys outside the range it was
 *   asked for, so every further page would be the same one again.
 * - `failed`: a page threw. What earlier pages delivered stays delivered.
 * - `cutKeys > 0`: one key holds at least a page of rows, so nothing says the
 *   page held all of them. The page size must exceed the rows one key can hold.
 *
 * Only {@link KeyRangeWalkResult.complete} means "every row was read".
 */

/** `desc` reads from the largest key down, `asc` from the smallest up. */
export type KeyRangeDirection = 'asc' | 'desc'

/** One page the walk asks its reader for. */
export interface KeyRangePageAsk {
  /**
   * The key the page starts at, INCLUSIVE, in the walk's direction: for `desc`
   * rows with `key <= bound`, for `asc` rows with `key >= bound`. `null` on the
   * first page: no bound.
   */
  readonly bound: number | null
  /** Rows to ask for. Never above the walk's page size. */
  readonly limit: number
}

export type KeyRangeWalkEnd = 'exhausted' | 'row-cap' | 'range-ignored' | 'failed'

export interface KeyRangeWalkInput<TRecord> {
  readonly direction: KeyRangeDirection
  /** Rows one query asks for. Keep it below any ceiling the store applies. */
  readonly pageSize: number
  /** Distinct rows the whole walk may read. */
  readonly maxRows: number
  /** One query: rows in the range of `ask`, ordered by key in the walk's direction. */
  readonly readPage: (ask: KeyRangePageAsk) => Promise<readonly TRecord[]>
  readonly keyOf: (record: TRecord) => number
  /** What makes a row the same row when the cursor key is read again. */
  readonly idOf: (record: TRecord) => string
  /** Called once per distinct row, in the order the pages delivered them. */
  readonly onRecord: (record: TRecord) => void
  /** Awaited between two pages, so a long walk does not hold the loop. */
  readonly between?: () => Promise<void>
}

export interface KeyRangeWalkResult {
  readonly end: KeyRangeWalkEnd
  /** True only when every row was read: the walk ran out of rows and cut no key. */
  readonly complete: boolean
  /** Queries answered, the closing empty one included. */
  readonly pages: number
  /** Distinct rows delivered to `onRecord`. */
  readonly rows: number
  /** Keys that filled a whole page, so the rest of their rows is unknown. */
  readonly cutKeys: number
  /** What the failed page threw, when `end` is `failed`. */
  readonly error?: unknown
}

/** The inclusive `[low, high]` of one page, for a store filter over the key. */
export function keyRangeBounds(direction: KeyRangeDirection, bound: number): [number, number] {
  return direction === 'desc' ? [Number.MIN_SAFE_INTEGER, bound] : [bound, Number.MAX_SAFE_INTEGER]
}

export async function walkKeyRange<TRecord>(
  input: KeyRangeWalkInput<TRecord>,
): Promise<KeyRangeWalkResult> {
  const pageSize = Math.max(1, Math.floor(input.pageSize))
  const desc = input.direction === 'desc'
  const seen = new Set<string>()
  let cursor: number | null = null
  let pages = 0
  let cutKeys = 0
  const result = (end: KeyRangeWalkEnd, error?: unknown): KeyRangeWalkResult => ({
    end,
    complete: end === 'exhausted' && cutKeys === 0,
    pages,
    rows: seen.size,
    cutKeys,
    ...(end === 'failed' ? { error } : {}),
  })
  for (;;) {
    const limit = Math.min(pageSize, input.maxRows - seen.size)
    if (limit <= 0) return result('row-cap')
    let records: readonly TRecord[]
    try {
      records = await input.readPage({ bound: cursor, limit })
    } catch (error) {
      return result('failed', error)
    }
    pages += 1
    if (records.length === 0) return result('exhausted')

    // `first` is the key the page starts at, `last` the one it reached.
    let first = desc ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY
    let last = desc ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY
    for (const record of records) {
      const key = input.keyOf(record)
      if (desc ? key > first : key < first) first = key
      if (desc ? key < last : key > last) last = key
      const id = input.idOf(record)
      if (seen.has(id)) continue
      seen.add(id)
      input.onRecord(record)
    }

    if (cursor !== null && (desc ? first > cursor : first < cursor)) {
      // Keys outside the range that was asked for: the store does not bound by
      // key. What it served is the whole set only if it served less than it
      // was asked for.
      return result(records.length >= limit ? 'range-ignored' : 'exhausted')
    }
    if (first !== last) {
      // The last key may end at the page's edge: read it again, whole.
      cursor = last
    } else {
      // One key filled the page, so nothing says the page held all of it. The
      // cursor cannot stay on it without asking for the same rows for ever.
      if (records.length >= limit) cutKeys += 1
      cursor = desc ? last - 1 : last + 1
    }
    if (input.between !== undefined) await input.between()
  }
}
