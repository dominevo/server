// @vitest-environment jsdom
/**
 * A picture of the media surface is never an empty box: a title without a picture, or one whose
 * picture failed, shows the app's placeholder; and a card that redraws does not hand the image a
 * new source object (on the web that fetched the picture again and left it invisible).
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MediaHomeScreen } from '../MediaHomeScreen.js'
import { MediaPoster } from '../components/MediaPoster.js'
import { imageSources, resetImageSources } from './host-stubs/expo-image.js'
import { mountScreen } from './mount.js'

afterEach(() => {
  cleanup()
  resetImageSources()
})

const headersFor = (): Readonly<Record<string, string>> => ({ authorization: 'Bearer x' })
const poster = (over: Record<string, unknown> = {}) =>
  createElement(MediaPoster, {
    uri: 'https://hub.test/p1.jpg',
    headersFor,
    width: 240,
    height: 135,
    ...over,
  })

describe('MediaPoster', () => {
  it('keeps one source object while its card redraws for another reason', () => {
    const view = render(poster({ onPlay: () => undefined, playLabel: 'Resume' }))
    view.rerender(poster({ onPlay: () => undefined, playLabel: 'Resume', progress: 0.4 }))
    view.rerender(poster({ onPlay: () => undefined, playLabel: 'Resume', progress: 0.5 }))
    expect(imageSources.length).toBeGreaterThanOrEqual(3)
    expect(new Set(imageSources).size).toBe(1)
  })

  it('takes a new source when the picture itself changes', () => {
    const view = render(poster())
    view.rerender(poster({ uri: 'https://hub.test/p2.jpg' }))
    expect(new Set(imageSources.map((s) => s.uri))).toEqual(
      new Set(['https://hub.test/p1.jpg', 'https://hub.test/p2.jpg']),
    )
  })

  it('draws the placeholder icon, not an empty box, when there is no picture', () => {
    const view = render(poster({ uri: null }))
    expect(view.getByTestId('media-poster-placeholder')).toBeTruthy()
    expect(view.container.querySelector('img')).toBeNull()
  })

  it('draws no placeholder over a picture', () => {
    const view = render(poster())
    expect(view.queryByTestId('media-poster-placeholder')).toBeNull()
  })

  it('draws the placeholder when the picture could not be loaded, until another one is given', () => {
    const view = render(poster())
    const img = view.container.querySelector('img')
    if (img === null) throw new Error('no image')
    fireEvent.error(img)
    expect(view.getByTestId('media-poster-placeholder')).toBeTruthy()
    view.rerender(poster({ uri: 'https://hub.test/p2.jpg' }))
    expect(view.queryByTestId('media-poster-placeholder')).toBeNull()
  })
})

describe('the "Continue watching" card', () => {
  const progress = {
    itemId: 'e1',
    positionMs: 60_000,
    durationMs: 600_000,
    updatedAt: 1,
    watched: false,
  }
  const episode = (posterPath: string | null) => ({
    id: 'e1',
    kind: 'episode',
    title: 'The Tide Table',
    year: 2021,
    seriesId: 'sr1',
    seasonNumber: 1,
    episodeNumber: 1,
    posterPath,
    addedAt: 1,
    durationMs: 600_000,
    playable: true,
    progress,
  })
  const show = (posterPath: string | null) => ({
    id: 'sr1',
    kind: 'series',
    title: 'Harbour Lights',
    posterPath,
    addedAt: 1,
    playable: true,
    progress: null,
  })
  const mount = (still: string | null, seriesPoster: string | null) =>
    mountScreen(createElement(MediaHomeScreen), {
      'mediaLibrary.listContinue': [{ item: episode(still), progress, upNext: false }],
      'mediaLibrary.listRecentlyAdded': [],
      'mediaLibrary.getItem': show(seriesPoster),
      'mediaLibrary.listWatchlist': { items: [], total: 0 },
    })
  const card = async (view: ReturnType<typeof mount>): Promise<HTMLElement> =>
    view.findByTestId('media-rail-continue')

  it('shows the still of the episode', async () => {
    const rail = await card(mount('/stills/e1.jpg', '/posters/sr1.jpg'))
    await waitFor(() =>
      expect(rail.querySelector('img')?.getAttribute('src')).toContain('/stills/e1.jpg'),
    )
  })

  it('falls back to the poster of the series when the episode has no still', async () => {
    const rail = await card(mount(null, '/posters/sr1.jpg'))
    await waitFor(() =>
      expect(rail.querySelector('img')?.getAttribute('src')).toContain('/posters/sr1.jpg'),
    )
    expect(rail.querySelector('[data-testid="media-poster-placeholder"]')).toBeNull()
  })

  it('falls back to the placeholder icon when there is no picture at all', async () => {
    const rail = await card(mount(null, null))
    expect(rail.querySelector('img')).toBeNull()
    expect(rail.querySelector('[data-testid="media-poster-placeholder"]')).not.toBeNull()
  })
})
