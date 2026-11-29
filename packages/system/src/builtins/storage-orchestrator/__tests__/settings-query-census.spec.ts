/**
 * The settings-door query census: aggregation by (caller, namespace,
 * collection), the bound on its map, and the dispatcher feeding it without
 * touching the answer.
 */
import type { IDataStoreProvider } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createDataStoreDispatch } from '../data-store-dispatch.js'
import {
  createSettingsQueryCensus,
  formatSettingsQueryWindow,
  measureAnswer,
  SETTINGS_QUERY_NO_NAMESPACE,
  SETTINGS_QUERY_OVERFLOW,
  SETTINGS_QUERY_UNKNOWN_CALLER,
} from '../settings-query-census.js'

const rowsOf = (n: number): readonly object[] => Array.from({ length: n }, () => ({ k: 'v' }))

describe('settings query census aggregation', () => {
  it('keys by caller, namespace and collection, counts rows, ranks by estimated bytes', () => {
    const census = createSettingsQueryCensus()
    census.record({
      caller: 'a',
      namespace: 'ns',
      collection: 'c1',
      answer: rowsOf(2),
    })
    census.record({
      caller: 'a',
      namespace: 'ns',
      collection: 'c1',
      answer: rowsOf(3),
    })
    census.record({
      caller: 'b',
      namespace: 'ns',
      collection: 'c1',
      answer: rowsOf(40),
    })
    census.record({
      caller: undefined,
      namespace: undefined,
      collection: 'c2',
      answer: [],
    })
    const window = census.drain(2)
    expect(window.totalCalls).toBe(4)
    expect(window.keys).toBe(3)
    expect(window.top).toHaveLength(2)
    expect(window.top[0]).toMatchObject({ caller: 'b', calls: 1, rows: 40 })
    expect(window.top[1]).toMatchObject({ caller: 'a', calls: 2, rows: 5 })
    const all = createSettingsQueryCensus()
    all.record({
      caller: undefined,
      namespace: undefined,
      collection: 'c2',
      answer: [],
    })
    expect(all.drain(5).top[0]).toMatchObject({
      caller: SETTINGS_QUERY_UNKNOWN_CALLER,
      namespace: SETTINGS_QUERY_NO_NAMESPACE,
    })
  })

  it('serialises only 1 call in 16 per key, the first always, and estimates the rest', () => {
    const census = createSettingsQueryCensus()
    const answer = rowsOf(1)
    const one = JSON.stringify(answer).length
    // Anything that serialises more than the sample would show in `sampled`.
    for (let i = 0; i < 33; i += 1) {
      census.record({ caller: 'a', namespace: 'n', collection: 'c', answer })
    }
    const row = census.drain(1).top[0]
    expect(row?.calls).toBe(33)
    expect(row?.sampled).toBe(3) // calls 1, 17 and 33
    expect(row?.answerBytes).toBe(one * 33)
    expect(row?.rows).toBe(33)
  })

  it('a non-array answer has no row count and a failed measurement is null, never 0', () => {
    const census = createSettingsQueryCensus()
    const cyclic: Record<string, unknown> = {}
    cyclic['self'] = cyclic
    census.record({
      caller: 'a',
      namespace: 'n',
      collection: 'c',
      answer: cyclic,
    })
    const window = census.drain(5)
    expect(window.top[0]).toMatchObject({
      calls: 1,
      rows: 0,
      rowsUnmeasured: 1,
      sampled: 0,
      answerBytes: null,
    })
    expect(formatSettingsQueryWindow(window)).toContain('sampled estimate')
    expect(formatSettingsQueryWindow(window)).toContain('~n/a')
    expect(measureAnswer(cyclic)).toBeNull()
  })

  it('a window starts empty after a drain', () => {
    const census = createSettingsQueryCensus()
    census.record({ caller: 'a', namespace: 'n', collection: 'c', answer: [] })
    census.drain(5)
    const next = census.drain(5)
    expect(next.totalCalls).toBe(0)
    expect(formatSettingsQueryWindow(next)).toBeNull()
  })

  it('is bounded: keys past the cap fold into overflow, still counted', () => {
    const census = createSettingsQueryCensus(3)
    for (let i = 0; i < 10; i += 1) {
      census.record({
        caller: `c${i}`,
        namespace: 'n',
        collection: 'x',
        answer: [],
      })
    }
    // A key already kept keeps its own slot after the cap is reached.
    census.record({
      caller: 'c0',
      namespace: 'n',
      collection: 'x',
      answer: [],
    })
    const window = census.drain(10)
    expect(window.keys).toBe(3)
    expect(window.top).toHaveLength(3)
    expect(window.overflowCalls).toBe(7)
    expect(window.totalCalls).toBe(11)
    expect(window.top.some((r) => r.caller === SETTINGS_QUERY_OVERFLOW)).toBe(false)
    expect(window.top.find((r) => r.caller === 'c0')?.calls).toBe(2)
  })
})

function fakeEngine(
  queryAnswer: Awaited<ReturnType<IDataStoreProvider['query']>>,
): IDataStoreProvider {
  const ok =
    <T>(value: T) =>
    (): Promise<T> =>
      Promise.resolve(value)
  return {
    getEngineInfo: ok({
      engineId: 'sqlite',
      kind: 'relational' as const,
      displayName: 'sqlite',
    }),
    get: ok(undefined),
    set: ok(undefined),
    query: ok(queryAnswer),
    insert: ok({ id: 1 }),
    upsert: ok({ id: 1 }),
    insertMany: ok({ inserted: 0 }),
    upsertMany: ok({ upserted: 0 }),
    transact: ok({ applied: true }),
    update: ok(undefined),
    delete: ok(undefined),
    deleteWhere: ok({ deleted: 0 }),
    updateWhere: ok({ updated: 0 }),
    count: ok(0),
    aggregate: ok({ count: 0, values: {} }),
    histogram: ok([]),
    isEmpty: ok(true),
    declareCollection: ok(undefined),
  }
}

describe('the dispatcher feeds the census and leaves the answer alone', () => {
  it('records the caller stamp, namespace, collection and answer size', async () => {
    const census = createSettingsQueryCensus()
    const answer: Awaited<ReturnType<IDataStoreProvider['query']>> = []
    const dispatch = createDataStoreDispatch(() => [fakeEngine(answer)], undefined, census)
    const input = {
      namespace: 'ns',
      collection: 'col',
      callerAddonId: 'child-1',
    }
    const result = await dispatch.query(input)
    expect(result).toBe(answer)
    const row = census.drain(5).top[0]
    expect(row).toMatchObject({
      caller: 'child-1',
      namespace: 'ns',
      collection: 'col',
      calls: 1,
    })
    expect(row?.answerBytes).toBe(JSON.stringify(answer).length)
    expect(row?.rows).toBe(0)
  })
})
