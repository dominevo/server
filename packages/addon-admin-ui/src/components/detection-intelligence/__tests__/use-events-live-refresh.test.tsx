// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { act } from 'react'
import { EventCategory } from '@dominevo/types'

/**
 * `useEventsLiveRefresh` coalesces pipeline-activity events into one invalidation
 * of the `['events-feed']` root, and — the part these tests exist for — holds that
 * invalidation back while `paused` is true.
 *
 * The feed is time-sorted, so refreshing it while the operator is reading reorders
 * the grid under them: new events enter at the top and the card being examined
 * moves down. That was the reported bug.
 *
 * Driven through a fake live channel and a real query client: the hook is a
 * binding of the shared `useEventInvalidation`, so what is pinned here is that
 * the binding still delivers this behaviour.
 */
import { makeLiveEventHarness, type LiveEventHarness } from '../../../test-setup/live-event-harness'
import { useEventsLiveRefresh } from '../use-events-live-refresh'

const EVENTS_FEED_KEY = ['events-feed']
const DEBOUNCE_MS = 2_000

/** Advance timers inside `act` so React flushes the `pending` state update. */
const advance = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

let h: LiveEventHarness

const fireEvent = (): void => {
  h.fire(EventCategory.PipelineAnalyticsDetectionEvent)
}

interface PausedProps {
  readonly paused: boolean
}

const mountPaused = (paused: boolean) =>
  renderHook((props: PausedProps) => useEventsLiveRefresh({ paused: props.paused }), {
    initialProps: { paused },
    wrapper: h.wrapper,
  })

beforeEach(() => {
  vi.useFakeTimers()
  h = makeLiveEventHarness()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useEventsLiveRefresh', () => {
  it('invalidates once ~2000ms after an event when not paused', () => {
    renderHook(() => useEventsLiveRefresh(), { wrapper: h.wrapper })
    // Nothing on mount: the feed has just fetched.
    expect(h.invalidate).not.toHaveBeenCalled()

    fireEvent()
    advance(DEBOUNCE_MS - 1)
    expect(h.invalidate).not.toHaveBeenCalled()

    advance(1)
    expect(h.invalidate).toHaveBeenCalledTimes(1)
    expect(h.invalidate).toHaveBeenCalledWith({ queryKey: EVENTS_FEED_KEY })
  })

  it('a finished track refreshes the feed too', () => {
    renderHook(() => useEventsLiveRefresh(), { wrapper: h.wrapper })
    h.fire(EventCategory.PipelineAnalyticsTrackEnded)
    advance(DEBOUNCE_MS)
    expect(h.invalidate).toHaveBeenCalledTimes(1)
  })

  it('does NOT invalidate while paused, and reports the refresh as pending', () => {
    const { result } = mountPaused(true)

    fireEvent()
    advance(DEBOUNCE_MS + 500)

    // This is the whole point: the grid must not reorder under the operator.
    expect(h.invalidate).not.toHaveBeenCalled()
    expect(result.current.pending).toBe(true)
  })

  it('flushes the owed refresh automatically when paused goes false', () => {
    const { result, rerender } = mountPaused(true)

    fireEvent()
    advance(DEBOUNCE_MS)
    expect(h.invalidate).not.toHaveBeenCalled()

    act(() => rerender({ paused: false }))

    expect(h.invalidate).toHaveBeenCalledTimes(1)
    expect(result.current.pending).toBe(false)
  })

  it('does not invalidate on unpause when nothing was owed', () => {
    const { rerender } = mountPaused(true)
    rerender({ paused: false })
    expect(h.invalidate).not.toHaveBeenCalled()
  })

  it('applies an owed refresh on refreshNow() while still paused', () => {
    const { result } = mountPaused(true)

    fireEvent()
    advance(DEBOUNCE_MS)
    expect(result.current.pending).toBe(true)

    act(() => result.current.refreshNow())

    expect(h.invalidate).toHaveBeenCalledTimes(1)
    expect(result.current.pending).toBe(false)
  })

  it('reads the CURRENT paused value, not the one captured on first render', () => {
    // The window's timer is created in an earlier render, so a naive closure over
    // `paused` would keep the initial value — the hook would refresh while busy.
    const { rerender } = mountPaused(false)

    rerender({ paused: true })
    fireEvent()
    advance(DEBOUNCE_MS)
    expect(h.invalidate).not.toHaveBeenCalled()
  })

  it('coalesces a burst into one invalidate', () => {
    renderHook(() => useEventsLiveRefresh(), { wrapper: h.wrapper })

    fireEvent()
    advance(500)
    fireEvent()
    advance(500)
    fireEvent()
    advance(DEBOUNCE_MS - 1_000)

    expect(h.invalidate).toHaveBeenCalledTimes(1)
  })

  it('cancels a pending window on unmount', () => {
    const { unmount } = renderHook(() => useEventsLiveRefresh(), { wrapper: h.wrapper })

    fireEvent()
    advance(1_000)
    unmount()
    advance(DEBOUNCE_MS + 1_000)

    expect(h.invalidate).not.toHaveBeenCalled()
  })
})
