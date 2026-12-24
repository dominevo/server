// @vitest-environment jsdom
/**
 * The Series / Movies / Videos lists: the hub filters, counts, sorts and pages; the screen keeps
 * "not answered", "failed", "nothing here" and "nothing with these filters" apart, remembers the
 * choice per section on the device, and still lists on a hub without the browse method.
 */
import { createElement } from 'react'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MediaBrowseScreen } from '../MediaBrowseScreen.js'
import { MediaPersonScreen } from '../MediaPersonScreen.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { windowSize } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

type Input = Readonly<Record<string, unknown>>

const title = (id: string, name: string): Record<string, unknown> => ({
  id,
  kind: 'movie',
  title: name,
  year: 2001,
  posterPath: null,
  addedAt: 1,
})

const FACETS = {
  states: [
    { value: 'unwatched', count: 3 },
    { value: 'inProgress', count: 1 },
    { value: 'watched', count: 2 },
  ],
  genres: [
    { value: 'Drama', count: 4 },
    { value: 'Comedy', count: 2 },
  ],
  decades: [{ value: 1990, count: 5 }],
}

interface Hub {
  readonly asked: Input[]
  readonly answers: Record<string, unknown>
}

/** A hub whose `browse` answers `page(input)` and records every input. */
function hubWith(page: (input: Input) => unknown): Hub {
  const asked: Input[] = []
  return {
    asked,
    answers: {
      'mediaLibrary.browse': (input: Input): unknown => {
        asked.push(input)
        return page(input)
      },
    },
  }
}

const pageOf = (items: readonly unknown[], over: Record<string, unknown> = {}): unknown => ({
  items,
  nextCursor: null,
  total: items.length,
  sectionTotal: 6,
  facets: FACETS,
  letters: [],
  person: null,
  ...over,
})

const movies = createElement(MediaBrowseScreen, { section: 'movies' })

beforeEach(() => {
  windowSize.width = 390
})
afterEach(cleanup)

describe('the four states of a list', () => {
  it('is loading, not empty, while the hub has not answered', () => {
    const view = mountScreen(movies, { 'mediaLibrary.browse': () => new Promise(() => undefined) })
    expect(view.getByTestId('media-browse-pending')).toBeTruthy()
    expect(view.queryByText('No movies yet')).toBeNull()
  })

  it('a failed read is an error with a retry, not an empty section', async () => {
    let fail = true
    const view = mountScreen(movies, {
      'mediaLibrary.browse': () => {
        if (fail) throw new Error('down')
        return pageOf([title('a', 'Amber Road')])
      },
    })
    await view.findByText('Could not load the list')
    expect(view.queryByText('No movies yet')).toBeNull()
    fail = false
    fireEvent.click(view.getByText('Retry'))
    await view.findByText('Amber Road')
  })

  it('a section that holds nothing says so, with no filter to change', async () => {
    const view = mountScreen(movies, hubWith(() => pageOf([], { sectionTotal: 0 })).answers)
    await view.findByText('No movies yet')
    expect(view.queryByTestId('media-browse-pills')).toBeNull()
  })

  it('filters that leave nothing say that, keep the filters on screen and offer to clear them', async () => {
    const hub = hubWith((input) =>
      input.filters === undefined ? pageOf([title('a', 'Amber Road')]) : pageOf([]),
    )
    const view = mountScreen(movies, hub.answers, (host) => {
      host.kitStorage.set(
        'media-browse/movies',
        JSON.stringify({ sort: { by: 'title', direction: 'asc' }, states: ['watched'] }),
      )
    })
    await view.findByText('No results with these filters')
    expect(view.queryByText('No movies yet')).toBeNull()
    expect(view.getByTestId('media-browse-pills')).toBeTruthy()
    expect(view.getByTestId('media-browse-count').textContent).toBe('0 of 6 movies')
    fireEvent.click(view.getByText('Clear filters'))
    await view.findByText('Amber Road')
    expect(hub.asked.at(-1)?.filters).toBeUndefined()
  })
})

