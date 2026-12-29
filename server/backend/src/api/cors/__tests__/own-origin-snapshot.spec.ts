import type { HubAddressBook } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createOwnOriginSnapshot,
  OWN_ORIGIN_MISS_REFRESH_MS,
  OWN_ORIGIN_READ_GAP_MS,
} from '../own-origin-snapshot.js'

function bookWith(origins: readonly string[]): HubAddressBook {
  const none = { flagged: null, resolved: null, source: 'none' } as const
  return {
    rows: [],
    roles: {
      appConnections: { flagged: [], resolved: [], source: 'none' },
      notificationTaps: none,
      internal: none,
      publicEndpoint: none,
    },
    appLinkHub: null,
    listenerOrigins: [...origins],
  }
}

function setup(read: () => Promise<HubAddressBook | null>) {
  const warns: string[] = []
  let reads = 0
  const snapshot = createOwnOriginSnapshot({
    readBook: () => {
      reads += 1
      return read()
    },
    now: Date.now,
    logger: { warn: (message) => warns.push(message) },
  })
  return {
    snapshot,
    warns,
    reads: () => reads,
  }
}

/** Lets the reads that can end do so. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** Reads that each end when the test says so. */
function heldReads() {
  const answers: ((book: HubAddressBook) => void)[] = []
  const read = (): Promise<HubAddressBook> => new Promise((resolve) => answers.push(resolve))
  return {
    read,
    answer: (index: number, origin: string) => answers[index]?.(bookWith([origin])),
  }
}

describe('createOwnOriginSnapshot', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is empty until read, then holds every palette origin', async () => {
    const t = setup(async () => bookWith(['https://192.168.1.9:4443', 'https://hub.example.top']))
    expect(t.snapshot.origins()).toEqual([])
    await t.snapshot.refresh()
    expect(t.snapshot.origins()).toEqual(['https://192.168.1.9:4443', 'https://hub.example.top'])
  })

  it('keeps the last snapshot when a read fails or the cap is absent', async () => {
    let mode: 'ok' | 'fail' | 'absent' = 'ok'
    const t = setup(async () => {
      if (mode === 'fail') throw new Error('boom')
      return mode === 'absent' ? null : bookWith(['https://a.example'])
    })
    await t.snapshot.refresh()
    const before = t.snapshot.origins()
    mode = 'fail'
    vi.advanceTimersByTime(OWN_ORIGIN_READ_GAP_MS)
    await t.snapshot.refresh()
    mode = 'absent'
    vi.advanceTimersByTime(OWN_ORIGIN_READ_GAP_MS)
    await t.snapshot.refresh()
    expect(t.reads()).toBe(3)
    expect(t.snapshot.origins()).toBe(before)
    expect(t.warns).toHaveLength(1)
  })

  it('keeps the same array reference when nothing changed', async () => {
    const t = setup(async () => bookWith(['https://a.example']))
    await t.snapshot.refresh()
    const first = t.snapshot.origins()
    vi.advanceTimersByTime(OWN_ORIGIN_READ_GAP_MS)
    await t.snapshot.refresh()
    expect(t.snapshot.origins()).toBe(first)
  })

  it('a miss refreshes in the background, at most once per interval', async () => {
    let origins = ['https://a.example']
    const t = setup(async () => bookWith(origins))
    t.snapshot.noteMiss()
    expect(t.snapshot.origins()).toEqual([])
    await settle()
    expect(t.snapshot.origins()).toEqual(['https://a.example'])
    expect(t.reads()).toBe(1)

    origins = ['https://b.example']
    t.snapshot.noteMiss()
    expect(t.reads()).toBe(1)
    vi.advanceTimersByTime(OWN_ORIGIN_MISS_REFRESH_MS)
    t.snapshot.noteMiss()
    await settle()
    expect(t.snapshot.origins()).toEqual(['https://b.example'])
    expect(t.reads()).toBe(2)
  })

  it('a change told during a read is read after it, once for all that were told', async () => {
    const held = heldReads()
    const t = setup(held.read)
    void t.snapshot.refresh()
    const told = [t.snapshot.refresh(), t.snapshot.refresh()]
    expect(t.reads()).toBe(1)
    held.answer(0, 'https://a.example')
    await settle()
    expect(t.reads()).toBe(1)
    await vi.advanceTimersByTimeAsync(OWN_ORIGIN_READ_GAP_MS)
    expect(t.reads()).toBe(2)
    held.answer(1, 'https://b.example')
    await Promise.all(told)
    await settle()
    expect(t.snapshot.origins()).toEqual(['https://b.example'])
    expect(t.reads()).toBe(2)
  })

  it.each([
    ['during each read', 0],
    ['just after each read', 200],
  ])('a source that tells a change %s is read once per gap, and its last change is read', async (_when, tellsAfterMs) => {
    const minute = 60_000
    const readMs = 100
    let origin = 'https://a.example'
    let chatty = true
    const t = setup(async () => {
      const seen = origin
      if (chatty) setTimeout(() => void t.snapshot.refresh(), tellsAfterMs)
      await new Promise((resolve) => setTimeout(resolve, readMs))
      return bookWith([seen])
    })
    void t.snapshot.refresh()
    await vi.advanceTimersByTimeAsync(minute)
    expect(t.reads()).toBeGreaterThan(2)
    expect(t.reads()).toBeLessThanOrEqual(1 + minute / OWN_ORIGIN_READ_GAP_MS)

    chatty = false
    origin = 'https://b.example'
    void t.snapshot.refresh()
    await vi.advanceTimersByTimeAsync(2 * (OWN_ORIGIN_READ_GAP_MS + readMs))
    expect(t.snapshot.origins()).toEqual(['https://b.example'])
    const reads = t.reads()
    await vi.advanceTimersByTimeAsync(minute)
    expect(t.reads()).toBe(reads)
  })

  it('a miss during a read asks for no other one', async () => {
    const held = heldReads()
    const t = setup(held.read)
    void t.snapshot.refresh()
    vi.advanceTimersByTime(OWN_ORIGIN_MISS_REFRESH_MS)
    t.snapshot.noteMiss()
    held.answer(0, 'https://a.example')
    await settle()
    expect(t.reads()).toBe(1)
  })
})
