// @vitest-environment jsdom
/** A mark and a re-read of the list that cross on the way (planning#1600), with the answers in either order. */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Call {
  readonly method: string
  readonly answer: (value: unknown) => Promise<void>
  readonly fail: () => Promise<void>
}
const calls = vi.hoisted(() => [] as Call[])
const client = vi.hoisted(() => {
  const call = (_cap: string, method: string): Promise<unknown> =>
    new Promise((resolve, reject) => {
      calls.push({
        method,
        answer: (value) => act(async () => resolve(value)),
        fail: () => act(async () => reject(new Error('offline'))),
      })
    })
  return { query: call, mutate: call }
})
const notice = vi.hoisted(() => () => undefined)
vi.mock('@dominevo/viewer-kit', () => ({
  useCapClient: () => client,
  useNotice: () => notice,
  useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
  useKitFrameActive: () => true,
}))

import { useInboxList, useInboxMarks, useInboxUnread, useInboxWrites } from '../inbox-api.js'
import { DEFAULT_INBOX_FILTERS, inboxQueryKey, type InboxFilters } from '../inbox-model.js'
import { READ_DWELL_MS } from '../inbox-read-on-view.js'
import type { InboxEntry } from '../inbox-schemas.js'
import { useReadOnView } from '../use-read-on-view.js'

const row = (id: string): InboxEntry => ({
  id,
  at: 1,
  title: id,
  body: '',
  kind: 'k',
  read: false,
  group: { id: 'g1', name: 'Home' },
})
const page = (...ids: string[]): object => ({
  unchanged: false,
  revision: 'r',
  entries: ids.map(row),
})
const counts = (total: number): object => ({
  total,
  groups: [{ groupId: 'g1', name: 'Home', unread: total }],
})
const MARKED = { updated: 1, notFound: [] }

let now: {
  readonly list: ReturnType<typeof useInboxList>
  readonly unread: ReturnType<typeof useInboxUnread>
  readonly writes: ReturnType<typeof useInboxWrites>
  readonly seen: ReturnType<typeof useReadOnView<InboxEntry>>
}
function Tab({ filters }: { readonly filters: InboxFilters }): null {
  const marks = useInboxMarks()
  const list = useInboxList(filters, marks)
  const unread = useInboxUnread(marks)
  const { paging, setPaging, listKey } = list
  const writes = useInboxWrites(
    paging,
    setPaging,
    unread.set,
    filters.order,
    inboxQueryKey(filters),
    marks,
    list.reload,
  )
  const seen = useReadOnView<InboxEntry>({
    entries: paging.entries,
    idsOf: (e) => [e.id],
    send: writes.markSeen,
    listKey,
    canGrow: true,
    selecting: false,
    covered: false,
  })
  now = { list, unread, writes, seen }
  return null
}

let root: Root
const draw = (over: Partial<InboxFilters> = {}): void =>
  act(() =>
    root.render(React.createElement(Tab, { filters: { ...DEFAULT_INBOX_FILTERS, ...over } })),
  )
