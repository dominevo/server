import { NC_OWN_INBOX_IDS_MAX } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createReadOnView,
  READ_BATCH_MAX,
  READ_SETTLE_MS,
  type ReadOnView,
  SHORT_LIST_DWELL_MS,
  WEB_SCROLL_MIN_PX,
} from '../inbox-read-on-view.js'
import type { InboxEntry } from '../inbox-schemas.js'

const entry = (id: string, read = false): InboxEntry => ({
  id,
  at: 1,
  title: id,
  body: '',
  kind: 'device-event',
  read,
})
const AROUND = { active: true, selecting: false, covered: false }

/** A list whose hub accepts (or refuses) every batch and marks what it accepted. */
function world(ids: readonly string[], positionsOnly = false) {
  let entries = ids.map((id) => entry(id))
  let accepts = true
  const sent: string[][] = []
  const model: ReadOnView = createReadOnView({
    entries: () => entries,
    positionsOnly,
    send: async (batch) => {
      sent.push(batch.map((e) => e.id))
      if (accepts) {
        const named = new Set(batch.map((e) => e.id))
        entries = entries.map((e) => (named.has(e.id) ? { ...e, read: true } : e))
      }
      return accepts
    },
  })
  return {
    model,
    sent,
    refuse: (on: boolean) => {
      accepts = !on
    },
    setEntries: (next: InboxEntry[]) => {
      entries = next
    },
  }
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('read on view: while the person scrolls', () => {
  it('sends everything that was in view in one batch, one second after the last movement', async () => {
    const w = world(['a', 'b', 'c', 'd'])
    w.model.visible(['a', 'b'])
    w.model.dragged()
    w.model.visible(['b', 'c'])
    await wait(READ_SETTLE_MS - 100)
    w.model.scrolledTo(300)
    await wait(READ_SETTLE_MS - 100)
    expect(w.sent).toEqual([])
    await wait(100)
    expect(w.sent).toEqual([['a', 'b', 'c']])
  })

  it('marks nothing without a scroll by the person, however long the list is looked at', async () => {
    const w = world(['a', 'b'])
    w.model.visible(['a'])
    w.model.scrolledTo(500)
    await wait(60_000)
    expect(w.sent).toEqual([])
  })

  it('starts a new collection after a batch: what stays in view is not sent twice', async () => {
    const w = world(['a', 'b', 'c'])
    w.model.visible(['a'])
    w.model.dragged()
    await wait(READ_SETTLE_MS)
    w.model.visible(['b'])
    await wait(60_000)
    expect(w.sent).toEqual([['a']])
    w.model.dragged()
    await wait(READ_SETTLE_MS)
    expect(w.sent).toEqual([['a'], ['b']])
  })

  it('leaves out what is already read', async () => {
    const w = world([])
    w.setEntries([entry('a', true), entry('b')])
    w.model.visible(['a', 'b'])
    w.model.dragged()
    await wait(READ_SETTLE_MS)
    expect(w.sent).toEqual([['b']])
  })

  it('names at most as many ids as the hub accepts', async () => {
    const ids = Array.from({ length: NC_OWN_INBOX_IDS_MAX + 1 }, (_, i) => `e${i}`)
    const w = world(ids)
    w.model.visible(ids)
    w.model.dragged()
    await wait(READ_SETTLE_MS)
    expect(READ_BATCH_MAX).toBe(NC_OWN_INBOX_IDS_MAX)
    expect(w.sent.map((b) => b.length)).toEqual([NC_OWN_INBOX_IDS_MAX, 1])
  })

  it('on the web, where no drag is heard, a real distance is a scroll and a reflow is not', async () => {
    const w = world(['a'], true)
    w.model.visible(['a'])
    w.model.scrolledTo(WEB_SCROLL_MIN_PX - 1)
    await wait(READ_SETTLE_MS)
    expect(w.sent).toEqual([])
    w.model.scrolledTo(WEB_SCROLL_MIN_PX)
    await wait(READ_SETTLE_MS)
    expect(w.sent).toEqual([['a']])
  })
})

describe('read on view: a refused batch', () => {
  it('is not retried by itself, and goes again with the next movement', async () => {
    const w = world(['a', 'b'])
    w.refuse(true)
    w.model.visible(['a'])
    w.model.dragged()
    await wait(60_000)
    expect(w.sent).toEqual([['a']])
    w.refuse(false)
    w.model.visible(['b'])
    w.model.dragged()
    await wait(READ_SETTLE_MS)
    expect(w.sent).toEqual([['a'], ['a', 'b']])
  })
})

describe('read on view: leaving', () => {
  it('sends what is waiting when the list closes, and nothing after', async () => {
    const w = world(['a', 'b'])
    w.model.visible(['a'])
    w.model.dragged()
    w.model.leave()
    expect(w.sent).toEqual([['a']])
    await wait(60_000)
    expect(w.sent).toEqual([['a']])
  })

  it('sends every batch at once when it closes, not one after the other', () => {
    const ids = Array.from({ length: READ_BATCH_MAX * 2 }, (_, i) => `e${i}`)
    const w = world(ids)
    w.model.visible(ids)
    w.model.dragged()
    w.model.leave()
    expect(w.sent).toHaveLength(2)
  })

  it('sends what is waiting when the app leaves the screen', () => {
    const w = world(['a'])
    w.model.visible(['a'])
    w.model.dragged()
    w.model.surroundings({ ...AROUND, active: false })
    expect(w.sent).toEqual([['a']])
  })

  it('does not count an entry twice when the next list still shows it unread', async () => {
    const w = world(['a'])
    w.model.visible(['a'])
    w.model.dragged()
    w.model.leave()
    w.setEntries([entry('a')])
    w.model.visible(['a'])
    w.model.dragged()
    await wait(READ_SETTLE_MS)
    expect(w.sent).toEqual([['a']])
  })
})

describe('read on view: the person decides', () => {
  it('never marks again what they marked unread in this visit, on another filter too', async () => {
    const w = world(['a', 'b'])
    w.model.visible(['a', 'b'])
    w.model.dragged()
    w.model.keepUnread(['a'])
    await wait(READ_SETTLE_MS)
    w.model.leave()
    w.model.visible(['a'])
    w.model.dragged()
    await wait(READ_SETTLE_MS)
    expect(w.sent).toEqual([['b']])
  })

  it('sends and collects nothing while they are selecting, and what was waiting goes afterwards', async () => {
    const w = world(['a', 'b', 'c'])
    w.model.visible(['a'])
    w.model.dragged()
    w.model.surroundings({ ...AROUND, selecting: true })
    w.model.dragged()
    w.model.visible(['b'])
    await wait(60_000)
    w.model.surroundings({ ...AROUND, selecting: true, active: false })
    w.model.flush()
    expect(w.sent).toEqual([])
    w.model.visible(['c'])
    w.model.surroundings(AROUND)
    await wait(READ_SETTLE_MS)
    expect(w.sent).toEqual([['a']])
  })
})

describe('read on view: a list shorter than the screen', () => {
  it('marks what stayed in view for two seconds', async () => {
    const w = world(['a', 'b'])
    w.model.visible(['a', 'b'])
    w.model.fits(true)
    await wait(SHORT_LIST_DWELL_MS - 1)
    expect(w.sent).toEqual([])
    await wait(1)
    expect(w.sent).toEqual([['a', 'b']])
  })

  it.each([
    ['the app is not in the foreground', { ...AROUND, active: false }],
    ['a sheet covers the list', { ...AROUND, covered: true }],
    ['the person is selecting', { ...AROUND, selecting: true }],
  ])('does not count the time when %s', async (_name, around) => {
    const w = world(['a'])
    w.model.visible(['a'])
    w.model.fits(true)
    await wait(SHORT_LIST_DWELL_MS - 1)
    w.model.surroundings(around)
    await wait(60_000)
    expect(w.sent).toEqual([])
    w.model.surroundings(AROUND)
    await wait(SHORT_LIST_DWELL_MS)
    expect(w.sent).toEqual([['a']])
  })

  it('does not ask again and again when the hub refuses', async () => {
    const w = world(['a'])
    w.refuse(true)
    w.model.visible(['a'])
    w.model.fits(true)
    await wait(60_000)
    expect(w.sent).toEqual([['a']])
  })

  it('stops counting when an older page makes the list longer', async () => {
    const w = world(['a'])
    w.model.visible(['a'])
    w.model.fits(true)
    w.model.fits(false)
    await wait(60_000)
    expect(w.sent).toEqual([])
  })
})
