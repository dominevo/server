// @vitest-environment jsdom
/**
 * The Calendar's preferences in this device's storage, kept per hub: a choice made before the store is ready is merged with the stored
 * copy and written once; a stored copy (an adopted old one included) is kept under a change; another hub's
 * preferences are never shown or written under this one.
 */
import { act, renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CalendarPrefsProvider, useCalendarPrefs } from '../calendar-prefs-context.js'

interface FakeStorage {
  ready: boolean
  getItem: ReturnType<typeof vi.fn>
  setItem: ReturnType<typeof vi.fn>
  removeItem: ReturnType<typeof vi.fn>
}

const current = vi.hoisted((): { storage: unknown } => ({ storage: null }))
vi.mock('../kit-parts.js', () => ({ useKitHubStorage: () => current.storage }))

function fakeStorage(ready: boolean, stored: string | null): FakeStorage {
  return {
    ready,
    getItem: vi.fn(() => Promise.resolve(stored)),
    setItem: vi.fn(() => Promise.resolve()),
    removeItem: vi.fn(() => Promise.resolve()),
  }
}

const wrapper = ({ children }: { children: ReactNode }): ReactNode => createElement(CalendarPrefsProvider, null, children)

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

const STORED_HIDDEN = JSON.stringify({ calendars: { work: { hidden: true } } })

describe('CalendarPrefsProvider', () => {
  beforeEach(() => {
    current.storage = fakeStorage(true, null)
  })

  it('shows what the hub holds once read, an adopted old copy included', async () => {
    current.storage = fakeStorage(true, STORED_HIDDEN)
    const { result } = renderHook(() => useCalendarPrefs(), { wrapper })
    await flush()
    expect(result.current.prefs.calendars['work']?.hidden).toBe(true)
  })

  it('keeps the stored copy under a change made once it is loaded, and writes the merged document', async () => {
    const storage = fakeStorage(true, STORED_HIDDEN)
    current.storage = storage
    const { result } = renderHook(() => useCalendarPrefs(), { wrapper })
    await flush()
    act(() => result.current.setHidden('home', true))
    expect(storage.setItem).toHaveBeenCalledTimes(1)
    const written = JSON.parse(String(storage.setItem.mock.calls[0]?.[1]))
    expect(written.calendars.work.hidden).toBe(true)
    expect(written.calendars.home.hidden).toBe(true)
  })

  it('a choice made before the store is ready lands on top of the stored copy, written once', async () => {
    const waiting = fakeStorage(false, null)
    current.storage = waiting
    const { result, rerender } = renderHook(() => useCalendarPrefs(), { wrapper })
    act(() => result.current.setHidden('home', true))
    expect(result.current.prefs.calendars['home']?.hidden).toBe(true)
    expect(waiting.setItem).not.toHaveBeenCalled()

    const ready = fakeStorage(true, STORED_HIDDEN)
    current.storage = ready
    rerender()
    await flush()
    expect(result.current.prefs.calendars['work']?.hidden).toBe(true)
    expect(result.current.prefs.calendars['home']?.hidden).toBe(true)
    expect(ready.setItem).toHaveBeenCalledTimes(1)
    const written = JSON.parse(String(ready.setItem.mock.calls[0]?.[1]))
    expect(written.calendars.work.hidden).toBe(true)
    expect(written.calendars.home.hidden).toBe(true)
  })

  it('does not write over a document it could not read', async () => {
    const broken = fakeStorage(true, null)
    broken.getItem.mockImplementation(() => Promise.reject(new Error('unreadable')))
    current.storage = broken
    const { result } = renderHook(() => useCalendarPrefs(), { wrapper })
    await flush()
    act(() => result.current.setHidden('home', true))
    expect(result.current.prefs.calendars['home']?.hidden).toBe(true)
    expect(broken.setItem).not.toHaveBeenCalled()
  })

  it('another hub shows none of the previous one and never writes under it what the previous held', async () => {
    const hubA = fakeStorage(true, STORED_HIDDEN)
    current.storage = hubA
    const { result, rerender } = renderHook(() => useCalendarPrefs(), { wrapper })
    await flush()
    expect(result.current.prefs.calendars['work']?.hidden).toBe(true)

    const hubB = fakeStorage(true, null)
    current.storage = hubB
    rerender()
    expect(result.current.prefs.calendars['work']).toBeUndefined()
    await flush()
    expect(result.current.prefs.calendars['work']).toBeUndefined()
    act(() => result.current.setMonthMode('compact'))
    expect(hubA.setItem).not.toHaveBeenCalled()
    const written = JSON.parse(String(hubB.setItem.mock.calls[0]?.[1]))
    expect(written.calendars?.work).toBeUndefined()
  })

  it('a read of the previous hub that arrives late is discarded', async () => {
    let release: (raw: string | null) => void = () => undefined
    const slowA = fakeStorage(true, null)
    slowA.getItem.mockImplementation(() => new Promise<string | null>((resolve) => (release = resolve)))
    current.storage = slowA
    const { result, rerender } = renderHook(() => useCalendarPrefs(), { wrapper })
    current.storage = fakeStorage(true, null)
    rerender()
    await flush()
    release(STORED_HIDDEN)
    await flush()
    expect(result.current.prefs.calendars['work']).toBeUndefined()
  })

  it('a choice queued against a hub whose read never answered is dropped when another hub arrives', async () => {
    const slowA = fakeStorage(true, null)
    slowA.getItem.mockImplementation(() => new Promise<string | null>(() => undefined))
    current.storage = slowA
    const { result, rerender } = renderHook(() => useCalendarPrefs(), { wrapper })
    act(() => result.current.setHidden('home', true))
    expect(result.current.prefs.calendars['home']?.hidden).toBe(true)

    const hubB = fakeStorage(true, null)
    current.storage = hubB
    rerender()
    await flush()
    expect(result.current.prefs.calendars['home']).toBeUndefined()
    expect(slowA.setItem).not.toHaveBeenCalled()
    expect(hubB.setItem).not.toHaveBeenCalled()
  })

  it('a choice queued while no hub is known, then a hub that is never the first, is dropped too', async () => {
    const unknown = fakeStorage(false, null)
    current.storage = unknown
    const { result, rerender } = renderHook(() => useCalendarPrefs(), { wrapper })
    act(() => result.current.setHidden('home', true))

    const hubA = fakeStorage(true, null)
    hubA.getItem.mockImplementation(() => new Promise<string | null>(() => undefined))
    current.storage = hubA
    rerender()
    const hubB = fakeStorage(true, null)
    current.storage = hubB
    rerender()
    await flush()
    expect(result.current.prefs.calendars['home']).toBeUndefined()
    expect(hubB.setItem).not.toHaveBeenCalled()
  })
})
