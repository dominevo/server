import { describe, expect, it } from 'vitest'
import {
  DEFAULT_INBOX_FILTERS,
  INITIAL_PAGING,
  applyCustomRange,
  buildInboxQuery,
  flippedBy,
  restoreIfCurrent,
  formatIsoDay,
  groupByDay,
  groupUnread,
  inboxQueryKey,
  inboxView,
  pagingFailed,
  pagingLoaded,
  parseDeliveryTarget,
  parseIsoDay,
  periodBounds,
  removeEntries,
  resetSheet,
  restoreEntries,
  setRead,
  sheetFilterCount,
  toggleSelected,
  unreadAfter,
  type InboxFilters,
  type InboxUnread,
} from '../inbox-model.js'
import type { InboxEntry } from '../inbox-schemas.js'

const NOW = new Date(2026, 11, 23, 15, 30).getTime() // Wednesday 23 Dec 2026, local
function entry(id: string, at: number, extra: Partial<InboxEntry> = {}): InboxEntry {
  return { id, at, title: id, body: '', kind: 'rule', ...extra }
}
const withFilters = (patch: Partial<InboxFilters>): InboxFilters => ({
  ...DEFAULT_INBOX_FILTERS,
  ...patch,
})

describe('the request the hub filters on', () => {
  it('names nothing the person did not choose', () => {
    expect(buildInboxQuery(DEFAULT_INBOX_FILTERS, null, NOW)).toEqual({ limit: 20 })
  })

  it('sends every filter to the hub, never trims a loaded page', () => {
    const q = buildInboxQuery(
      withFilters({
        groupId: 'g1',
        unread: true,
        withMedia: true,
        critical: true,
        search: '  door ',
        order: 'oldest',
      }),
      'cur',
      NOW,
    )
    expect(q).toEqual({
      limit: 20,
      cursor: 'cur',
      groupId: 'g1',
      unread: true,
      withMedia: true,
      critical: true,
      search: 'door',
      order: 'oldest',
    })
  })

  it('omits a blank search and an order that is the default', () => {
    const q = buildInboxQuery(withFilters({ search: '   ', order: 'newest' }), null, NOW)
    expect(q).not.toHaveProperty('search')
    expect(q).not.toHaveProperty('order')
  })

  it('turns a period into since / until on the local calendar', () => {
    expect(periodBounds(withFilters({ period: 'always' }), NOW)).toEqual({})
    expect(periodBounds(withFilters({ period: 'today' }), NOW)).toEqual({
      since: new Date(2026, 11, 23).getTime(),
    })
    // The week starts on Monday.
    expect(periodBounds(withFilters({ period: 'week' }), NOW)).toEqual({
      since: new Date(2026, 11, 21).getTime(),
    })
    expect(periodBounds(withFilters({ period: 'month' }), NOW)).toEqual({
      since: new Date(2026, 11, 1).getTime(),
    })
  })

  it('makes a custom range inclusive of its last day', () => {
    const from = new Date(2026, 11, 1).getTime()
    const to = new Date(2026, 11, 3).getTime()
    expect(
      periodBounds(withFilters({ period: 'custom', customFrom: from, customTo: to }), NOW),
    ).toEqual({
      since: from,
      until: new Date(2026, 11, 3, 23, 59, 59, 999).getTime(),
    })
    expect(
      periodBounds(withFilters({ period: 'custom', customFrom: null, customTo: null }), NOW),
    ).toEqual({})
  })

  it('keys the list by what the hub was asked, so a cursor is never reused across filters', () => {
    const a = inboxQueryKey(withFilters({ groupId: 'g1' }))
    expect(a).not.toBe(inboxQueryKey(withFilters({ groupId: 'g2' })))
    expect(a).not.toBe(inboxQueryKey(withFilters({ groupId: 'g1', order: 'oldest' })))
    expect(a).toBe(inboxQueryKey(withFilters({ groupId: 'g1' })))
  })

  it('counts the sheet filters and resets only them', () => {
    expect(sheetFilterCount(DEFAULT_INBOX_FILTERS)).toBe(0)
    const f = withFilters({ period: 'week', order: 'oldest', groupId: 'g1', search: 'porch' })
    expect(sheetFilterCount(f)).toBe(2)
    const all = { ...f, unread: true, withMedia: true, critical: true }
    expect(sheetFilterCount(all)).toBe(5)
    expect(resetSheet(all)).toEqual({ ...DEFAULT_INBOX_FILTERS, groupId: 'g1', search: 'porch' })
  })
})