/** The newest call of a method that was not answered by the spec yet. */
const last = (method: string): Call => {
  const found = calls.findLast((c) => c.method === method)
  if (found === undefined) throw new Error(`no ${method}`)
  return found
}
const count = (method: string): number => calls.filter((c) => c.method === method).length
const flags = (): unknown[] => now.list.paging.entries.map((e) => [e.id, e.read])
const total = (): unknown => (now.unread.unread.kind === 'ready' ? now.unread.unread.total : null)
const lookAt = async (id: string): Promise<void> => {
  act(() => {
    now.seen.listProps.onScrollBeginDrag?.()
    now.seen.listProps.viewabilityConfigCallbackPairs?.[0]?.onViewableItemsChanged({
      viewableItems: [{ item: row(id) }],
    })
  })
  await act(async () => void (await vi.advanceTimersByTimeAsync(READ_DWELL_MS)))
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  calls.length = 0
  root = createRoot(document.createElement('div'))
  draw()
  await last('getOwnHistory').answer(page('a', 'b'))
  await last('getOwnUnread').answer(counts(5))
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('filters that change while a mark is on its way', () => {
  it.each([
    ['the mark lands first', ['mark', 'page']],
    ['the list answers first', ['page', 'mark']],
  ])('keep what was seen read when %s', async (_name, order) => {
    await lookAt('a')
    // The batch leaves with the change itself, when the list is already the next one's.
    draw({ withMedia: true })
    expect(count('markOwnRead')).toBe(1)
    const [mark, list] = [last('markOwnRead'), last('getOwnHistory')]
    for (const which of order) {
      if (which === 'mark') await mark.answer(MARKED)
      else await list.answer(page('a', 'b'))
    }
    expect(flags()).toEqual([
      ['a', true],
      ['b', false],
    ])
    expect(total()).toBe(4)
  })

  it('put it back when the hub refuses the mark after the list answered', async () => {
    await lookAt('a')
    draw({ withMedia: true })
    await last('getOwnHistory').answer(page('a', 'b'))
    await last('markOwnRead').fail()
    expect(flags()[0]).toEqual(['a', false])
    expect(total()).toBe(5)
  })

  it('take the list as it is when the hub had refused the mark before it answered', async () => {
    await lookAt('a')
    draw({ withMedia: true })
    await last('markOwnRead').fail()
    await last('getOwnHistory').answer(page('a', 'b'))
    expect(flags()[0]).toEqual(['a', false])
  })
})

describe('a pull to refresh while a mark is on its way', () => {
  const refresh = (): void =>
    act(() => {
      now.seen.flush()
      now.list.reload()
      now.unread.reload()
    })
  it.each([
    ['the mark lands first', ['mark', 'reads']],
    ['the reads answer first', ['reads', 'mark']],
  ])('keeps the row and the counts right when %s', async (_name, order) => {
    await lookAt('a')
    refresh()
    const mark = last('markOwnRead')
    const reads = [last('getOwnHistory'), last('getOwnUnread')]
    for (const which of order) {
      if (which === 'mark') await mark.answer(MARKED)
      else {
        await reads[0]?.answer(page('a', 'b'))
        await reads[1]?.answer(counts(5))
      }
    }
    expect(flags()[0]).toEqual(['a', true])
    expect(total()).toBe(4)
    // What the crossed count holds is not known: the hub is asked once more, and that answer stands.
    expect(count('getOwnUnread')).toBe(3)
    await last('getOwnUnread').answer(counts(7))
    expect(total()).toBe(7)
  })

  it('believes a list that nothing crossed', async () => {
    await act(async () => void now.writes.mark([row('a')], true))
    await last('markOwnRead').answer(MARKED)
    refresh()
    await last('getOwnHistory').answer(page('a', 'b'))
    await last('getOwnUnread').answer(counts(5))
    expect(flags()[0]).toEqual(['a', false])
    expect(total()).toBe(5)
    expect(count('getOwnUnread')).toBe(2)
  })
})

describe('an older page asked while a mark is on its way', () => {
  it('does not bring the entry back unread', async () => {
    act(() => now.list.setPaging((prev) => ({ ...prev, nextCursor: 'c' })))
    act(() => now.list.loadMore())
    await act(async () => void now.writes.mark([row('z')], true))
    await last('markOwnRead').answer(MARKED)
    await last('getOwnHistory').answer(page('z'))
    expect(flags().at(-1)).toEqual(['z', true])
  })
})

describe('a delete on its way', () => {
  const DELETED = { deleted: 1, notFound: [] }
  const ids = (): string[] => now.list.paging.entries.map((e) => e.id)
  const deleteA = (): Promise<void> => act(async () => void now.writes.remove([row('a')]))
  const refresh = (): void => act(() => now.list.reload())

  it.each([
    ['the delete lands first', ['delete', 'page']],
    ['the list answers first', ['page', 'delete']],
  ])('a list read across it does not bring the entry back when %s', async (_name, order) => {
    await deleteA()
    refresh()
    const [gone, list] = [last('deleteOwn'), last('getOwnHistory')]
    for (const which of order) {
      if (which === 'delete') await gone.answer(DELETED)
      else await list.answer(page('a', 'b'))
    }
    expect(ids()).toEqual(['b'])
    expect(count('getOwnHistory')).toBe(2)
  })

  it('an older page read across it does not bring the entry back', async () => {
    act(() => now.list.setPaging((prev) => ({ ...prev, nextCursor: 'c' })))
    act(() => now.list.loadMore())
    await deleteA()
    await last('deleteOwn').answer(DELETED)
    await last('getOwnHistory').answer(page('a', 'z'))
    expect(ids()).toEqual(['b', 'z'])
  })

  it('a refused one gives the entry back also to a list asked with other filters since', async () => {
    await deleteA()
    draw({ withMedia: true })
    await last('getOwnHistory').answer(page('a', 'b'))
    expect(ids()).toEqual(['b'])
    await last('deleteOwn').fail()
    expect(count('getOwnHistory')).toBe(3)
    await last('getOwnHistory').answer(page('a', 'b'))
    expect(ids()).toEqual(['a', 'b'])
  })

  it('a list asked after a refusal is taken as it is, and not asked again', async () => {
    await deleteA()
    await last('deleteOwn').fail()
    refresh()
    await last('getOwnHistory').answer(page('a', 'b'))
    expect(ids()).toEqual(['a', 'b'])
    expect(count('getOwnHistory')).toBe(2)
  })
})
