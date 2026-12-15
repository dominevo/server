import { describe, expect, it } from 'vitest'
import { NcHistoryEntrySchema } from '@dominevo/types/client'
import { HISTORY_PAGE_SIZE, type NcHistoryEntry } from '../nc-model.js'
import {
  applyHistoryPage,
  historyFiltersOf,
  historyRequest,
  historySelectionKey,
  selectionOfFilters,
} from '../history-paging.js'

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

const NOW = 1_000_000_000_000
const HOUR = 3_600_000
const DAY = 24 * HOUR

const page = (from: number, n: number): NcHistoryEntry[] =>
  Array.from({ length: n }, (_, i) => entry(`e${from + i}`, 1_000 - (from + i)))

describe('history paging', () => {
  it('asks the first page with no cursor', () => {
    expect(historyRequest(undefined, {}, NOW)).toEqual({ limit: HISTORY_PAGE_SIZE })
    expect(historyRequest(undefined, {}, NOW, undefined, false)).not.toHaveProperty('allUsers')
    expect(historyRequest(undefined, {}, NOW, undefined, true)).toEqual({
      limit: HISTORY_PAGE_SIZE,
      allUsers: true,
    })
  })

  it('asks Older with the oldest held row as the cursor', () => {
    const held = [entry('a', 500), entry('b', 400), entry('c', 450)]
    expect(historyRequest(held, {}, NOW)).toEqual({
      limit: HISTORY_PAGE_SIZE,
      until: 400,
      untilId: 'b',
    })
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

describe('history filters as request parameters', () => {
  it('sends every value of each chip', () => {
    expect(
      historyFiltersOf(
        {
          kind: ['track-end', 'system-event'],
          rule: ['r1'],
          target: ['t1', 't2'],
          camera: ['7', '9'],
          status: ['dead'],
        },
        NOW,
      ),
    ).toEqual({
      kind: ['track-end', 'system-event'],
      ruleId: ['r1'],
      targetId: ['t1', 't2'],
      deviceId: [7, 9],
      status: ['dead'],
    })
  })

  it('sends nothing for an empty chip and drops a value the hub would refuse', () => {
    expect(historyFiltersOf({}, NOW)).toEqual({})
    expect(historyFiltersOf({ kind: ['nope'], status: ['x'], camera: ['abc', ''] }, NOW)).toEqual(
      {},
    )
    expect(historyFiltersOf({ rule: [], camera: [] }, NOW)).toEqual({})
  })

  it('maps the age chips to a fire-time window as of now', () => {
    expect(historyFiltersOf({ when: ['hour'] }, NOW)).toEqual({ since: NOW - HOUR })
    expect(historyFiltersOf({ when: ['week'] }, NOW)).toEqual({ since: NOW - 7 * DAY })
    expect(historyFiltersOf({ when: ['older'] }, NOW)).toEqual({ until: NOW - 7 * DAY })
    // the ranges are cumulative: the widest bound of the chosen ones
    expect(historyFiltersOf({ when: ['hour', 'day'] }, NOW)).toEqual({ since: NOW - DAY })
    // "older" together with a recent range is unbounded below: nothing to push
    expect(historyFiltersOf({ when: ['hour', 'older'] }, NOW)).toEqual({})
  })

  it('puts the filters on the first page', () => {
    expect(historyRequest(undefined, { camera: ['7'], when: ['day'] }, NOW)).toEqual({
      limit: HISTORY_PAGE_SIZE,
      deviceId: [7],
      since: NOW - DAY,
    })
  })

  it('Older repeats the same filters, keeps the pinned now, and the cursor wins over the window bound', () => {
    const held = [entry('a', 500), entry('b', 400)]
    const selection = { rule: ['r1'], when: ['older'] }
    expect(historyRequest(held, selection, NOW)).toEqual({
      limit: HISTORY_PAGE_SIZE,
      ruleId: ['r1'],
      until: 400,
      untilId: 'b',
    })
    // the window of page 2 is the one of page 1: the same `now` gives the same `since`
    const recent = { when: ['hour'] }
    expect(historyRequest(held, recent, NOW)).toMatchObject({ since: NOW - HOUR })
    expect(historyRequest(held, recent, NOW + 5 * 60_000)).toMatchObject({
      since: NOW + 5 * 60_000 - HOUR,
    })
  })

  it('a cut page resumes where the hub says, even with nothing held', () => {
    expect(historyRequest([], { kind: ['track-end'] }, NOW, 123)).toEqual({
      limit: HISTORY_PAGE_SIZE,
      kind: ['track-end'],
      until: 123,
    })
    // a cut answer carries the resume point and says the page is not the end
    const cut = applyHistoryPage(undefined, { entries: [], truncated: true, resumeUntil: 123 })
    expect(cut).toMatchObject({ entries: [], more: true, cut: true, resumeUntil: 123 })
    // a complete answer does not
    expect(applyHistoryPage(undefined, { entries: page(0, 2) })).toMatchObject({
      cut: false,
      resumeUntil: undefined,
    })
  })

  it('keys a selection by what is pushed, so a clock tick does not reload', () => {
    expect(historySelectionKey({ kind: ['track-end'] })).toBe(
      historySelectionKey({ kind: ['track-end'], search: [] }),
    )
    expect(historySelectionKey({ kind: ['track-end'] })).not.toBe(historySelectionKey({}))
  })

  it('reads the selected chips back from the table model', () => {
    expect(
      selectionOfFilters([
        {
          id: 'kind',
          label: 'Kind',
          options: [
            { value: 'track-end', count: 2, selected: true },
            { value: 'object-event', count: 1, selected: false },
          ],
        },
        { id: 'status', label: 'Status', options: [{ value: 'sent', count: 3, selected: false }] },
      ]),
    ).toEqual({ kind: ['track-end'] })
  })
})
