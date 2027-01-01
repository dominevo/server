// @vitest-environment jsdom
/**
 * The player's names and its queue, on the screen: what plays is named under the picture of an
 * upright phone; the queue lists the season that plays and a tap there writes where the person was
 * before the other episode opens; a film that stands alone has no queue; the details of the episode
 * open from the three dots while the picture goes on.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { collection } from './media-collection-fixture.js'
import { mountScreen } from './mount.js'

/** How many times each row of a list was drawn. */
const drawn = vi.hoisted(() => new Map<string, number>())
vi.mock('../components/MediaEpisodeRow.js', async (original) => {
  const real = await original<typeof import('../components/MediaEpisodeRow.js')>()
  const react = await import('react')
  return {
    ...real,
    EpisodeRow: (props: Parameters<typeof real.EpisodeRow>[0]) => {
      drawn.set(props.episode.id, (drawn.get(props.episode.id) ?? 0) + 1)
      return react.createElement(real.EpisodeRow, props)
    },
  }
})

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

const mount = async (itemId: string, item: unknown, hub: Record<string, unknown> = {}) => {
  const view = mountScreen(createElement(MediaPlayerScreen, { itemId }), {
    ...HUB,
    'mediaLibrary.getItem': item,
    ...hub,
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

describe('the queue of a series, while the picture plays', () => {
  it('draws no row again at every report of the place', async () => {
    const view = await mount('e1', EPISODE)
    act(() => fakeHost.video?.onProgress?.({ currentTime: 0.5 }))
    act(() => fakeHost.video?.onProgress?.({ currentTime: 300 }))
    fireEvent.click(await view.findByTestId('media-player-queue'))
    await view.findByTestId('media-episode-e2')
    const before = new Map(drawn)
    for (const seconds of [300.5, 301, 301.5, 302, 302.5, 303])
      act(() => fakeHost.video?.onProgress?.({ currentTime: seconds }))
    expect(drawn.get('e2')).toBe(before.get('e2'))
    expect(drawn.get('e1')).toBe(before.get('e1'))
  })

  it('says so when the list cannot be read, with a way to ask again', async () => {
    const view = await mount('e1', EPISODE, {
      'mediaLibrary.listEpisodes': () => {
        throw new Error('down')
      },
    })
    fireEvent.click(await view.findByTestId('media-player-queue'))
    expect((await view.findByTestId('media-queue-failed')).textContent).toContain(
      'The list could not be read',
    )
  })

  it('a row that cannot be played says so and does nothing', async () => {
    const view = await mount('e1', EPISODE, {
      'mediaLibrary.listEpisodes': [EPISODE, { ...SECOND, playable: false, playPath: null }],
    })
    fireEvent.click(await view.findByTestId('media-player-queue'))
    const row = await view.findByTestId('media-episode-e2')
    expect(row.textContent).toContain('Not available')
    const button = within(row).getByRole('button')
    expect(button).toHaveProperty('disabled', true)
    fireEvent.click(button)
    expect(fakeHost.navCalls.some((call) => call.method === 'replace')).toBe(false)
    expect(view.queryByTestId('media-queue-sheet')).not.toBeNull()
  })
})

describe('an episode whose season is not known', () => {
  it('has no queue: there is no list to show', async () => {
    const view = await mount('e1', { ...EPISODE, seasonNumber: null })
    await view.findByTestId('media-player-more')
    expect(view.queryByTestId('media-player-queue')).toBeNull()
  })
})

describe('a film of a collection', () => {
  const FILM = { ...MOVIE, id: 'lib-1' }
  const HELD = { 'mediaLibrary.getMovieCollection': { kind: 'read', collection: collection() } }

  it('has the films of it the library holds as its queue, and plays the one tapped', async () => {
    const view = await mount('lib-1', FILM, HELD)
    const button = await view.findByTestId('media-player-queue')
    expect(button.textContent).toContain('Tales of the Harbour')
    fireEvent.click(button)
    const sheet = await view.findByTestId('media-queue-sheet')
    await view.findByTestId('media-episode-lib-1')
    // the films the library does not hold are not a queue
    expect(sheet.textContent).not.toContain('Harbour 3')
    fireEvent.click(within(await view.findByTestId('media-episode-lib-2')).getByRole('button'))
    await waitFor(() =>
      expect(fakeHost.navCalls).toContainEqual({
        method: 'replace',
        args: ['Play', { id: 'lib-2' }],
      }),
    )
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

  it('list the chapters of a file that has them, and a pick goes there', async () => {
    const chapters = [
      { startSec: 0, endSec: 300, title: 'Arrival' },
      { startSec: 300, endSec: 1000, title: 'The Crossing' },
    ]
    const view = await mount('e1', { ...EPISODE, chapters })
    fireEvent.click(await view.findByTestId('media-player-more'))
    fireEvent.click(await view.findByTestId('media-more-chapters'))
    const sheet = await view.findByTestId('media-chapters-sheet')
    fireEvent.click(within(sheet).getByText('The Crossing'))
    await waitFor(() => expect(fakeHost.seeks.at(-1)).toBe(300))
  })

  it('have no chapters row for a file without any', async () => {
    const view = await mount('e1', EPISODE)
    fireEvent.click(await view.findByTestId('media-player-more'))
    await view.findByTestId('media-more-details')
    expect(view.queryByTestId('media-more-chapters')).toBeNull()
  })
})
