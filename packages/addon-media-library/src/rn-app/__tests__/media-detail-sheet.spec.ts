// @vitest-environment jsdom
/**
 * The detail sheet of a series, a film and an episode: one layout, as tall as what it says (the kit
 * caps it under the status bar), never a height of its own.
 */
import { createElement } from 'react'
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { MediaSeriesScreen } from '../MediaSeriesScreen.js'
import { DEFAULT_MEDIA_PREFS, useMediaPrefsStore } from '../media-prefs-store.js'
import type { HubAnswer } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

type Wire = Readonly<Record<string, unknown>>

const show = {
  id: 'sr1',
  kind: 'series',
  title: 'Harbour Lights',
  year: 2021,
  addedAt: 1,
  playable: false,
  overview: 'A keeper and a tide table that is always wrong.',
  posterPath: '/p/poster',
  fanartPath: '/p/fan',
}
const movie = {
  id: 'm1',
  kind: 'movie',
  title: 'Salt Road',
  year: 2019,
  addedAt: 1,
  durationMs: 6_300_000,
  playable: true,
  progress: null,
  overview: 'Two drivers and one truck.',
}
const person = (id: number, name: string): Wire => ({ id, name, photoPath: null })
const details = (itemId: string): Wire => ({
  itemId,
  genres: ['Drama'],
  runtimeMinutes: 47,
  certification: '12+',
  creators: [person(1, 'Orla Penn')],
  directors: [person(2, 'Ivo Marsh'), person(3, 'Nadia Corvi')],
  writers: [person(4, 'Tess Vale')],
  cast: [{ ...person(5, 'Bram Holt'), character: 'Keeper', order: 0 }],
  guestStars: [],
})

const series = (hub: Record<string, HubAnswer> = {}) =>
  mountScreen(createElement(MediaSeriesScreen, { seriesId: 'sr1' }), {
    'mediaLibrary.getItem': show,
    'mediaLibrary.getItemDetails': details('sr1'),
    'mediaLibrary.listSeasons': [
      { seasonNumber: 1, episodeCount: 1, watchedCount: 0, posterUrl: null },
    ],
    'mediaLibrary.listEpisodes': [
      {
        id: 'e1',
        kind: 'episode',
        title: 'Part 1',
        seriesId: 'sr1',
        seasonNumber: 1,
        episodeNumber: 1,
        addedAt: 1,
        durationMs: 2_820_000,
        playable: true,
        progress: null,
      },
    ],
    'mediaLibrary.listContinue': [],
    'mediaLibrary.listAbsentEpisodes': null,
    ...hub,
  })
const film = (hub: Record<string, HubAnswer> = {}) =>
  mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
    'mediaLibrary.getItem': movie,
    'mediaLibrary.getItemDetails': details('m1'),
    'mediaLibrary.getProgress': null,
    ...hub,
  })

type View = ReturnType<typeof series>

/** The page's picture opens the sheet, once the title is known. */
const openInfo = async (view: View, label: string): Promise<HTMLElement> => {
  const opener = await waitFor(() => {
    const found = view.container.querySelector<HTMLElement>(`[aria-label="${label}"]`)
    expect(found).not.toBeNull()
    expect(found!.hasAttribute('disabled')).toBe(false)
    return found!
  })
  fireEvent.click(opener)
  return view.getByTestId('media-series-info-sheet')
}

const expectNoHeightOfItsOwn = (sheet: HTMLElement): void => {
  const style = sheet.getAttribute('data-sheet-style') ?? ''
  expect(style).toContain('paddingBottom')
  expect(style).not.toMatch(/"(height|maxHeight)"/)
}

beforeEach(() => {
  useMediaPrefsStore.setState({ ...DEFAULT_MEDIA_PREFS, hydrated: true })
})
afterEach(cleanup)

describe('the series information sheet', () => {
  it('is the detail layout: picture, meta, whole overview and the facts in their box', async () => {
    const view = series()
    const sheet = await openInfo(view, 'About this series')
    const body = within(sheet).getByTestId('media-detail-body')
    expect(within(body).getByTestId('media-detail-picture')).toBeTruthy()
    expect(body.textContent).toContain('Harbour Lights')
    expect(body.textContent).toContain(show.overview)
    await waitFor(() => expect(within(body).getByTestId('media-info-facts')).toBeTruthy())
    expect(body.textContent).toContain('2021 · 1 season · 12+ · 47m')
    const facts = within(body).getByTestId('media-info-facts')
    expect(facts.textContent).toContain('Drama')
    expect(facts.textContent).toContain('Ivo Marsh, Nadia Corvi')
    expect(facts.textContent).not.toContain('12+')
  })

  it('has no height of its own', async () => {
    expectNoHeightOfItsOwn(await openInfo(series(), 'About this series'))
  })

  it('says that the details could not be read', async () => {
    const view = series({
      'mediaLibrary.getItemDetails': () => {
        throw new Error('down')
      },
    })
    const sheet = await openInfo(view, 'About this series')
    await waitFor(() => expect(within(sheet).getByTestId('media-info-failed')).toBeTruthy())
  })
})

describe('the film information sheet', () => {
  it('is the same layout, with no height of its own', async () => {
    const view = film()
    const sheet = await openInfo(view, 'About this movie')
    expectNoHeightOfItsOwn(sheet)
    const body = within(sheet).getByTestId('media-detail-body')
    expect(within(body).getByTestId('media-detail-picture')).toBeTruthy()
    expect(body.textContent).toContain(movie.overview)
    await waitFor(() => expect(within(body).getByTestId('media-info-facts')).toBeTruthy())
    expect(body.textContent).toContain('2019 · 12+ · 1h 45m')
  })
})

describe('the episode sheet and the cast sheet', () => {
  it('the episode sheet is that layout too, with no height of its own', async () => {
    const view = series()
    await waitFor(() => expect(view.getByTestId('media-episode-e1')).toBeTruthy())
    fireEvent.click(
      view
        .getByTestId('media-episode-e1')
        .querySelector('[aria-label="Episode details and options"]')!,
    )
    const sheet = view.getByTestId('media-episode-sheet')
    expectNoHeightOfItsOwn(sheet)
    expect(within(sheet).getByTestId('media-detail-body')).toBeTruthy()
  })

  it('the full cast has no height of its own', async () => {
    const view = film()
    fireEvent.click(await view.findByLabelText('Full cast'))
    expectNoHeightOfItsOwn(view.getByTestId('media-cast-sheet'))
  })
})
