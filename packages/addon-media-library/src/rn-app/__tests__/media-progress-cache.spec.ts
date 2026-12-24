// @vitest-environment jsdom
/**
 * The saved position this app remembers is never older than what it wrote (planning#1518): a title
 * read as "never begun", then watched, resumes where it was left also when the next read fails.
 * While it plays nothing is redrawn per write, and a late older answer never wins.
 */
import { createElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { MediaSeriesScreen } from '../MediaSeriesScreen.js'
import type { MediaProgress } from '../media-model.js'
import { useCastActions, useCastSession } from '../use-media-cast.js'
import { MEDIA_KEY, useMediaProgressWriter, useProgress, useRefreshMedia } from '../use-media.js'
import { fakeHost, resetFakeHost } from './host-stubs/fake-host.js'

type Wire = Readonly<Record<string, unknown>>

const HOUR = 3_600_000
const title = (over: Wire = {}): Wire => ({
  id: 'm1',
  kind: 'movie',
  title: 'The Long Harbour',
  addedAt: 1,
  playable: true,
  playPath: '/m/1',
  durationMs: 2 * HOUR,
  progress: null,
  ...over,
})
const place = (itemId: string, positionMs: number, updatedAt: number): MediaProgress => ({
  itemId,
  positionMs,
  durationMs: 2 * HOUR,
  watched: false,
  updatedAt,
  device: null,
})
const refuse = (): Promise<never> => Promise.reject(new Error('down'))
const settle = (): Promise<void> => act(() => new Promise<void>((done) => setTimeout(done, 20)))
const key = (itemId: string): readonly unknown[] => [...MEDIA_KEY, 'progress', itemId]

/** One cache for the whole visit, as in the app: the player and the pages share it. */
let client: QueryClient
const wrapper = ({ children }: { readonly children?: ReactNode }): ReactElement =>
  createElement(QueryClientProvider, { client }, children)
const show = (element: ReactElement) => render(element, { wrapper })
const cached = (itemId = 'm1') => client.getQueryData<MediaProgress | null>(key(itemId))

const load = (seconds: number): void =>
  act(() => fakeHost.video?.onLoad?.({ duration: seconds, audioTracks: [], textTracks: [] }))
const at = (seconds: number): void =>
  act(() => fakeHost.video?.onProgress?.({ currentTime: seconds }))

/** The hub answers a write with the row it stored. */
const store = (input: Wire): Wire => ({ ...input, watched: false })

beforeEach(() => {
  resetFakeHost()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  fakeHost.hub['mediaLibrary.setProgress'] = store
})
afterEach(() => {
  cleanup()
  client.clear()
})

/** Opens the player, watches from the start of the read to `seconds`, and leaves; reads fail from then on. */
async function watchTo(seconds: number, itemId = 'm1', startAtMs: number | null = null) {
  const view = show(createElement(MediaPlayerScreen, { itemId, startAtMs }))
  await waitFor(() => expect(fakeHost.videoSources.length).toBeGreaterThan(0))
  await settle()
  load(7200)
  at(seconds)
  fakeHost.hub['mediaLibrary.getProgress'] = refuse
  view.unmount()
  await settle()
  fakeHost.videoSources = []
  fakeHost.seeks = []
}

describe('read as never begun, watched, and the next read fails', () => {
  it('the player resumes at the written position', async () => {
    fakeHost.hub['mediaLibrary.getItem'] = title()
    fakeHost.hub['mediaLibrary.getProgress'] = null
    await watchTo(4203)
    show(createElement(MediaPlayerScreen, { itemId: 'm1' }))
    await waitFor(() => expect(fakeHost.videoSources.length).toBe(1))
    await settle()
    load(7200)
    expect(fakeHost.seeks).toEqual([4200])
  })

  it('the film page offers to resume there', async () => {
    fakeHost.hub['mediaLibrary.getItem'] = title()
    fakeHost.hub['mediaLibrary.getProgress'] = null
    const page = show(createElement(MediaMovieScreen, { movieId: 'm1' }))
    await page.findByText('Play')
    await watchTo(4203)
    expect(await page.findByText('Resume at 1:10:00')).toBeTruthy()
  })

  it('the series page offers to resume the episode there', async () => {
    const episode = (progress: MediaProgress | null): Wire =>
      title({
        id: 'e1',
        kind: 'episode',
        title: 'Part 1',
        seriesId: 'sr1',
        seasonNumber: 1,
        episodeNumber: 1,
        progress,
      })
    const row = episode(place('e1', 600_000, 1))
    fakeHost.hub['mediaLibrary.getItem'] = (input: Wire) =>
      input.itemId === 'sr1'
        ? { id: 'sr1', kind: 'series', title: 'Harbour Lights', addedAt: 1, playable: false }
        : row
    fakeHost.hub['mediaLibrary.listSeasons'] = [
      { seasonNumber: 1, episodeCount: 1, watchedCount: 0, posterUrl: null },
    ]
    fakeHost.hub['mediaLibrary.listEpisodes'] = [row]
    // the hub had no position of it when it was first asked
    fakeHost.hub['mediaLibrary.getProgress'] = null
    const page = show(createElement(MediaSeriesScreen, { seriesId: 'sr1' }))
    await page.findByText('Play S01E01')
    await watchTo(5403, 'e1')
    // the row still says 10 minutes in: 1h 50m would be left
    expect(await page.findByText('Resume S01E01 · 29m left')).toBeTruthy()
  })

  it('"Start over" leaves its own, earlier position behind', async () => {
    fakeHost.hub['mediaLibrary.getItem'] = title()
    fakeHost.hub['mediaLibrary.getProgress'] = place('m1', HOUR, 5)
    const page = show(createElement(MediaMovieScreen, { movieId: 'm1' }))
    await page.findByText('Resume at 59:57')
    await watchTo(63, 'm1', 0)
    expect(await page.findByText('Resume at 1:00')).toBeTruthy()
  })
})

describe('what a write leaves in the cache', () => {
  const mount = async (progress: unknown) => {
    fakeHost.hub['mediaLibrary.getProgress'] = progress
    const { result } = renderHook(
      () => ({
        saved: useProgress('m1'),
        writer: useMediaProgressWriter(),
        refresh: useRefreshMedia(),
      }),
      { wrapper },
    )
    await settle()
    return result
  }
  const write = (positionMs: number, playing: boolean) => ({
    itemId: 'm1',
    positionMs,
    durationMs: 2 * HOUR,
    playing,
  })

  it('while playing: the first position of a title that had none, then nothing until it stops', async () => {
    const hook = await mount(null)
    const seen: (number | undefined)[] = []
    for (const [ms, playing] of [
      [10_000, true],
      [25_000, true],
      [40_000, true],
      [41_000, false],
    ] as const) {
      await act(() => hook.current.writer.write(write(ms, playing)))
      seen.push(cached()?.positionMs)
    }
    expect(seen).toEqual([10_000, 10_000, 10_000, 41_000])
  })

  it('a stop that could not be written keeps the last write that was', async () => {
    const hook = await mount(place('m1', 600_000, 5))
    await act(() => hook.current.writer.write(write(700_000, true)))
    expect(cached()?.positionMs).toBe(600_000)
    fakeHost.hub['mediaLibrary.setProgress'] = refuse
    await act(() => hook.current.writer.write(write(710_000, false)))
    expect(cached()?.positionMs).toBe(700_000)
  })

  it('an older answer that comes late does not replace a newer one', async () => {
    const hook = await mount(place('m1', 600_000, 5))
    let late: (row: MediaProgress) => void = () => undefined
    fakeHost.hub['mediaLibrary.setProgress'] = () =>
      new Promise((done) => {
        late = done
      })
    const first = hook.current.writer.write(write(700_000, true))
    // on its way to the hub before the second one is asked
    await waitFor(() => expect(fakeHost.mutations.length).toBe(1))
    fakeHost.hub['mediaLibrary.setProgress'] = () => place('m1', 710_000, 20)
    await act(() => hook.current.writer.write(write(710_000, false)))
    await act(async () => {
      late(place('m1', 700_000, 10))
      await first
    })
    expect(cached()?.positionMs).toBe(710_000)
  })

  it('a read that left before the write does not bring "never begun" back', async () => {
    const hook = await mount(null)
    let late: (row: null) => void = () => undefined
    fakeHost.hub['mediaLibrary.getProgress'] = () =>
      new Promise((done) => {
        late = done
      })
    act(() => hook.current.refresh())
    await act(() => hook.current.writer.write(write(700_000, false)))
    late(null)
    await settle()
    expect(cached()?.positionMs).toBe(700_000)
    // a read nothing overtook is believed, whatever it says
    fakeHost.hub['mediaLibrary.getProgress'] = null
    act(() => hook.current.refresh())
    await settle()
    expect(cached()).toBeNull()
  })

  it('a watched mark is remembered when the read after it fails', async () => {
    const hook = await mount(null)
    fakeHost.hub['mediaLibrary.getProgress'] = refuse
    fakeHost.hub['mediaLibrary.markWatched'] = { ...place('m1', 2 * HOUR, 9), watched: true }
    await act(() => hook.current.writer.markWatched('m1', true))
    await settle()
    expect(cached()?.watched).toBe(true)
  })

  it('a stop that is never answered: the last write that was is there at once', async () => {
    const hook = await mount(place('m1', 600_000, 5))
    await act(() => hook.current.writer.write(write(2_400_000, true)))
    fakeHost.hub['mediaLibrary.setProgress'] = () => new Promise(() => undefined)
    act(() => void hook.current.writer.write(write(2_410_000, false)))
    expect(cached()?.positionMs).toBe(2_400_000)
  })

  it('a mark on a series forgets the episodes it did not answer for', async () => {
    const hook = await mount(null)
    client.setQueryData(key('e1'), place('e1', 600_000, 5))
    fakeHost.hub['mediaLibrary.markWatched'] = { ...place('e2', 2 * HOUR, 9), watched: true }
    await act(() => hook.current.writer.markWatched('sr1', true))
    expect(cached('e1')).toBeUndefined()
    expect(cached('e2')?.watched).toBe(true)
  })

  it('but keeps a newer position of the one it answered for', async () => {
    const hook = await mount(null)
    client.setQueryData(key('e2'), place('e2', 900_000, 20))
    fakeHost.hub['mediaLibrary.markWatched'] = place('e2', 0, 9)
    await act(() => hook.current.writer.markWatched('sr1', false))
    expect(cached('e2')?.positionMs).toBe(900_000)
  })

  it('also the one an open page shows: not known while the re-read fails', async () => {
    const hook = await mount(place('m1', 2_400_000, 5))
    fakeHost.hub['mediaLibrary.getProgress'] = refuse
    fakeHost.hub['mediaLibrary.markWatched'] = place('e2', 0, 9)
    await act(() => hook.current.writer.markWatched('sr1', false))
    await settle()
    expect(hook.current.saved.data).toBeUndefined()
    expect(hook.current.saved.isError).toBe(true)
  })
})

describe('the player left while the connection stalls', () => {
  it('opened again, it starts at the last position that was written', async () => {
    fakeHost.hub['mediaLibrary.getItem'] = title()
    fakeHost.hub['mediaLibrary.getProgress'] = place('m1', 600_000, 5)
    const view = show(createElement(MediaPlayerScreen, { itemId: 'm1' }))
    await waitFor(() => expect(fakeHost.videoSources.length).toBeGreaterThan(0))
    await settle()
    load(7200)
    at(2400)
    await settle()
    const never = (): Promise<never> => new Promise(() => undefined)
    fakeHost.hub['mediaLibrary.setProgress'] = never
    fakeHost.hub['mediaLibrary.getProgress'] = never
    at(2404)
    view.unmount()
    fakeHost.videoSources = []
    fakeHost.seeks = []
    show(createElement(MediaPlayerScreen, { itemId: 'm1' }))
    await waitFor(() => expect(fakeHost.videoSources.length).toBeGreaterThan(0))
    await settle()
    load(7200)
    expect(fakeHost.seeks).toEqual([2397])
  })
})

describe('a series marked unwatched while its pages cannot be read again', () => {
  it('the series page does not offer the old place', async () => {
    const row = title({
      id: 'e1',
      kind: 'episode',
      title: 'Part 1',
      seriesId: 'sr1',
      seasonNumber: 1,
      episodeNumber: 1,
      progress: place('e1', 2_400_000, 5),
    })
    fakeHost.hub['mediaLibrary.getItem'] = (input: Wire) =>
      input.itemId === 'sr1'
        ? { id: 'sr1', kind: 'series', title: 'Harbour Lights', addedAt: 1, playable: false }
        : row
    fakeHost.hub['mediaLibrary.listSeasons'] = [
      { seasonNumber: 1, episodeCount: 1, watchedCount: 0, posterUrl: null },
    ]
    fakeHost.hub['mediaLibrary.listEpisodes'] = [row]
    fakeHost.hub['mediaLibrary.listContinue'] = [
      { item: row, progress: place('e1', 2_400_000, 5), upNext: false },
    ]
    fakeHost.hub['mediaLibrary.getProgress'] = place('e1', 2_400_000, 5)
    const page = show(createElement(MediaSeriesScreen, { seriesId: 'sr1' }))
    await page.findByText(/^Resume S01E01/)
    for (const method of ['getProgress', 'listEpisodes', 'listContinue', 'listSeasons'])
      fakeHost.hub[`mediaLibrary.${method}`] = refuse
    fakeHost.hub['mediaLibrary.markWatched'] = place('e2', 0, 9)
    const { result } = renderHook(() => useMediaProgressWriter(), { wrapper })
    await act(() => result.current.markWatched('sr1', false))
    await settle()
    expect(page.queryByText(/^Resume S01E01/)).toBeNull()
    expect(page.getByText('Play S01E01')).toBeTruthy()
    expect(cached('e1')).toBeUndefined()
  })
})

describe('a title played on a TV', () => {
  const running = (state: string): Wire => ({
    sessionId: 's1',
    itemId: 'm1',
    deviceId: 1,
    userId: 'u1',
    state,
    positionMs: 0,
    durationMs: 2 * HOUR,
    startedAt: 10,
    endedReason: state === 'ended' ? 'stopped' : null,
  })
  const mount = async () => {
    const { result } = renderHook(
      () => ({ cast: useCastActions(), writer: useMediaProgressWriter() }),
      { wrapper },
    )
    await settle()
    return result
  }
  const start = { itemId: 'm1', deviceId: 1, positionMs: 600_000 }
  const write = (positionMs: number, playing: boolean) => ({
    itemId: 'm1',
    positionMs,
    durationMs: 2 * HOUR,
    playing,
  })
  beforeEach(() => {
    client.setQueryData(key('m1'), place('m1', 600_000, 5))
    fakeHost.hub['mediaCast.start'] = { ok: true, session: running('playing') }
    fakeHost.hub['mediaCast.stop'] = { positionMs: 700_000 }
  })

  it('what this device remembered is dropped when the TV takes it, not when it refuses', async () => {
    const hook = await mount()
    fakeHost.hub['mediaCast.start'] = { ok: false, reason: 'busy' }
    await act(() => hook.current.cast.start(start))
    expect(cached()?.positionMs).toBe(600_000)
    fakeHost.hub['mediaCast.start'] = { ok: true, session: running('playing') }
    await act(() => hook.current.cast.start(start))
    expect(cached()).toBeUndefined()
  })

  it('the last write of the player that handed it over is not remembered; playing here again is', async () => {
    const hook = await mount()
    await act(() => hook.current.writer.write(write(610_000, true)))
    await act(() => hook.current.cast.start(start))
    await act(() => hook.current.writer.write(write(612_000, false)))
    expect(cached()).toBeUndefined()
    await act(() => hook.current.writer.write(write(900_000, true)))
    expect(cached()?.positionMs).toBe(900_000)
  })

  it('what was read while the TV played is dropped when it is stopped', async () => {
    const hook = await mount()
    await act(() => hook.current.cast.stop({ sessionId: 's1', itemId: 'm1' }))
    expect(cached()).toBeUndefined()
  })

  it('and when the hub says the playback ended, once', async () => {
    const hook = await mount()
    await act(() => hook.current.cast.start(start))
    client.setQueryData(key('m1'), place('m1', 600_000, 5))
    fakeHost.hub['mediaCast.get'] = running('ended')
    renderHook(() => useCastSession('s1'), { wrapper })
    await waitFor(() => expect(cached()).toBeUndefined())
    client.setQueryData(key('m1'), place('m1', 800_000, 9))
    renderHook(() => useCastSession('s1'), { wrapper })
    await settle()
    expect(cached()?.positionMs).toBe(800_000)
  })

  it('a second title sent to a TV forgets the first, whose playback it may have replaced', async () => {
    const hook = await mount()
    await act(() => hook.current.cast.start(start))
    client.setQueryData(key('m1'), place('m1', 600_000, 5))
    await act(() => hook.current.cast.start({ ...start, itemId: 'm2' }))
    expect(cached()).toBeUndefined()
  })
})