describe('cursor paging', () => {
  it('replaces on the first page and appends, without duplicates, on the next', () => {
    const first = pagingLoaded(
      INITIAL_PAGING,
      { entries: [entry('a', 3), entry('b', 2)], nextCursor: 'c1' },
      'replace',
    )
    expect(first.nextCursor).toBe('c1')
    const next = pagingLoaded(
      first,
      { entries: [entry('b', 2), entry('c', 1)], nextCursor: undefined },
      'append',
    )
    expect(next.entries.map((e) => e.id)).toEqual(['a', 'b', 'c'])
    expect(next.nextCursor).toBeNull()
    expect(inboxView(next)).toBe('list')
  })

  it('reads an empty page WITH a cursor as "keep loading", never as no results', () => {
    const p = pagingLoaded(INITIAL_PAGING, { entries: [], nextCursor: 'c1' }, 'replace')
    expect(inboxView(p)).toBe('keep-loading')
    const done = pagingLoaded(p, { entries: [], nextCursor: undefined }, 'append')
    expect(inboxView(done)).toBe('empty')
  })

  it('tells loading, failed and empty apart', () => {
    expect(inboxView(INITIAL_PAGING)).toBe('loading')
    expect(inboxView(pagingFailed(INITIAL_PAGING, 'first'))).toBe('failed')
    const ready = pagingLoaded(
      INITIAL_PAGING,
      { entries: [entry('a', 1)], nextCursor: 'c' },
      'replace',
    )
    // A failed next page keeps what was loaded.
    const moreFailed = pagingFailed(ready, 'more')
    expect(inboxView(moreFailed)).toBe('list')
    expect(moreFailed.more).toBe('failed')
    // An empty page with a cursor whose next page failed is a failure, not an endless spinner.
    const stuck = pagingFailed(
      pagingLoaded(INITIAL_PAGING, { entries: [], nextCursor: 'c' }, 'replace'),
      'more',
    )
    expect(inboxView(stuck)).toBe('failed')
  })
})

describe('optimistic marks and deletes', () => {
  const list = [
    entry('a', 3, { read: false }),
    entry('b', 2, { read: true }),
    entry('c', 1, { read: false }),
  ]

  it('reports only the rows whose state really changed, so a rollback undoes exactly those', () => {
    const marked = setRead(list, ['a', 'b'], true)
    expect(marked.changed.map((e) => e.id)).toEqual(['a'])
    expect(marked.entries.map((e) => e.read)).toEqual([true, true, false])
    const back = setRead(
      marked.entries,
      marked.changed.map((e) => e.id),
      false,
    )
    expect(back.entries).toEqual(list)
  })

  it('removes rows and puts them back where they were on rollback, in either order', () => {
    const removed = removeEntries(list, ['a', 'c'])
    expect(removed.entries.map((e) => e.id)).toEqual(['b'])
    expect(restoreEntries(removed.entries, removed.removed, 'newest')).toEqual(list)
    const oldest = [...list].reverse()
    const r2 = removeEntries(oldest, ['a'])
    expect(restoreEntries(r2.entries, r2.removed, 'oldest')).toEqual(oldest)
  })
})

describe('the unread counts', () => {
  const ready: InboxUnread = {
    kind: 'ready',
    total: 5,
    groups: [
      { groupId: 'g1', name: 'Door', unread: 3 },
      { groupId: 'g2', name: 'Yard', unread: 0 },
    ],
  }

  it('reads a failed or unanswered count as unknown, never as 0', () => {
    expect(groupUnread({ kind: 'failed' }, null)).toBeNull()
    expect(groupUnread({ kind: 'loading' }, 'g1')).toBeNull()
    expect(groupUnread(ready, null)).toBe(5)
    expect(groupUnread(ready, 'g2')).toBe(0)
    expect(groupUnread(ready, 'gone')).toBeNull()
  })

  it('follows an optimistic read by group and never goes below zero', () => {
    const next = unreadAfter(
      ready,
      [entry('a', 1, { group: { id: 'g1', name: 'Door' } }), entry('b', 1)],
      -1,
    )
    expect(next).toEqual({
      ...ready,
      total: 3,
      groups: [{ groupId: 'g1', name: 'Door', unread: 2 }, ready.groups[1]],
    })
    expect(unreadAfter({ kind: 'failed' }, [entry('a', 1)], -1)).toEqual({ kind: 'failed' })
    expect(
      groupUnread(
        unreadAfter(
          ready,
          Array.from({ length: 9 }, (_, i) => entry(`x${i}`, 1)),
          -1,
        ),
        null,
      ),
    ).toBe(0)
  })
})

