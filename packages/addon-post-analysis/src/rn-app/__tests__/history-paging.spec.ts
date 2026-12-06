import { describe, expect, it } from 'vitest'
import { NcHistoryEntrySchema } from '@dominevo/types/client'
import { HISTORY_PAGE_SIZE, type NcHistoryEntry } from '../nc-model.js'
import { applyHistoryPage, historyRequest } from '../history-paging.js'

function entry(id: string, createdAt: number): NcHistoryEntry {
  return NcHistoryEntrySchema.parse({
    id,
    ruleId: 'r1',
    ruleName: 'Front door',
    delivery: 'immediate',
    targetId: 't1',
    deviceId: 7,
    recordKind: 'object-event',
    recordId: `rec-${id}`,
    status: 'sent',
    attempts: 1,
    createdAt,
    updatedAt: createdAt,
    subject: { className: 'person', zones: [], timestamp: createdAt },
  })
}

const page = (from: number, n: number): NcHistoryEntry[] =>
  Array.from({ length: n }, (_, i) => entry(`e${from + i}`, 1_000 - (from + i)))

describe('history paging', () => {
  it('asks the first page with no cursor', () => {
    expect(historyRequest(undefined)).toEqual({ limit: HISTORY_PAGE_SIZE })
  })

  it('asks Older with the oldest held row as the cursor', () => {
    const held = [entry('a', 500), entry('b', 400), entry('c', 450)]
    expect(historyRequest(held)).toEqual({ limit: HISTORY_PAGE_SIZE, until: 400, untilId: 'b' })
  })

  it('appends the older page without duplicating a row', () => {
    const held = page(0, HISTORY_PAGE_SIZE)
    const next = applyHistoryPage(held, { entries: [held[held.length - 1]!, ...page(100, 3)] })
    expect(next.entries).toHaveLength(HISTORY_PAGE_SIZE + 3)
  })

  it('replaces what is held on the first page', () => {
    const next = applyHistoryPage(undefined, { entries: page(0, 2) })
    expect(next.entries).toHaveLength(2)
  })

  it('stops at the end on a short page, continues on a full or truncated one', () => {
    expect(applyHistoryPage([], { entries: page(0, 3) }).more).toBe(false)
    expect(applyHistoryPage([], { entries: page(0, HISTORY_PAGE_SIZE) }).more).toBe(true)
    expect(applyHistoryPage([], { entries: page(0, 3), truncated: true }).more).toBe(true)
  })
})
