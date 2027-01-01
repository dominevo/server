import { describe, expect, it } from 'vitest'
import {
  type KeyRangeDirection,
  type KeyRangePageAsk,
  keyRangeBounds,
  walkKeyRange,
} from '../key-range-walk.js'

interface Row {
  readonly id: string
  readonly key: number
}

/** A store with a ceiling: it answers at most `ceiling` rows, short and without an error. */
function storeOf(rows: Row[], direction: KeyRangeDirection, ceiling = Number.POSITIVE_INFINITY) {
  const asks: KeyRangePageAsk[] = []
  const readPage = async (ask: KeyRangePageAsk): Promise<readonly Row[]> => {
    asks.push(ask)
    const [low, high] =
      ask.bound === null
        ? [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]
        : keyRangeBounds(direction, ask.bound)
    return rows
      .filter((row) => row.key >= low && row.key <= high)
      .toSorted((a, b) => (direction === 'desc' ? b.key - a.key : a.key - b.key))
      .slice(0, Math.min(ask.limit, ceiling))
  }
  return { asks, readPage }
}

function rowsOf(keys: number, perKey: number): Row[] {
  const rows: Row[] = []
  for (let key = 0; key < keys; key += 1) {
    for (let n = 0; n < perKey; n += 1) rows.push({ id: `${key}:${n}`, key })
  }
  return rows
}

const walk = (
  direction: KeyRangeDirection,
  readPage: (ask: KeyRangePageAsk) => Promise<readonly Row[]>,
  out: Row[],
  over: { pageSize?: number; maxRows?: number } = {},
) =>
  walkKeyRange<Row>({
    direction,
    pageSize: over.pageSize ?? 10,
    maxRows: over.maxRows ?? 1_000_000,
    readPage,
    keyOf: (row) => row.key,
    idOf: (row) => row.id,
    onRecord: (row) => out.push(row),
  })

describe('walkKeyRange', () => {
  for (const direction of ['desc', 'asc'] as const) {
    it(`reads every row once, in order, whatever the page cuts (${direction})`, async () => {
      const rows = rowsOf(40, 3)
      const store = storeOf(rows, direction)
      const out: Row[] = []

      const result = await walk(direction, store.readPage, out)

      expect(result).toMatchObject({ end: 'exhausted', complete: true, rows: 120, cutKeys: 0 })
      expect(new Set(out.map((row) => row.id)).size).toBe(120)
      const keys = out.map((row) => row.key)
      expect(keys).toEqual(keys.toSorted((a, b) => (direction === 'desc' ? b - a : a - b)))
      expect(store.asks.every((ask) => ask.limit <= 10)).toBe(true)
      expect(result.pages).toBe(store.asks.length)
    })
  }

  it('does not take a short page for the end: a store with a lower ceiling is still read whole', async () => {
    const store = storeOf(rowsOf(40, 3), 'desc', 7)
    const out: Row[] = []

    const result = await walk('desc', store.readPage, out)

    expect(result.complete).toBe(true)
    expect(out.length).toBe(120)
  })

  it('stops at the row cap and says the walk is not complete', async () => {
    const store = storeOf(rowsOf(40, 3), 'desc')
    const out: Row[] = []

    const result = await walk('desc', store.readPage, out, { maxRows: 25 })

    expect(result).toMatchObject({ end: 'row-cap', complete: false, rows: 25 })
    expect(out.length).toBe(25)
  })

  it('counts a key that fills a page and goes past it', async () => {
    const store = storeOf([...rowsOf(1, 30), { id: 'below', key: -5 }], 'desc')
    const out: Row[] = []

    const result = await walk('desc', store.readPage, out)

    expect(result).toMatchObject({ end: 'exhausted', complete: false, cutKeys: 1 })
    expect(out.map((row) => row.id)).toContain('below')
  })

  it('stops on a store that does not bound a page by key', async () => {
    const rows = rowsOf(40, 3).toSorted((a, b) => b.key - a.key)
    const asks: KeyRangePageAsk[] = []
    const out: Row[] = []

    const result = await walk(
      'desc',
      async (ask) => {
        asks.push(ask)
        return rows.slice(0, ask.limit)
      },
      out,
    )

    expect(result).toMatchObject({ end: 'range-ignored', complete: false })
    expect(asks.length).toBe(2)
  })

  it('reports a failed page with what was read before it', async () => {
    const store = storeOf(rowsOf(40, 3), 'desc')
    const out: Row[] = []
    let calls = 0

    const result = await walk(
      'desc',
      (ask) => {
        calls += 1
        if (calls === 3) return Promise.reject(new Error('store gone'))
        return store.readPage(ask)
      },
      out,
    )

    expect(result.end).toBe('failed')
    expect(result.complete).toBe(false)
    expect(String(result.error)).toContain('store gone')
    expect(out.length).toBeGreaterThan(0)
    expect(result.pages).toBe(2)
  })
})