describe('days and selection', () => {
  it('groups by local day, newest day first as given, labelled today / yesterday / date', () => {
    const days = groupByDay(
      [
        entry('a', NOW - 1000),
        entry('b', new Date(2026, 11, 22, 8).getTime()),
        entry('c', new Date(2026, 11, 20, 8).getTime()),
      ],
      NOW,
    )
    expect(days.map((d) => d.kind)).toEqual(['today', 'yesterday', 'date'])
    expect(days.map((d) => d.entries.length)).toEqual([1, 1, 1])
  })

  it('toggles a selection', () => {
    expect(toggleSelected(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleSelected(['a', 'b'], 'a')).toEqual(['b'])
  })
})

describe('the launch target', () => {
  it('opens a delivery by its reference and nothing else', () => {
    expect(parseDeliveryTarget('delivery:dlv_abc')).toBe('dlv_abc')
    expect(parseDeliveryTarget('delivery:')).toBeNull()
    expect(parseDeliveryTarget('camera:12')).toBeNull()
    expect(parseDeliveryTarget(undefined)).toBeNull()
  })
})

describe('custom dates', () => {
  it('reads a real local day and refuses anything else', () => {
    expect(parseIsoDay('2026-12-03')).toBe(new Date(2026, 11, 3).getTime())
    expect(parseIsoDay(' 2026-12-03 ')).toBe(new Date(2026, 11, 3).getTime())
    expect(parseIsoDay('2026-02-30')).toBeNull()
    expect(parseIsoDay('3/12/2026')).toBeNull()
    expect(parseIsoDay('')).toBeNull()
  })

  it('writes back what it reads', () => {
    expect(formatIsoDay(parseIsoDay('2026-12-03'))).toBe('2026-12-03')
    expect(formatIsoDay(null)).toBe('')
  })
})

describe('entries outside the loaded page', () => {
  it('flippedBy names the entries that change, from the entries themselves', () => {
    const open = entry('opened-by-link', 1, { read: false })
    expect(flippedBy([open], true)).toEqual([open])
    expect(flippedBy([{ ...open, read: true }], true)).toEqual([])
    expect(flippedBy([entry('no-flag', 1)], true)).toHaveLength(1)
  })
})

describe('a rollback after the list changed', () => {
  const loaded = [entry('a', 30), entry('b', 10)]
  const gone = [entry('c', 20)]
  it('puts the rows back while the same query is on screen', () => {
    expect(restoreIfCurrent(loaded, gone, 'newest', 'q1', 'q1').map((e) => e.id)).toEqual([
      'a',
      'c',
      'b',
    ])
  })
  it('leaves a list alone when its filters changed meanwhile', () => {
    expect(restoreIfCurrent(loaded, gone, 'newest', 'q1', 'q2')).toBe(loaded)
  })
})

describe('the custom period', () => {
  const base = withFilters({ period: 'week' })
  it('applies two valid days', () => {
    const r = applyCustomRange(base, '2026-12-01', '2026-12-10')
    expect(r.error).toBeNull()
    expect(r.filters).toMatchObject({
      period: 'custom',
      customFrom: new Date(2026, 11, 1).getTime(),
      customTo: new Date(2026, 11, 10).getTime(),
    })
  })
  it('refuses an end before the start and keeps the filters as they were', () => {
    const r = applyCustomRange(base, '2026-12-10', '2026-12-01')
    expect(r.error).toBe('order')
    expect(r.filters).toBe(base)
  })
  it('refuses an invalid day and says which side', () => {
    expect(applyCustomRange(base, '2026-13-01', '').error).toBe('invalid-from')
    expect(applyCustomRange(base, '', 'tomorrow').error).toBe('invalid-to')
    expect(applyCustomRange(base, 'x', '').filters).toBe(base)
  })
  it('an open-ended range is a choice, two empty fields are no range', () => {
    expect(applyCustomRange(base, '2026-12-01', '').filters).toMatchObject({
      period: 'custom',
      customTo: null,
    })
    expect(applyCustomRange(base, '', '').filters).toMatchObject({
      period: 'always',
      customFrom: null,
      customTo: null,
    })
  })
})
