// @vitest-environment jsdom
/**
 * The progress writer stamps the caller's clock on BOTH mutations, and the media data plane hands the
 * kit's failure report through so a failed elected origin falls back to the hub.
 */
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react'
import { stampedWrite } from '../media-progress.js'
import { buildMediaUrls } from '../media-urls.js'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { mountScreen } from './mount.js'
import { MEDIA_KEY, useMediaProgressWriter, useMediaUrls } from '../use-media.js'
import { fakeHost, resetFakeHost } from './host-stubs/fake-host.js'

function wrapper({ children }: { children: ReactNode }): ReactNode {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return createElement(QueryClientProvider, { client }, children)
}

beforeEach(resetFakeHost)
afterEach(cleanup)

describe('progress writer stamping', () => {
  it('stamps the caller clock on every write', () => {
    expect(stampedWrite({ itemId: 'a', positionMs: 5 }, 1234)).toEqual({
      itemId: 'a',
      positionMs: 5,
      updatedAt: 1234,
    })
  })

  it('both mutations go through the stamp', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(7_000)
    try {
      fakeHost.hub['mediaLibrary.setProgress'] = null
      fakeHost.hub['mediaLibrary.markWatched'] = null
      const { result } = renderHook(() => useMediaProgressWriter(), { wrapper })
      await act(async () => {
        await result.current.write({ itemId: 'a', positionMs: 5, durationMs: 10, playing: true })
        await result.current.markWatched('a', true)
      })
      vi.useRealTimers()
      expect(fakeHost.mutations).toEqual([
        {
          method: 'setProgress',
          input: { itemId: 'a', positionMs: 5, durationMs: 10, playing: true, updatedAt: 7_000 },
        },
        { method: 'markWatched', input: { itemId: 'a', watched: true, updatedAt: 7_000 } },
      ])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the plugin cache namespace', () => {
  it('is not the viewer-shaped key of the shared QueryClient', () => {
    expect(MEDIA_KEY).toEqual(['plugin', 'media'])
  })
})

describe('media origin failure', () => {
  it('buildMediaUrls hands the failure report through (and is inert without one)', () => {
    const report = vi.fn()
    buildMediaUrls('https://hub', true, () => undefined, report).reportOriginFailure()
    expect(report).toHaveBeenCalledTimes(1)
    expect(() =>
      buildMediaUrls('https://hub', true, () => undefined).reportOriginFailure(),
    ).not.toThrow()
  })

  it("useMediaUrls reports through the kit's reportFailure and resolves against the kit's origin", async () => {
    const reportFailure = vi.fn()
    fakeHost.mediaOrigin = { origin: 'https://media.example', ready: true, reportFailure }
    const { result } = renderHook(() => useMediaUrls(), { wrapper })
    await waitFor(() => expect(result.current.settled).toBe(true))
    expect(result.current.resolve('/m/1.mp4')).toBe('https://media.example/m/1.mp4')
    result.current.reportOriginFailure()
    expect(reportFailure).toHaveBeenCalledTimes(1)
  })

  it('a playback error in the mounted player reports the origin, and Retry plays from the fallback', async () => {
    const hub = 'https://hub.example'
    const reportFailure = vi.fn(() => {
      fakeHost.mediaOrigin = { origin: hub, ready: true, reportFailure }
    })
    const view = mountScreen(
      createElement(MediaPlayerScreen, { itemId: 'm1' }),
      {
        'mediaLibrary.getItem': {
          id: 'm1',
          kind: 'movie',
          title: 'Heat',
          addedAt: 1,
          playable: true,
          playPath: '/m/1.mp4',
          progress: null,
        },
        'mediaLibrary.getProgress': null,
      },
      (host) => {
        host.mediaOrigin = { origin: 'https://media.example', ready: true, reportFailure }
      },
    )
    await waitFor(() => expect(fakeHost.videoSources).toEqual(['https://media.example/m/1.mp4']))
    act(() => fakeHost.video?.onError?.(new Error('network')))
    expect(reportFailure).toHaveBeenCalledTimes(1)
    view.again()
    fireEvent.click(await view.findByText('Retry'))
    await waitFor(() => expect(fakeHost.videoSources.at(-1)).toBe(`${hub}/m/1.mp4`))
  })
})
