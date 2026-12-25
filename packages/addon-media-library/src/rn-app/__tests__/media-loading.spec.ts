// @vitest-environment jsdom
/**
 * What a page of the media app looks like while the hub answers: every awaited part has a
 * placeholder in its own place, none lies on another, and a part that is late moves nothing.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { cleanup, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MediaBrowseScreen } from '../MediaBrowseScreen.js'
import { MediaCatalogueScreen } from '../MediaCatalogueScreen.js'
import { MediaHomeScreen } from '../MediaHomeScreen.js'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import type { FakeHost, HubAnswer } from './host-stubs/fake-host.js'
import { windowSize } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

beforeEach(() => {
  windowSize.width = 390
})
afterEach(cleanup)

const silent: HubAnswer = () => new Promise(() => undefined)
const film = (id: string) => ({
  id,
  kind: 'movie',
  title: `Title ${id}`,
  year: 2001,
  posterPath: null,
  addedAt: 1,
})
const page = (ids: readonly string[]) => ({
  items: ids.map(film),
  nextCursor: null,
  total: ids.length,
  sectionTotal: 5,
  facets: { states: [], genres: [], decades: [], ages: [] },
  letters: [],
  person: null,
})
const HOME: Record<string, HubAnswer> = {
  'mediaLibrary.listContinue': [
    {
      item: film('c1'),
      progress: { itemId: 'c1', positionMs: 5, durationMs: 60_000, updatedAt: 1, watched: false },
      upNext: false,
    },
  ],
  'mediaLibrary.listRecentlyAdded': [{ ...film('r1'), reason: 'new' }],
  'mediaLibrary.listWatchlist': { items: [film('w1')], total: 1 },
  'mediaLibrary.browse': page(['b1']),
}
const ALL_SILENT = Object.fromEntries(Object.keys(HOME).map((method) => [method, silent]))
const admin = (host: FakeHost): void => {
  host.isAdmin = true
}
const rails = (root: ParentNode): readonly (string | undefined)[] =>
  [...root.querySelectorAll<HTMLElement>('[data-testid^="media-rail-"]')].map(
    (rail) => rail.dataset.testid,
  )
const boxes = (root: ParentNode): readonly Element[] => [
  ...root.querySelectorAll('[data-skeleton]'),
]

describe('the home while it loads', () => {
  it('has a placeholder for every shelf, in the order of the shelves', () => {
    const view = mountScreen(createElement(MediaHomeScreen), ALL_SILENT)
    expect(rails(view.container)).toEqual([
      'media-rail-continue-pending',
      'media-rail-watchlist-pending',
      'media-rail-recent-pending',
      'media-rail-unwatched-movies-pending',
      'media-rail-comedies-pending',
      'media-rail-series-to-finish-pending',
    ])
  })

  it.each([
    ['listContinue', ['continue']],
    ['listWatchlist', ['watchlist']],
    ['listRecentlyAdded', ['recent']],
    ['browse', ['unwatched-movies', 'comedies', 'series-to-finish']],
  ] as const)('a late %s keeps its own place among the shelves that are there', async (method, late) => {
    const view = mountScreen(createElement(MediaHomeScreen), {
      ...HOME,
      [`mediaLibrary.${method}`]: silent,
    })
    const other = late[0] === 'recent' ? 'media-rail-watchlist' : 'media-rail-recent'
    await view.findByTestId(other)
    await waitFor(() =>
      expect(rails(view.container).filter((id) => id?.endsWith('-pending'))).toEqual(
        late.map((id) => `media-rail-${id}-pending`),
      ),
    )
    const order = [
      'continue',
      'watchlist',
      'recent',
      'unwatched-movies',
      'comedies',
      'series-to-finish',
    ]
    const places = rails(view.container).map((id) =>
      order.indexOf(String(id).replace('media-rail-', '').replace('-pending', '')),
    )
    expect(places).toEqual([...places].sort((a, b) => a - b))
  })

  it('leaves no placeholder once everything answered, nor for a shelf with nothing in it', async () => {
    const view = mountScreen(createElement(MediaHomeScreen), {
      ...HOME,
      'mediaLibrary.listWatchlist': { items: [], total: 0 },
    })
    await view.findByTestId('media-rail-series-to-finish')
    await waitFor(() => expect(boxes(view.container)).toHaveLength(0))
    expect(view.queryByTestId('media-rail-watchlist')).toBeNull()
  })

  it('is not empty while My list has not answered', async () => {
    const view = mountScreen(createElement(MediaHomeScreen), {
      'mediaLibrary.listContinue': [],
      'mediaLibrary.listRecentlyAdded': [],
      'mediaLibrary.browse': page([]),
      'mediaLibrary.listWatchlist': silent,
    })
    await waitFor(() => expect(rails(view.container)).toEqual(['media-rail-watchlist-pending']))
    expect(view.queryByText('The media library is empty')).toBeNull()
  })
})

describe('the Catalogue while it loads', () => {
  it('fills the page with rows, each in a box of its own', () => {
    const view = mountScreen(
      createElement(MediaCatalogueScreen),
      { 'mediaLibrary.listFollowed': silent, 'mediaLibrary.calendar': silent },
      admin,
    )
    const rows = view.getAllByTestId('media-catalogue-row-pending')
    // a row with a picture is 82 high: these reach the foot of the window
    expect(rows.length * 82).toBeGreaterThanOrEqual(windowSize.height)
  })

  it('is laid out as the page also before it is known who asks', () => {
    const view = mountScreen(
      createElement(MediaCatalogueScreen),
      { 'mediaLibrary.listFollowed': silent },
      (host) => {
        host.isAdmin = false
      },
    )
    expect(view.getAllByTestId('media-catalogue-row-pending').length).toBeGreaterThan(5)
    expect(view.queryByTestId('media-catalogue-search')).toBeNull()
  })
})

describe('a film while it loads', () => {
  it('has the box of its facts and a whole overview awaited, then the facts or nothing', async () => {
    let answer: (detail: unknown) => void = () => undefined
    const detail = new Promise((done) => {
      answer = done
    })
    const view = mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
      'mediaLibrary.getItem': () => detail,
      'mediaLibrary.getItemDetails': silent,
      'mediaLibrary.getProgress': null,
    })
    expect(view.getByTestId('media-facts-pending')).toBeTruthy()
    // title and line, Play, three facts of two words, five lines of overview, the cast
    expect(boxes(view.container).length).toBeGreaterThan(14)
    answer({ ...film('m1'), playable: true, durationMs: 60_000 })
    await view.findByText('Title m1')
    expect(view.queryByTestId('media-facts-pending')).toBeNull()
  })
})

describe('no placeholder is given a size of its own', () => {
  it.each([
    ['home', createElement(MediaHomeScreen)],
    ['catalogue', createElement(MediaCatalogueScreen)],
    ['a section', createElement(MediaBrowseScreen, { section: 'movies' })],
    ['a film', createElement(MediaMovieScreen, { movieId: 'm1' })],
  ])('%s: each fills a box, one box each', async (_name, screen) => {
    const view = mountScreen(
      screen,
      {
        ...ALL_SILENT,
        'mediaLibrary.listFollowed': silent,
        'mediaLibrary.calendar': silent,
        'mediaLibrary.getItem': silent,
        'mediaLibrary.getItemDetails': silent,
        'mediaLibrary.getProgress': silent,
      },
      admin,
    )
    await waitFor(() => expect(boxes(view.container).length).toBeGreaterThan(3))
    const drawn = boxes(view.container)
    expect(drawn.filter((box) => box.getAttribute('data-skeleton') !== 'fills')).toEqual([])
    expect(new Set(drawn.map((box) => box.parentElement)).size).toBe(drawn.length)
  })

  it('nor anywhere else in the app', () => {
    const root = join(import.meta.dirname, '..')
    const styled = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__'))
      .filter((file) => /<SkeletonBox\s+[^/>]/.test(readFileSync(join(root, file), 'utf8')))
    expect(styled).toEqual([])
  })
})
