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

  it('a mark on a series forgets the episodes it did not answer for', async () => {
    const hook = await mount(null)
    client.setQueryData(key('e1'), place('e1', 600_000, 5))
    fakeHost.hub['mediaLibrary.markWatched'] = { ...place('e2', 2 * HOUR, 9), watched: true }
    await act(() => hook.current.writer.markWatched('sr1', true))
    expect(cached('e1')).toBeUndefined()
    expect(cached('e2')?.watched).toBe(true)
  })
})
