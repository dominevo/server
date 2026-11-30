// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { EventCategory } from '@dominevo/types'

/**
 * `useFaceGalleryLiveRefresh` and its plate twin bind the shared
 * `useEventInvalidation` to one category and one tRPC root. Driven through a
 * fake live channel and a real query client, so the binding is what is under
 * test: the category subscribed, the key invalidated, the 2 s window, and no
 * invalidation on mount.
 */
import { makeLiveEventHarness } from '../../../test-setup/live-event-harness'
import { useFaceGalleryLiveRefresh } from '../use-face-gallery-live-refresh'
import { usePlateGalleryLiveRefresh } from '../use-plate-gallery-live-refresh'

const FACE_GALLERY_KEY = [['faceGallery']]
const PLATE_GALLERY_KEY = [['plateGallery']]
const FACE_EVENT = EventCategory.PipelineAnalyticsFaceGalleryChanged
const PLATE_EVENT = EventCategory.PipelineAnalyticsPlateGalleryChanged
const DEBOUNCE_MS = 2_000

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useFaceGalleryLiveRefresh', () => {
  it('does not invalidate on mount', () => {
    const h = makeLiveEventHarness()
    renderHook(() => useFaceGalleryLiveRefresh(), { wrapper: h.wrapper })
    expect(h.invalidate).not.toHaveBeenCalled()
  })

  it('invalidates the faceGallery query exactly once, ~2000ms after a single event', () => {
    const h = makeLiveEventHarness()
    renderHook(() => useFaceGalleryLiveRefresh(), { wrapper: h.wrapper })

    h.fire(FACE_EVENT)

    vi.advanceTimersByTime(DEBOUNCE_MS - 1)
    expect(h.invalidate).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(h.invalidate).toHaveBeenCalledTimes(1)
    expect(h.invalidate).toHaveBeenCalledWith({ queryKey: FACE_GALLERY_KEY })
  })

  it('coalesces a burst of 3 events within the window into exactly one invalidate', () => {
    const h = makeLiveEventHarness()
    renderHook(() => useFaceGalleryLiveRefresh(), { wrapper: h.wrapper })

    h.fire(FACE_EVENT) // t=0 — opens the window
    vi.advanceTimersByTime(500)
    h.fire(FACE_EVENT) // t=500 — coalesced
    vi.advanceTimersByTime(500)
    h.fire(FACE_EVENT) // t=1000 — coalesced

    vi.advanceTimersByTime(DEBOUNCE_MS - 1000 - 1)
    expect(h.invalidate).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(h.invalidate).toHaveBeenCalledTimes(1)
  })

  it('ignores the plate-gallery event', () => {
    const h = makeLiveEventHarness()
    renderHook(() => useFaceGalleryLiveRefresh(), { wrapper: h.wrapper })
    h.fire(PLATE_EVENT)
    vi.advanceTimersByTime(DEBOUNCE_MS * 2)
    expect(h.invalidate).not.toHaveBeenCalled()
  })

  it('cancels a pending window on unmount so no invalidate fires afterward', () => {
    const h = makeLiveEventHarness()
    const { unmount } = renderHook(() => useFaceGalleryLiveRefresh(), { wrapper: h.wrapper })

    h.fire(FACE_EVENT) // opens a pending window
    vi.advanceTimersByTime(1_000) // still inside the window when we unmount

    unmount()

    vi.advanceTimersByTime(DEBOUNCE_MS + 1_000) // well past the original deadline
    expect(h.invalidate).not.toHaveBeenCalled()
  })
})

describe('usePlateGalleryLiveRefresh', () => {
  it('invalidates the plateGallery root ~2000ms after a plate-gallery event', () => {
    const h = makeLiveEventHarness()
    renderHook(() => usePlateGalleryLiveRefresh(), { wrapper: h.wrapper })
    expect(h.invalidate).not.toHaveBeenCalled()

    h.fire(PLATE_EVENT)
    vi.advanceTimersByTime(DEBOUNCE_MS - 1)
    expect(h.invalidate).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(h.invalidate).toHaveBeenCalledTimes(1)
    expect(h.invalidate).toHaveBeenCalledWith({ queryKey: PLATE_GALLERY_KEY })
  })
})
