// @vitest-environment jsdom
/**
 * The shelves of the home and the full list behind each: what a shelf asks the hub, when it is
 * drawn, what "See all" opens, and the whole of My list.
 */
import { createElement } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MediaSameGenre } from '../components/MediaSameGenre.js'
import { MediaHomeScreen } from '../MediaHomeScreen.js'
import { MediaListScreen } from '../MediaListScreen.js'
import type { ContinueRef } from '../media-continuity.js'
import { comedyGenre } from '../media-home.js'
import { useDismissContinue } from '../use-continue-dismiss.js'
import { fakeHost, resetFakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { longPress } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

type Input = Readonly<Record<string, unknown>>

const row = (id: string, over: Input = {}): Input => ({
  id,
  kind: 'movie',
  title: `Title ${id}`,
  year: 2001,
  posterPath: null,
  addedAt: 1,
  watchlisted: false,
  ...over,
})
const page = (items: readonly Input[], over: Input = {}): Input => ({
  items,
  nextCursor: null,
  total: items.length,
  sectionTotal: 50,
  facets: { states: [], genres: [], decades: [], ages: [] },
  letters: [],
  person: null,
  ...over,
})
const GENRES = {
  states: [{ value: 'watched', count: 1 }],
  decades: [],
  ages: [],
  genres: [
    { value: 'Dramma', count: 9 },
    { value: 'Commedia', count: 4 },
  ],
}

function isComedy(input: Input): boolean {
  return JSON.stringify(input.filters ?? {}).includes('Commedia')
}

/** A hub that knows every method of the home, and records what `browse` was asked. */
function hub(over: Record<string, HubAnswer> = {}): {
  readonly asked: Input[]
  readonly answers: Record<string, HubAnswer>
} {
  const asked: Input[] = []
  return {
    asked,
    answers: {
      'mediaLibrary.listContinue': [],
      'mediaLibrary.listRecentlyAdded': [{ ...row('r1'), reason: 'new' }],
      'mediaLibrary.listWatchlist': { items: [row('w1', { watchlisted: true })], total: 34 },
      'mediaLibrary.browse': (input: Input) => {
        asked.push(input)
        if (input.section === 'series')
          return page([row('s1', { kind: 'series', title: 'Open series' })], { total: 4 })
        if (isComedy(input)) return page([row('c1')], { total: 9, facets: GENRES })
        return page([row('m1')], { total: 37, facets: GENRES })
      },
      ...over,
    },
  }
}

const home = createElement(MediaHomeScreen)
const pushed = (): unknown =>
  fakeHost.navCalls.filter((call) => call.method === 'push').at(-1)?.args

afterEach(cleanup)

describe('the shelves of the home', () => {
  it('draws the films, comedies and series of the library, with how many there are', async () => {
    const { asked, answers } = hub()
    const view = mountScreen(home, answers)
    const films = await view.findByTestId('media-rail-unwatched-movies')
    expect(within(films).getByText('Title m1')).toBeTruthy()
    expect(within(films).getByText('37')).toBeTruthy()
    expect(within(await view.findByTestId('media-rail-comedies')).getByText('9')).toBeTruthy()
    expect(within(view.getByTestId('media-rail-series-to-finish')).getByText('4')).toBeTruthy()
    expect(within(view.getByTestId('media-rail-watchlist')).getByText('34')).toBeTruthy()
    expect(asked).toHaveLength(3)
    expect(asked[0]).toMatchObject({
      section: 'movies',
      limit: 20,
      sort: { by: 'added', direction: 'desc' },
      filters: { states: ['unwatched'] },
    })
    expect(asked.find(isComedy)).toMatchObject({
      section: 'movies',
      filters: { states: ['unwatched'], genres: ['Commedia'] },
    })
    expect(asked.find((input) => input.section === 'series')).toMatchObject({
      filters: { states: ['inProgress'] },
    })
    // a title without a file cannot be played: no shelf offers one
    expect(asked.map((input) => input.playable)).toEqual([true, true, true])
  })

  it('"same genre" under a film offers only what can be played', async () => {
    const { asked, answers } = hub()
    mountScreen(createElement(MediaSameGenre, { itemId: 'm9', genre: 'Dramma' }), answers)
    await waitFor(() => expect(asked).toHaveLength(1))
    expect(asked[0]).toMatchObject({ section: 'movies', playable: true })
  })

  it('does not draw an empty shelf, nor comedies of a library that has none', async () => {
    const { asked, answers } = hub({
      'mediaLibrary.browse': (input: Input) => {
        asked.push(input)
        return page([], { facets: { ...GENRES, genres: [{ value: 'Dramma', count: 2 }] } })
      },
    })
    const view = mountScreen(home, answers)
    await view.findByTestId('media-rail-recent')
    await waitFor(() => expect(asked).toHaveLength(2))
    expect(view.queryByTestId('media-rail-unwatched-movies')).toBeNull()
    expect(view.queryByTestId('media-rail-comedies')).toBeNull()
    expect(view.queryByTestId('media-rail-series-to-finish')).toBeNull()
  })

  it('a shelf that fails leaves the rest of the home alone', async () => {
    const { answers } = hub({
      'mediaLibrary.browse': () => {
        throw new Error('down')
      },
    })
    const view = mountScreen(home, answers)
    await view.findByTestId('media-rail-recent')
    expect(view.getByTestId('media-rail-watchlist')).toBeTruthy()
    expect(view.queryByText('Could not load the media library')).toBeNull()
  })

  it('an older hub shows the shelves it knows, and only My list opens whole', async () => {
    const { answers } = hub({ 'mediaLibrary.browse': null })
    const view = mountScreen(home, answers)
    await view.findByTestId('media-rail-recent')
    await waitFor(() =>
      expect(view.getAllByLabelText(/^See all: /).map((e) => e.getAttribute('aria-label'))).toEqual(
        ['See all: My list'],
      ),
    )
    expect(view.queryByTestId('media-rail-unwatched-movies')).toBeNull()
  })

  it('"See all" of a shelf opens its list, a comedy one with the genre the hub named', async () => {
    const { answers } = hub()
    const view = mountScreen(home, answers)
    await view.findByTestId('media-rail-comedies')
    const cases: readonly [string, Input][] = [
      ['See all: My list', { id: 'my-list' }],
      ['See all: Recently added', { id: 'recent' }],
      ['See all: Movies you have not watched', { id: 'unwatched-movies' }],
      ['See all: Comedies you have not watched', { id: 'comedies', genre: 'Commedia' }],
      ['See all: Series to finish', { id: 'series-to-finish' }],
    ]
    for (const [label, params] of cases) {
      fireEvent.click(view.getByLabelText(label))
      expect(pushed()).toEqual(['List', params])
    }
  })
})

describe('comedyGenre — the genre as the library spells it', () => {
  it('finds it in the languages TMDB answers in, and nothing else', () => {
    const of = (...values: string[]): string | null =>
      comedyGenre(values.map((value) => ({ value, count: 1 })))
    expect(of('Drama', 'Comedy')).toBe('Comedy')
    expect(of('Commedia')).toBe('Commedia')
    expect(of('Comédie')).toBe('Comédie')
    expect(of('Komödie')).toBe('Komödie')
    expect(of('Tragicomedy', 'Drama')).toBeNull()
  })
})

describe('the whole of My list', () => {
  const list = createElement(MediaListScreen, { list: 'my-list' })
  const many = Array.from({ length: 75 }, (_, i) =>
    row(`w${i}`, { watchlisted: true, ...(i === 1 ? { progress: progress(true) } : {}) }),
  )
  function progress(watched: boolean): Input {
    return { itemId: 'w1', positionMs: 0, durationMs: 1, watched, updatedAt: 1 }
  }
  const paged: HubAnswer = (input: Input) => {
    const offset = Number(input.offset)
    return { items: many.slice(offset, offset + Number(input.limit)), total: many.length }
  }

  it('goes past the twenty of the shelf, page after page, and says how many there are', async () => {
    const view = mountScreen(list, { 'mediaLibrary.listWatchlist': paged })
    await view.findByText('75 titles')
    expect(fakeHost.header).toMatchObject({ form: 'inner', title: 'My list' })
    expect(view.getByText('Title w59')).toBeTruthy()
    expect(view.queryByText('Title w74')).toBeNull()
    fireEvent.click(view.getByTestId('media-my-list-end'))
    await view.findByText('Title w74')
  })

  it('marks what is watched, a series by the state the hub gives, and nothing it does not know', async () => {
    const view = mountScreen(list, {
      'mediaLibrary.listWatchlist': {
        items: [
          row('film', { progress: progress(true) }),
          row('seen', { kind: 'series', watchState: 'watched' }),
          row('half', { kind: 'series', watchState: 'inProgress' }),
          row('old-hub', { kind: 'series' }),
        ],
        total: 4,
      },
    })
    await view.findByText('Title film')
    expect(view.getAllByLabelText('Watched')).toHaveLength(2)
    expect(within(view.getByLabelText('Title seen')).getByLabelText('Watched')).toBeTruthy()
    expect(within(view.getByLabelText('Title film')).getByLabelText('Watched')).toBeTruthy()
  })

  it('offers to take a title off the list from its menu', async () => {
    const view = mountScreen(list, {
      'mediaLibrary.listWatchlist': { items: [row('a', { watchlisted: true })], total: 1 },
    })
    longPress(await view.findByLabelText('Title a'))
    expect(await view.findByText('Remove from My list')).toBeTruthy()
  })

  it('keeps loading, failed and empty apart', async () => {
    const pending = mountScreen(list, {
      'mediaLibrary.listWatchlist': () => new Promise(() => undefined),
    })
    expect(pending.getByTestId('media-list-pending')).toBeTruthy()
    cleanup()
    const failed = mountScreen(list, {
      'mediaLibrary.listWatchlist': () => {
        throw new Error('down')
      },
    })
    await failed.findByText('Could not load the list')
    cleanup()
    const empty = mountScreen(list, { 'mediaLibrary.listWatchlist': { items: [], total: 0 } })
    await empty.findByText('My list is empty')
  })
})

describe('the list behind the other shelves', () => {
  it('opens the browse list on the shelf’s own filters and leaves the section’s choice alone', async () => {
    const { asked, answers } = hub()
    const view = mountScreen(
      createElement(MediaListScreen, { list: 'comedies', genre: 'Commedia' }),
      answers,
    )
    await view.findByText('Title c1')
    expect(fakeHost.header).toMatchObject({ title: 'Comedies you have not watched' })
    expect(asked[0]).toMatchObject({
      section: 'movies',
      limit: 60,
      filters: { states: ['unwatched'], genres: ['Commedia'] },
    })
    fireEvent.click(view.getByText('Watched'))
    await waitFor(() => expect(asked.length).toBeGreaterThan(1))
    expect([...fakeHost.kitStorage.keys()].filter((key) => key.startsWith('media-browse'))).toEqual(
      [],
    )
  })

  it.each([
    ['continue', { section: 'titles', shelf: 'continue' }],
    ['recent', { section: 'titles', shelf: 'recent' }],
    ['unwatched-movies', { section: 'movies', playable: true }],
    ['comedies', { section: 'movies', playable: true }],
    ['series-to-finish', { section: 'series', playable: true }],
  ] as const)('%s asks the hub for the list of its own shelf, page after page', async (id, ask) => {
    const asked: Input[] = []
    const view = mountScreen(createElement(MediaListScreen, { list: id }), {
      'mediaLibrary.browse': (input: Input) => {
        asked.push(input)
        return input.cursor === undefined
          ? page([row('p1')], { nextCursor: 'next', total: 2 })
          : page([row('p2')], { total: 2 })
      },
    })
    await view.findByText('Title p1')
    fireEvent.click(view.getByTestId('media-browse-list-end'))
    await view.findByText('Title p2')
    expect(asked).toHaveLength(2)
    for (const input of asked) expect(input).toMatchObject(ask)
  })

  it('a title taken off Continue watching is gone from its full list when that is opened again', async () => {
    let dismiss: (removed: ContinueRef) => void = () => undefined
    let gone = false
    const Opened = ({ open }: { readonly open: boolean }) => {
      dismiss = useDismissContinue()
      return open ? createElement(MediaListScreen, { list: 'continue' }) : null
    }
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    })
    resetFakeHost()
    Object.assign(fakeHost.hub, {
      'mediaLibrary.browse': () => page(gone ? [row('b')] : [row('a'), row('b')]),
      'mediaLibrary.dismissContinue': () => {
        gone = true
        return { ok: true }
      },
    })
    const tree = (open: boolean) =>
      createElement(QueryClientProvider, { client }, createElement(Opened, { open }))
    const view = render(tree(true))
    await view.findByText('Title a')
    view.rerender(tree(false))
    await act(async () => {
      dismiss({ id: 'a', seriesId: null })
      await Promise.resolve()
    })
    view.rerender(tree(true))
    await waitFor(() => expect(view.queryByText('Title a')).toBeNull())
    expect(view.getByText('Title b')).toBeTruthy()
  })
})
