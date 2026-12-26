// @vitest-environment jsdom
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const notice = vi.fn()
const mutate = vi.fn()
const shown = vi.fn()
const frame = { active: true }
const client = { mutate, query: vi.fn() }
vi.mock('@dominevo/viewer-kit', () => ({
  useCapClient: () => client,
  useNotice: () => notice,
  useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
  useKitFrameActive: () => frame.active,
}))

import { useInboxMarks, useInboxWrites } from '../inbox-api.js'
import { INITIAL_PAGING, type InboxPaging, type InboxUnread } from '../inbox-model.js'
import { READ_DWELL_MS, READ_SETTLE_MS, SHORT_LIST_DWELL_MS } from '../inbox-read-on-view.js'
import type { InboxEntry } from '../inbox-schemas.js'
import { useReadOnView } from '../use-read-on-view.js'

const entry = (id: string): InboxEntry => ({
  id,
  at: 1,
  title: id,
  body: '',
  kind: 'device-event',
  read: false,
  group: { id: 'g1', name: 'Home' },
})
const COUNTS: InboxUnread = {
  kind: 'ready',
  total: 5,
  groups: [{ groupId: 'g1', name: 'Home', unread: 4 }],
}

interface Seen {
  paging: InboxPaging
  unread: InboxUnread
  list: ReturnType<typeof useReadOnView<InboxEntry>>['listProps']
}
let seen: Seen
function List({
  listKey,
  canGrow = false,
}: {
  readonly listKey: string
  readonly canGrow?: boolean
}): null {
  const [paging, setPaging] = useState<InboxPaging>({
    ...INITIAL_PAGING,
    phase: 'ready',
    entries: [entry('a'), entry('b')],
  })
  const [unread, setUnread] = useState<InboxUnread>(COUNTS)
  const marks = useInboxMarks()
  const writes = useInboxWrites(paging, setPaging, setUnread, 'newest', listKey, marks, vi.fn())
  const { listProps } = useReadOnView<InboxEntry>({
    entries: paging.entries,
    idsOf: (e) => [e.id],
    send: writes.markSeen,
    listKey,
    canGrow,
    selecting: false,
    covered: false,
    onShown: shown,
  })
  seen = { paging, unread, list: listProps }
  return null
}

let root: Root
const draw = (listKey = 'k1', canGrow = false): void =>
  act(() => root.render(React.createElement(List, { listKey, canGrow })))
/** The list reports by its two rules: half of the row (0), half of the screen (1). */
const show = (ids: readonly string[], rule: 0 | 1 = 0): void =>
  seen.list.viewabilityConfigCallbackPairs?.[rule]?.onViewableItemsChanged({
    viewableItems: ids.map((id) => ({ item: entry(id) })),
  })
const wait = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
/** The entry comes in view under a moving list and stays long enough to be seen. */
const scrollPast = async (id: string): Promise<void> => {
  act(() => {
    seen.list.onScrollBeginDrag?.()
    show([id])
  })
  await wait(READ_DWELL_MS)
}
const sentIds = (): unknown[] => mutate.mock.calls.map((call) => call[2])

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  notice.mockReset()
  shown.mockReset()
  mutate.mockReset().mockResolvedValue({ updated: 1, notFound: [] })
  frame.active = true
  root = createRoot(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the History list marks what was shown', () => {
  it('marks it read where it stands, and takes it off the counts', async () => {
    draw()
    await scrollPast('a')
    await wait(READ_SETTLE_MS)
    expect(sentIds()).toEqual([{ ids: ['a'], read: true }])
    expect(seen.paging.entries.map((e) => [e.id, e.read])).toEqual([
      ['a', true],
      ['b', false],
    ])
    expect(seen.unread).toMatchObject({ total: 4, groups: [{ unread: 3 }] })
  })

  it('puts the entry and the counts back when the hub refuses, without a message', async () => {
    mutate.mockRejectedValue(new Error('offline'))
    draw()
    await scrollPast('a')
    await wait(READ_SETTLE_MS)
    expect(seen.paging.entries.map((e) => e.read)).toEqual([false, false])
    expect(seen.unread).toEqual(COUNTS)
    expect(notice).not.toHaveBeenCalled()
  })

  it.each([
    ['closes', () => act(() => root.unmount())],
    ['changes its filters', () => draw('k2')],
    [
      'is left for another app',
      () => {
        frame.active = false
        draw()
      },
    ],
  ])('sends what was waiting when the list %s', async (_name, leave) => {
    draw()
    await scrollPast('a')
    expect(sentIds()).toEqual([])
    leave()
    expect(sentIds()).toEqual([{ ids: ['a'], read: true }])
    await wait(60_000)
    expect(mutate).toHaveBeenCalledTimes(1)
  })

  it('counts a list that fits the screen as seen, unless an older page is still to come', async () => {
    const layout = { x: 0, y: 0, width: 390, height: 800 }
    draw('k1', true)
    act(() => {
      seen.list.onLayout?.({ nativeEvent: { layout } })
      seen.list.onContentSizeChange?.(390, 300)
      show(['a'])
    })
    await wait(SHORT_LIST_DWELL_MS)
    expect(sentIds()).toEqual([])
    draw('k1', false)
    await wait(SHORT_LIST_DWELL_MS)
    expect(sentIds()).toEqual([{ ids: ['a'], read: true }])
  })

  it('counts a card taller than the screen once it fills half of the screen', async () => {
    draw()
    act(() => {
      seen.list.onScrollBeginDrag?.()
      show([], 0)
      show(['b'], 1)
    })
    expect(shown).toHaveBeenLastCalledWith(['b'])
    await wait(READ_SETTLE_MS)
    expect(sentIds()).toEqual([{ ids: ['b'], read: true }])
  })

  it('lets the list report at once, and measures the time itself', async () => {
    draw()
    for (const pair of seen.list.viewabilityConfigCallbackPairs ?? [])
      expect(pair.viewabilityConfig.minimumViewTime ?? 0).toBe(0)
    act(() => {
      seen.list.onScrollBeginDrag?.()
      show(['a'])
    })
    await wait(READ_DWELL_MS / 2)
    act(() => show(['b']))
    await wait(READ_SETTLE_MS)
    expect(sentIds()).toEqual([{ ids: ['b'], read: true }])
  })

  it('forgets what the earlier list had on screen when the filters change', async () => {
    draw()
    act(() => show(['a'], 1))
    draw('k2')
    act(() => {
      seen.list.onScrollBeginDrag?.()
      show(['b'], 0)
    })
    expect(shown).toHaveBeenLastCalledWith(['b'])
    await wait(READ_SETTLE_MS)
    expect(sentIds()).toEqual([{ ids: ['b'], read: true }])
  })

  it('hands the list the same callbacks at every render', () => {
    draw()
    const first = seen.list
    draw('k2')
    expect(seen.list).toBe(first)
  })
})
