import type { AuditRow, AuditSourcePage, AuditSourceQuery } from '@dominevo/types'
import { pageAuditRows } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type AuditSourceHandle, aggregateAudit } from '../audit-aggregator.js'

function row(source: string, id: string, at: number, extra: Partial<AuditRow> = {}): AuditRow {
  return { id, at, source, action: 'x', actorUserId: 'system', outcome: 'ok', ...extra }
}

/** A source that holds `rows` and answers the way a real owner does: filtered, newest first, cursor, limit. */
function memorySource(
  id: string,
  rows: readonly AuditRow[],
): AuditSourceHandle & {
  readonly queries: AuditSourceQuery[]
} {
  const queries: AuditSourceQuery[] = []
  return {
    id,
    queries,
    listAudit: async (query): Promise<AuditSourcePage> => {
      queries.push(query)
      return pageAuditRows(rows, query)
    },
  }
}

const failing = (id: string, message: string): AuditSourceHandle => ({
  id,
  listAudit: async () => {
    throw new Error(message)
  },
})

describe('aggregateAudit', () => {
  it('merges every source by `at`, newest first, stamping the source id', async () => {
    const a = memorySource('local-auth', [
      row('local-auth', 'a1', 100),
      row('local-auth', 'a2', 300),
    ])
    const b = memorySource('media-library', [row('media-library', 'b1', 200)])
    const result = await aggregateAudit([a, b], { limit: 10 }, 1_000)
    expect(result.rows.map((r) => r.id)).toEqual(['a2', 'b1', 'a1'])
    expect(result.nextCursor).toBeNull()
    expect(result.unanswered).toEqual([])
  })

  it('a source cannot sign a row as another owner', async () => {
    const liar = memorySource('media-library', [row('keychain', 'x1', 100)])
    const result = await aggregateAudit([liar], { limit: 10 }, 1_000)
    expect(result.rows[0]?.source).toBe('media-library')
  })

  it('pages with a cursor per source and loses no row across pages', async () => {
    const a = memorySource(
      'a',
      [1, 4, 7, 10].map((n) => row('a', `a${n}`, n)),
    )
    const b = memorySource(
      'b',
      [2, 3, 8, 9].map((n) => row('b', `b${n}`, n)),
    )
    const first = await aggregateAudit([a, b], { limit: 3 }, 1_000)
    expect(first.rows.map((r) => r.id)).toEqual(['a10', 'b9', 'b8'])
    expect(first.nextCursor).not.toBeNull()
    const second = await aggregateAudit([a, b], { limit: 3, cursor: first.nextCursor ?? {} }, 1_000)
    expect(second.rows.map((r) => r.id)).toEqual(['a7', 'a4', 'b3'])
    const third = await aggregateAudit([a, b], { limit: 3, cursor: second.nextCursor ?? {} }, 1_000)
    expect(third.rows.map((r) => r.id)).toEqual(['b2', 'a1'])
    expect(third.nextCursor).toBeNull()
  })

  it('a source with rows but none on this page stays active from the newest', async () => {
    const newer = memorySource('newer', [row('newer', 'n1', 900), row('newer', 'n2', 800)])
    const older = memorySource('older', [row('older', 'o1', 10)])
    const first = await aggregateAudit([newer, older], { limit: 2 }, 1_000)
    expect(first.rows.map((r) => r.id)).toEqual(['n1', 'n2'])
    expect(first.nextCursor).toEqual({ older: null })
    const second = await aggregateAudit(
      [newer, older],
      { limit: 2, cursor: first.nextCursor ?? {} },
      1_000,
    )
    expect(second.rows.map((r) => r.id)).toEqual(['o1'])
    expect(second.nextCursor).toBeNull()
  })

  it('names a source that did not answer instead of reading as no rows, and keeps its cursor', async () => {
    const ok = memorySource('local-auth', [row('local-auth', 'a1', 100)])
    const result = await aggregateAudit(
      [ok, failing('media-library', 'boom')],
      { limit: 10 },
      1_000,
    )
    expect(result.rows.map((r) => r.id)).toEqual(['a1'])
    expect(result.unanswered).toEqual([{ source: 'media-library', reason: 'boom' }])
    expect(result.nextCursor).toEqual({ 'media-library': null })
  })

  it('a source that never answers is cut at the timeout', async () => {
    const hung: AuditSourceHandle = { id: 'hung', listAudit: () => new Promise(() => {}) }
    const ok = memorySource('a', [row('a', 'a1', 1)])
    const result = await aggregateAudit([ok, hung], { limit: 5 }, 20)
    expect(result.rows).toHaveLength(1)
    expect(result.unanswered.map((u) => u.source)).toEqual(['hung'])
  })

  it('asks only the named source and passes the filters through', async () => {
    const a = memorySource('a', [row('a', 'a1', 5)])
    const b = memorySource('b', [row('b', 'b1', 5)])
    const result = await aggregateAudit(
      [a, b],
      { limit: 5, source: 'b', action: 'x', outcome: 'ok', since: 1 },
      1_000,
    )
    expect(result.rows.map((r) => r.id)).toEqual(['b1'])
    expect(a.queries).toHaveLength(0)
    expect(b.queries[0]).toMatchObject({ action: 'x', outcome: 'ok', since: 1 })
  })

  it('a continuation skips a source the previous page exhausted', async () => {
    const a = memorySource('a', [row('a', 'a1', 5)])
    const b = memorySource('b', [row('b', 'b1', 4)])
    await aggregateAudit([a, b], { limit: 5, cursor: { b: null } }, 1_000)
    expect(a.queries).toHaveLength(0)
    expect(b.queries).toHaveLength(1)
  })
})
