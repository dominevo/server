// @vitest-environment jsdom
/**
 * The player's names and its queue, on the screen: what plays is named under the picture of an
 * upright phone; the queue lists the season that plays and a tap there writes where the person was
 * before the other episode opens; a film that stands alone has no queue; the details of the episode
 * open from the three dots while the picture goes on.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

const FILE = {
  container: 'mp4',
  sizeBytes: 1,
  durationMs: 1_000_000,
  probed: true,
  streams: [],
}
const MOVIE = {
  id: 'm1',
  kind: 'movie',
  title: 'The Long Harbour',
  addedAt: 1,
  playable: true,
  playPath: '/m/1',
  durationMs: 1_000_000,
  progress: null,
  file: FILE,
}
const EPISODE = {
  ...MOVIE,
  id: 'e1',
  kind: 'episode',
  title: 'A Door Left Open',
  seriesId: 'sr',
  seasonNumber: 2,
  episodeNumber: 1,
}
const SECOND = { ...EPISODE, id: 'e2', episodeNumber: 2, title: 'Second' }
const HUB = {
  'mediaLibrary.getProgress': null,
  'mediaLibrary.listEpisodes': [EPISODE, SECOND],
  'mediaLibrary.listSeasons': [],
}

const mount = async (itemId: string, item: unknown) => {
  const view = mountScreen(createElement(MediaPlayerScreen, { itemId }), {
    ...HUB,
    'mediaLibrary.getItem': item,
  })
  await waitFor(() => expect(fakeHost.video).not.toBeNull())
  act(() => fakeHost.video?.onLoad?.({ duration: 1000, audioTracks: [], textTracks: [] }))
  return view
}
const writes = () => fakeHost.mutations.filter((m) => m.method === 'setProgress')

describe('what plays, on an upright phone', () => {
  it('is named under the picture: the place in the series and the whole title', async () => {
    const view = await mount('e1', EPISODE)
    const heading = await view.findByTestId('media-player-heading')
    expect(heading.textContent).toContain('S2 E1')
    expect(heading.textContent).toContain('A Door Left Open')
  })
})

describe('the queue of a series', () => {
  it('plays the episode tapped, after writing where this one was', async () => {
    const view = await mount('e1', EPISODE)
    act(() => fakeHost.video?.onProgress?.({ currentTime: 0.5 }))
    act(() => fakeHost.video?.onProgress?.({ currentTime: 300 }))
    fireEvent.click(await view.findByTestId('media-player-queue'))
    await view.findByTestId('media-queue-sheet')
    const before = writes().length
    fireEvent.click(within(await view.findByTestId('media-episode-e2')).getByRole('button'))
    await waitFor(() =>
      expect(fakeHost.navCalls).toContainEqual({ method: 'replace', args: ['Play', { id: 'e2' }] }),
    )
    expect(writes().length).toBeGreaterThan(before)
    expect(writes().at(-1)?.input).toMatchObject({ itemId: 'e1' })
  })

  it('only closes on the episode that already plays', async () => {
    const view = await mount('e1', EPISODE)
    fireEvent.click(await view.findByTestId('media-player-queue'))
    fireEvent.click(within(await view.findByTestId('media-episode-e1')).getByRole('button'))
    await waitFor(() => expect(view.queryByTestId('media-queue-sheet')).toBeNull())
    expect(fakeHost.navCalls.some((call) => call.method === 'replace')).toBe(false)
  })
})

describe('a film that stands alone', () => {
  it('has no queue', async () => {
    const view = await mount('m1', MOVIE)
    await view.findByTestId('media-player-more')
    expect(view.queryByTestId('media-player-queue')).toBeNull()
  })
})

describe('the three dots', () => {
  it('open the details of the episode and leave the picture playing', async () => {
    const view = await mount('e1', EPISODE)
    fireEvent.click(await view.findByTestId('media-player-more'))
    fireEvent.click(await view.findByTestId('media-more-details'))
    await view.findByTestId('media-episode-sheet')
    expect(fakeHost.video?.paused).toBe(false)
  })
})