describe('filters and order', () => {
  it('a pill asks the hub for that state and the choice is kept on the device, per section', async () => {
    const hub = hubWith(() => pageOf([title('a', 'Amber Road')]))
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Amber Road')
    expect(hub.asked[0]).toMatchObject({ section: 'movies', limit: 60 })
    expect(hub.asked[0]?.filters).toBeUndefined()
    fireEvent.click(view.getByTestId('media-browse-pills-state:unwatched'))
    await waitFor(() => expect(hub.asked.at(-1)?.filters).toEqual({ states: ['unwatched'] }))
    await waitFor(() =>
      expect(fakeHost.kitStorage.get('media-browse/movies')).toContain('"unwatched"'),
    )
    expect(fakeHost.kitStorage.get('media-browse/series')).toBeUndefined()
  })

  it('opens on the choice the device remembers, and asks nothing before it was read', async () => {
    const hub = hubWith(() => pageOf([title('a', 'Amber Road')]))
    const view = mountScreen(movies, hub.answers, (host) => {
      host.kitStorage.set(
        'media-browse/movies',
        JSON.stringify({ sort: { by: 'added', direction: 'desc' }, genres: ['Drama'] }),
      )
    })
    await view.findByText('Amber Road')
    expect(hub.asked).toHaveLength(1)
    expect(hub.asked[0]).toMatchObject({
      sort: { by: 'added', direction: 'desc' },
      filters: { genres: ['Drama'] },
    })
    expect(view.getByTestId('media-browse-sort').textContent).toBe('Recently added, newest first')
  })

  it('the genre pill opens the values with their counts; a tap applies and the button counts', async () => {
    const hub = hubWith((input) =>
      input.filters === undefined
        ? pageOf([title('a', 'Amber Road'), title('b', 'Birch')])
        : pageOf([title('a', 'Amber Road')]),
    )
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Birch')
    expect(view.queryByTestId('media-genre-sheet')).toBeNull()
    fireEvent.click(view.getByTestId('media-browse-pills-genre'))
    expect(view.getByLabelText('Drama, 4')).toBeTruthy()
    fireEvent.click(view.getByTestId('media-genre-sheet-value-Drama'))
    await waitFor(() => expect(hub.asked.at(-1)?.filters).toEqual({ genres: ['Drama'] }))
    await waitFor(() =>
      expect(view.getByTestId('media-genre-sheet-show').textContent).toBe('Show 1 movie'),
    )
    expect(view.getByTestId('media-browse-pills-genre').textContent).toBe('Genre · 1')
  })

  it('the sort sheet changes the field in its usual direction, then the direction alone', async () => {
    const hub = hubWith(() => pageOf([title('a', 'Amber Road')]))
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Amber Road')
    fireEvent.click(view.getByTestId('media-browse-sort'))
    fireEvent.click(view.getByText('Release year'))
    await waitFor(() => expect(hub.asked.at(-1)?.sort).toEqual({ by: 'year', direction: 'desc' }))
    fireEvent.click(view.getByText('Oldest first'))
    await waitFor(() => expect(hub.asked.at(-1)?.sort).toEqual({ by: 'year', direction: 'asc' }))
  })

  it('a stored genre the section does not hold is dropped instead of hiding every title', async () => {
    const hub = hubWith((input) =>
      input.filters === undefined ? pageOf([title('a', 'Amber Road')]) : pageOf([]),
    )
    const view = mountScreen(movies, hub.answers, (host) => {
      host.kitStorage.set('media-browse/movies', JSON.stringify({ genres: ['Drammatico'] }))
    })
    await view.findByText('Amber Road')
    expect(fakeHost.kitStorage.get('media-browse/movies')).not.toContain('Drammatico')
  })

  it('a stored decade the section no longer holds is dropped too, and a held value at zero stays', async () => {
    const held = FACETS.genres[0]?.value ?? ''
    const hub = hubWith(() =>
      pageOf([], {
        facets: { ...FACETS, genres: [{ value: held, count: 0 }, ...FACETS.genres.slice(1)] },
      }),
    )
    const view = mountScreen(movies, hub.answers, (host) => {
      host.kitStorage.set(
        'media-browse/movies',
        JSON.stringify({ genres: [held], decades: [1700] }),
      )
    })
    await view.findByTestId('media-browse-pills')
    await waitFor(() =>
      expect(fakeHost.kitStorage.get('media-browse/movies')).not.toContain('1700'),
    )
    expect(fakeHost.kitStorage.get('media-browse/movies')).toContain(held)
  })
})

