// @vitest-environment jsdom
/**
 * "Playing on <device>" is only true for as long as the hub keeps saying it (planning#1518): the
 * title page re-reads the position while it is looked at, asks nothing while it is not, and drops
 * the claim when its last answer is too old - also when the re-read fails.
 */
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import {
  PROGRESS_CLAIM_LIFETIME_MS,
  PROGRESS_PLAYING_WINDOW_MS,
  PROGRESS_REREAD_INTERVAL_MS,
} from '../../progress-cadence.js'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { bindForeground, isForeground, type ForegroundSources } from '../media-foreground.js'
import { progressRereadMs } from '../use-media.js'
import { loadDeviceId } from '../use-playback-device.js'
import { answerIsFresh, useTitleProgress } from '../use-title-progress.js'
import { fakeHost, resetFakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

function wrapper({ children }: { children: ReactNode }): ReactNode {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return createElement(QueryClientProvider, { client }, children)
}

const playing = {
  itemId: 'm1',
  positionMs: 2_467_000,
  durationMs: 6_000_000,
  watched: false,
  updatedAt: 5,
  device: { id: 'other-device-0002', name: 'Living room tablet' },
  recent: true,
}
const refuse = (): never => {
  throw new Error('unreachable')
}
const pass = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(async () => {
  resetFakeHost()
  // The note needs this device's id, read once through a dynamic import: real loading, which no fake
  // clock moves. Read here, it is an answered promise by the time a page asks.
  await loadDeviceId()
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the cadence', () => {
  it('re-reads at the interval while watched, and not at all otherwise', () => {
    expect(progressRereadMs(true)).toBe(PROGRESS_REREAD_INTERVAL_MS)
    expect(progressRereadMs(false)).toBe(false)
  })

  it('an answer speaks for the present for one re-read and one write more than its age', () => {
    expect(PROGRESS_CLAIM_LIFETIME_MS).toBeGreaterThanOrEqual(PROGRESS_PLAYING_WINDOW_MS)
    expect(answerIsFresh(1_000, 1_000 + PROGRESS_CLAIM_LIFETIME_MS - 1)).toBe(true)
    expect(answerIsFresh(1_000, 1_000 + PROGRESS_CLAIM_LIFETIME_MS)).toBe(false)
    // no answer at all claims nothing
    expect(answerIsFresh(0, 1)).toBe(false)
  })
})

describe('in front of the person', () => {
  function sources(visibility: string | null): {
    readonly sources: ForegroundSources
    readonly appState: (state: string) => void
    readonly visibility: (state: string) => void
    readonly bound: () => number
  } {
    let onApp: ((state: string) => void) | null = null
    let onDoc: (() => void) | null = null
    const doc = { visibilityState: visibility ?? 'visible' }
    return {
      sources: {
        appState: {
          currentState: 'active',
          addEventListener: (_type, listener) => {
            onApp = listener
            return {
              remove: () => {
                onApp = null
              },
            }
          },
        },
        document:
          visibility === null
            ? null
            : {
                get visibilityState() {
                  return doc.visibilityState
                },
                addEventListener: (_type, listener) => {
                  onDoc = listener
                },
                removeEventListener: () => {
                  onDoc = null
                },
              },
      },
      appState: (state) => onApp?.(state),
      visibility: (state) => {
        doc.visibilityState = state
        onDoc?.()
      },
      bound: () => (onApp === null ? 0 : 1) + (onDoc === null ? 0 : 1),
    }
  }

  it('a phone: the app is active', () => {
    const s = sources(null)
    expect(isForeground(s.sources)).toBe(true)
    const seen: boolean[] = []
    const unbind = bindForeground(s.sources, (f) => seen.push(f))
    s.appState('background')
    s.appState('active')
    expect(seen).toEqual([false, true])
    unbind()
    expect(s.bound()).toBe(0)
  })

  it('a browser: the tab is the visible one', () => {
    const s = sources('hidden')
    expect(isForeground(s.sources)).toBe(false)
    const seen: boolean[] = []
    const unbind = bindForeground(s.sources, (f) => seen.push(f))
    s.visibility('visible')
    s.visibility('hidden')
    expect(seen).toEqual([true, false])
    unbind()
    expect(s.bound()).toBe(0)
  })
})

describe('the position on a title page', () => {
  const counted = (): { readonly reads: () => number } => {
    let reads = 0
    fakeHost.hub['mediaLibrary.getProgress'] = () => {
      reads += 1
      return playing
    }
    return { reads: () => reads }
  }

  it('is re-read while the page is focused, so a playback that started later shows', async () => {
    const hub = counted()
    const { result } = renderHook(() => useTitleProgress('m1'), { wrapper })
    await pass(0)
    expect(hub.reads()).toBe(1)
    expect(result.current.fresh).toBe(true)
    await pass(PROGRESS_REREAD_INTERVAL_MS)
    expect(hub.reads()).toBe(2)
    await pass(PROGRESS_REREAD_INTERVAL_MS)
    expect(hub.reads()).toBe(3)
    expect(result.current.fresh).toBe(true)
  })

  it('is not asked for while the page is out of focus, and the claim is dropped', async () => {
    const hub = counted()
    const { result, rerender } = renderHook(() => useTitleProgress('m1'), { wrapper })
    await pass(0)
    expect(hub.reads()).toBe(1)
    fakeHost.focused = false
    rerender()
    await pass(PROGRESS_REREAD_INTERVAL_MS * 4)
    expect(hub.reads()).toBe(1)
    expect(result.current.fresh).toBe(false)
    // back in front with an old answer: asked at once, not at the next interval
    fakeHost.focused = true
    rerender()
    await pass(0)
    expect(hub.reads()).toBe(2)
    expect(result.current.fresh).toBe(true)
  })

  it('a re-read that fails keeps the position and drops the claim once the answer is too old', async () => {
    counted()
    const { result } = renderHook(() => useTitleProgress('m1'), { wrapper })
    await pass(0)
    fakeHost.hub['mediaLibrary.getProgress'] = refuse
    await pass(PROGRESS_REREAD_INTERVAL_MS)
    // the re-read failed; the answer is still young
    expect(result.current.fresh).toBe(true)
    await pass(PROGRESS_CLAIM_LIFETIME_MS - PROGRESS_REREAD_INTERVAL_MS)
    expect(result.current.fresh).toBe(false)
    expect(result.current.data?.positionMs).toBe(playing.positionMs)
    // still shown, but no longer a place a TV may be told to start from
    expect(result.current.current).toBeUndefined()
  })
})

describe('"Playing on <device>" on the title page', () => {
  const movie = {
    id: 'm1',
    kind: 'movie',
    title: 'Lighthouse',
    year: 2019,
    overview: 'A keeper and the sea.',
    posterUrl: null,
    backdropUrl: null,
    seriesId: null,
    addedAt: 1,
    durationMs: 6_000_000,
    playable: true,
    progress: null,
  }

  it('stops saying it when the hub stops answering: the note reads "Paused on"', async () => {
    const view = mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
      'mediaLibrary.getItem': movie,
      'mediaLibrary.getProgress': playing,
    })
    await pass(0)
    expect(view.getByTestId('media-paused-on').textContent).toContain(
      'Playing on Living room tablet',
    )
    fakeHost.hub['mediaLibrary.getProgress'] = refuse
    await pass(PROGRESS_CLAIM_LIFETIME_MS)
    expect(view.getByTestId('media-paused-on').textContent).toContain(
      'Paused on Living room tablet',
    )
    expect(view.queryByText('Continue here')).toBeNull()
  })

  it('nor is that old answer where a TV is told to start: the page resumes, the sheet asks again', async () => {
    const view = mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
      'mediaLibrary.getItem': movie,
      'mediaLibrary.getProgress': playing,
      'mediaCast.listTargets': [
        { deviceId: 1, name: 'Living room TV', state: 'idle', busy: false, sessionId: null },
      ],
    })
    await pass(0)
    fakeHost.hub['mediaLibrary.getProgress'] = refuse
    await pass(PROGRESS_CLAIM_LIFETIME_MS)
    act(() => fakeHost.header?.actions?.find((a) => a.id === 'media-movie-cast')?.onPress())
    await pass(0)
    expect(view.getByTestId('media-cast-position-unknown')).toBeTruthy()
    expect(view.getByText(/^Resume at/)).toBeTruthy()
  })

  it('follows the hub: the other device stopped, and the next read says so', async () => {
    const view = mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
      'mediaLibrary.getItem': movie,
      'mediaLibrary.getProgress': playing,
    })
    await pass(0)
    expect(view.getByTestId('media-paused-on').textContent).toContain('Playing on')
    fakeHost.hub['mediaLibrary.getProgress'] = { ...playing, recent: false }
    // well inside the life of the first answer: only a new read can change the note
    await pass(PROGRESS_REREAD_INTERVAL_MS + 1_000)
    expect(view.getByTestId('media-paused-on').textContent).toContain('Paused on')
  })
})
