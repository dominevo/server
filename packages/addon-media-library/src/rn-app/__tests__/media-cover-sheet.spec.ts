// @vitest-environment jsdom
/**
 * The cover of a season: offered in the series menu to an administrator only, picked from what the
 * hub lists, and named by id.
 */
import { createElement } from 'react'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MediaSeriesScreen } from '../MediaSeriesScreen.js'
import {
  coverFilters,
  coverTileWidth,
  filteredCovers,
  parseSeasonCovers,
} from '../media-season-covers.js'
import { DEFAULT_MEDIA_PREFS, useMediaPrefsStore } from '../media-prefs-store.js'
import { fakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

const cover = (id: string, over: Readonly<Record<string, unknown>> = {}) => ({
  id,
  kind: 'season',
  language: null,
  textless: false,
  previewUrl: `/p/${id}`,
  ...over,
})
const answer = {
  automaticUrl: '/p/auto',
  chosenId: null,
  unread: false,
  covers: [
    cover('a', { language: 'it' }),
    cover('b', { textless: true }),
    cover('c', { language: 'en' }),
    cover('d', { kind: 'series' }),
    cover('e', { kind: 'file' }),
  ],
}

const mount = (admin: boolean, hub: Record<string, HubAnswer> = {}) =>
  mountScreen(
    createElement(MediaSeriesScreen, { seriesId: 'sr1' }),
    {
      'mediaLibrary.getItem': {
        id: 'sr1',
        kind: 'series',
        title: 'Harbour Lights',
        addedAt: 1,
        playable: false,
      },
      'mediaLibrary.listSeasons': [
        { seasonNumber: 2, episodeCount: 1, watchedCount: 0, posterUrl: null },
      ],
      'mediaLibrary.listEpisodes': [
        {
          id: 'e1',
          kind: 'episode',
          title: 'Part',
          seriesId: 'sr1',
          seasonNumber: 2,
          episodeNumber: 1,
          addedAt: 1,
          playable: true,
          progress: null,
        },
      ],
      'mediaLibrary.listContinue': [],
      'mediaLibrary.listSeasonCovers': answer,
      'mediaLibrary.setSeasonCover': { chosenId: 'a' },
      ...hub,
    },
    (host) => {
      host.isAdmin = admin
    },
  )

const openMenu = async (view: ReturnType<typeof mount>) => {
  await view.findByTestId('media-episode-e1')
  fireEvent.click(await view.findByTestId('media-series-menu-button'))
}

beforeEach(() => useMediaPrefsStore.setState({ ...DEFAULT_MEDIA_PREFS, hydrated: true }))
afterEach(cleanup)

describe('change cover', () => {
  it('is not offered to who is not an administrator', async () => {
    const view = mount(false)
    await openMenu(view)
    expect(view.queryByTestId('media-menu-season-cover')).toBeNull()
  })

  it('picks a listed picture and sends its id, nothing else', async () => {
    const view = mount(true)
    await openMenu(view)
    fireEvent.click(view.getByTestId('media-menu-season-cover'))
    fireEvent.click(await view.findByTestId('media-cover-a'))
    fireEvent.click(view.getByTestId('media-cover-use'))
    await waitFor(() =>
      expect(fakeHost.mutations).toContainEqual({
        method: 'setSeasonCover',
        input: { seriesId: 'sr1', seasonNumber: 2, coverId: 'a' },
      }),
    )
  })

  it('goes back to the automatic one with no id', async () => {
    const view = mount(true, { 'mediaLibrary.listSeasonCovers': { ...answer, chosenId: 'a' } })
    await openMenu(view)
    fireEvent.click(view.getByTestId('media-menu-season-cover'))
    fireEvent.click(await view.findByTestId('media-cover-auto'))
    fireEvent.click(view.getByTestId('media-cover-use'))
    await waitFor(() => expect(fakeHost.mutations.at(-1)?.input).toMatchObject({ coverId: null }))
  })

  it('a list that could not be read says so, and offers no picture', async () => {
    const view = mount(true, {
      'mediaLibrary.listSeasonCovers': () => Promise.reject(new Error('down')),
    })
    await openMenu(view)
    fireEvent.click(view.getByTestId('media-menu-season-cover'))
    expect(await view.findByText('Could not read the covers')).toBeTruthy()
    expect(view.queryByTestId('media-cover-auto')).toBeNull()
  })
})

describe('the filters', () => {
  const parsed = parseSeasonCovers(answer)!

  it('are all, without text, and the languages offered, the app’s first', () => {
    expect(coverFilters(parsed.covers, 'it').map((f) => [f.id, f.name])).toEqual([
      ['all', null],
      ['textless', null],
      ['it', 'Italiano'],
      ['en', 'Inglese'],
    ])
    expect(filteredCovers(parsed.covers, 'textless').map((c) => c.id)).toEqual(['b'])
  })

  it('an unreadable answer is not an empty one', () => {
    expect(parseSeasonCovers({})).toBeNull()
  })
})

describe('the grid of covers', () => {
  it('fits three framed tiles in the width it is given', () => {
    const width = coverTileWidth(325, 12, 2)
    expect(3 * (width + 4) + 2 * 12).toBeLessThanOrEqual(325)
    expect(3 * (width + 5) + 2 * 12).toBeGreaterThan(325)
  })
})