describe('paging', () => {
  it('reads the next page at the end of the list, once, and draws no title twice', async () => {
    const hub = hubWith((input) =>
      input.cursor === undefined
        ? pageOf([title('a', 'Amber Road'), title('b', 'Birch')], { nextCursor: 'c2', total: 3 })
        : pageOf([title('b', 'Birch'), title('c', 'Cedar')], { total: 3 }),
    )
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Birch')
    expect(view.queryByText('Cedar')).toBeNull()
    fireEvent.click(view.getByTestId('media-browse-list-end'))
    await view.findByText('Cedar')
    expect(hub.asked.at(-1)).toMatchObject({ cursor: 'c2' })
    expect(view.getAllByText('Birch')).toHaveLength(1)
    fireEvent.click(view.getByTestId('media-browse-list-end'))
    expect(hub.asked).toHaveLength(2)
  })

  it('a next page that failed says so under the list and can be asked again', async () => {
    let fail = true
    const hub = hubWith((input) => {
      if (input.cursor === undefined)
        return pageOf([title('a', 'Amber Road')], { nextCursor: 'c2' })
      if (fail) throw new Error('down')
      return pageOf([title('c', 'Cedar')])
    })
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Amber Road')
    fireEvent.click(view.getByTestId('media-browse-list-end'))
    await view.findByText('Could not load more titles')
    expect(view.getByText('Amber Road')).toBeTruthy()
    // Reaching the end again must not ask on its own: only Retry does.
    const askedAfterFailure = hub.asked.length
    fireEvent.click(view.getByTestId('media-browse-list-end'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(hub.asked).toHaveLength(askedAfterFailure)
    fail = false
    fireEvent.click(view.getByText('Retry'))
    await view.findByText('Cedar')
  })

  it('a letter starts the list at that letter', async () => {
    const letters = [
      { letter: 'A', cursor: 'ca' },
      { letter: 'C', cursor: 'cc' },
    ]
    const hub = hubWith((input) =>
      input.cursor === 'cc'
        ? pageOf([title('c', 'Cedar')], { letters })
        : pageOf([title('a', 'Amber Road')], { letters }),
    )
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Amber Road')
    fireEvent.click(view.getByLabelText('Jump to C'))
    await view.findByText('Cedar')
    expect(hub.asked.at(-1)).toMatchObject({ cursor: 'cc' })
  })
})

describe('a hub without the browse method', () => {
  it('lists the section through the older method, without controls it cannot serve', async () => {
    const view = mountScreen(movies, {
      'mediaLibrary.listMovies': { items: [title('a', 'Amber Road')], total: 1 },
    })
    await view.findByText('Amber Road')
    expect(view.queryByTestId('media-browse-pills')).toBeNull()
    expect(view.queryByTestId('media-browse-sort')).toBeNull()
  })

  it('a hub with no media library at all is an error, not an empty section', async () => {
    const view = mountScreen(movies, {})
    await view.findByText('Could not load the list')
  })
})

describe('a wide window', () => {
  it('has the filters as tick boxes with counts; a tick asks the hub, a chip takes it away', async () => {
    windowSize.width = 1440
    const hub = hubWith(() => pageOf([title('a', 'Amber Road')]))
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Amber Road')
    expect(view.queryByTestId('media-browse-pills')).toBeNull()
    expect(view.queryByTestId('media-letter-rail')).toBeNull()
    expect(view.getByLabelText('Watched, 2')).toBeTruthy()
    expect(view.getByLabelText('1990 – 1999, 5')).toBeTruthy()
    fireEvent.click(view.getByLabelText('Comedy, 2'))
    await waitFor(() => expect(hub.asked.at(-1)?.filters).toEqual({ genres: ['Comedy'] }))
    fireEvent.click(view.getByTestId('media-browse-active-genre:Comedy'))
    await waitFor(() => expect(hub.asked.at(-1)?.filters).toBeUndefined())
  })
})

describe('the titles of a person', () => {
  it('asks for that person and puts their name on the bar', async () => {
    const hub = hubWith(() =>
      pageOf([title('a', 'Amber Road')], {
        person: { id: 7, name: 'Nora Castellan', photoPath: null },
      }),
    )
    const view = mountScreen(createElement(MediaPersonScreen, { personId: 7 }), hub.answers)
    await view.findByText('Amber Road')
    expect(hub.asked[0]).toMatchObject({ section: 'titles', filters: { personId: 7 } })
    await waitFor(() => expect(fakeHost.header?.title).toBe('Nora Castellan'))
  })
})
