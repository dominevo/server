// @vitest-environment jsdom
/**
 * The Series / Movies / Videos lists: the hub filters, counts, sorts and pages; the screen keeps
 * "not answered", "failed", "nothing here" and "nothing with these filters" apart, remembers the
 * choice per section on the device, and still lists on a hub without the browse method.
 */
import { createElement } from 'react'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MediaBrowseScreen } from '../MediaBrowseScreen.js'
import { MediaPersonScreen } from '../MediaPersonScreen.js'
import { DEFAULT_CHOICE } from '../media-browse.js'
import { useBrowsePages } from '../use-media-browse.js'
import { useMediaProgressWriter } from '../use-media.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { listScrolls, placedAt, rowScrolls, windowSize } from './host-stubs/react-native.js'
import { setKitFilterChip } from './host-stubs/viewer-kit.js'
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
  listScrolls.length = 0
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

describe('the age filter', () => {
  const AGES = {
    ...FACETS,
    ages: [
      { value: 0, count: 41 },
      { value: 12, count: 58 },
    ],
  }

  it('on a phone is a pill with its sheet, and asks the hub for the ages chosen', async () => {
    const hub = hubWith(() => pageOf([title('a', 'Amber Road')], { facets: AGES }))
    const view = mountScreen(movies, hub.answers)
    fireEvent.click(await view.findByTestId('media-browse-pills-age'))
    expect(view.getByLabelText('For everyone, 41')).toBeTruthy()
    fireEvent.click(view.getByTestId('media-age-filter-value-12'))
    await waitFor(() => expect(hub.asked.at(-1)?.filters).toEqual({ ages: [12] }))
    await waitFor(() =>
      expect(view.getByTestId('media-browse-pills-age').textContent).toBe('Age · 1'),
    )
    expect(fakeHost.kitStorage.get('media-browse/movies')).toContain('"ages":[12]')
  })

  describe('its pill at the end of the row', () => {
    const bar = 'media-browse-pills'
    const answers = () =>
      hubWith(() => pageOf([title('a', 'Amber Road')], { facets: AGES })).answers
    beforeEach(() => {
      setKitFilterChip(true)
      rowScrolls.length = 0
      placedAt.set(bar, { x: 0, width: 370 })
      const ids = ['state:unwatched', 'state:inProgress', 'state:watched', 'genre', 'year']
      ids.forEach((id, n) => placedAt.set(`${bar}-${id}`, { x: n * 70, width: 60 }))
      placedAt.set(`${bar}-age`, { x: 350, width: 70 })
    })
    afterEach(() => {
      setKitFilterChip(false)
      placedAt.clear()
    })

    it('is brought into view when the bar opens on it, and the row stays put otherwise', async () => {
      const view = mountScreen(movies, answers(), (host) => {
        host.kitStorage.set('media-browse/movies', JSON.stringify({ ages: [12] }))
      })
      await view.findByText('Age · 1')
      expect(rowScrolls).toEqual([{ x: 58, animated: false }])
      cleanup()
      rowScrolls.length = 0
      const plain = mountScreen(movies, answers())
      await plain.findByText('Age')
      expect(rowScrolls).toEqual([])
    })

    it('is brought into view after its sheet closes with an age chosen', async () => {
      const view = mountScreen(movies, answers())
      fireEvent.click(await view.findByText('Age'))
      fireEvent.click(view.getByTestId('media-age-filter-value-12'))
      await view.findByText('Age · 1')
      expect(rowScrolls).toEqual([])
      fireEvent.click(view.getByText(/^Show /))
      await waitFor(() => expect(rowScrolls).toEqual([{ x: 58, animated: true }]))
    })
  })

  it('in a wide window is a group of the column, and an active filter that can be taken off', async () => {
    windowSize.width = 1440
    const hub = hubWith(() => pageOf([title('a', 'Amber Road')], { facets: AGES }))
    const view = mountScreen(movies, hub.answers)
    fireEvent.click(await view.findByTestId('media-filter-age-0'))
    await waitFor(() => expect(hub.asked.at(-1)?.filters).toEqual({ ages: [0] }))
    fireEvent.click(await view.findByTestId('media-browse-active-age:0'))
    await waitFor(() => expect(hub.asked.at(-1)?.filters).toBeUndefined())
  })

  it('is not offered by a hub that does not count ages, and a stored age is dropped', async () => {
    const hub = hubWith(() => pageOf([title('a', 'Amber Road')]))
    const view = mountScreen(movies, hub.answers, (host) => {
      host.kitStorage.set('media-browse/movies', JSON.stringify({ ages: [12] }))
    })
    await view.findByText('Amber Road')
    expect(view.queryByTestId('media-browse-pills-age')).toBeNull()
    await waitFor(() => expect(hub.asked.at(-1)?.filters).toBeUndefined())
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

  it('keeps what is chosen there for the screen only: nothing is stored, nothing stored is read', async () => {
    const hub = hubWith(() => pageOf([title('a', 'Amber Road')]))
    const view = mountScreen(
      createElement(MediaPersonScreen, { personId: 7 }),
      hub.answers,
      (host) => {
        // What another person's list would have left under the shared name.
        host.kitStorage.set(
          'media-browse/titles',
          JSON.stringify({ sort: { by: 'year', direction: 'desc' }, states: ['watched'] }),
        )
      },
    )
    await view.findByText('Amber Road')
    expect(hub.asked[0]).toMatchObject({ sort: { by: 'title', direction: 'asc' } })
    expect(hub.asked[0]?.filters).toEqual({ personId: 7 })
    const stored = fakeHost.kitStorage.get('media-browse/titles')
    fireEvent.click(view.getByText('Watched'))
    await waitFor(() =>
      expect(hub.asked.at(-1)?.filters).toEqual({ states: ['watched'], personId: 7 }),
    )
    expect(fakeHost.kitStorage.get('media-browse/titles')).toBe(stored)
  })
})

describe('where the list stands', () => {
  const letters = [
    { letter: 'A', cursor: 'ca' },
    { letter: 'C', cursor: 'cc' },
  ]
  const toTop = { list: 'media-browse-list', offset: 0, animated: false }
  const paged = (): Hub =>
    hubWith((input) =>
      input.cursor === 'c2'
        ? pageOf([title('z', 'Zinc')], { letters, total: 3 })
        : input.cursor === 'cc'
          ? pageOf([title('c', 'Cedar')], { letters, total: 3 })
          : pageOf([title('a', 'Amber Road')], { letters, total: 3, nextCursor: 'c2' }),
    )

  it('a letter, a filter and a new order each put the list at its top', async () => {
    const hub = paged()
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Amber Road')
    expect(listScrolls).toEqual([])
    fireEvent.click(view.getByLabelText('Jump to C'))
    await view.findByText('Cedar')
    expect(listScrolls).toEqual([toTop])
    fireEvent.click(view.getByText('Watched'))
    await waitFor(() => expect(hub.asked.at(-1)?.filters).toEqual({ states: ['watched'] }))
    await waitFor(() => expect(listScrolls).toEqual([toTop, toTop]))
    fireEvent.click(view.getByTestId('media-browse-sort'))
    fireEvent.click(await view.findByText('Release year'))
    await waitFor(() => expect(hub.asked.at(-1)?.sort).toMatchObject({ by: 'year' }))
    await waitFor(() => expect(listScrolls).toEqual([toTop, toTop, toTop]))
  })

  it('the letters stay on the page while the list of a letter is on its way, under the finger', async () => {
    const hub = hubWith((input) =>
      input.cursor === 'cc'
        ? new Promise(() => undefined)
        : pageOf([title('a', 'Amber Road')], { letters }),
    )
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Amber Road')
    const rail = view.getByTestId('media-letter-rail')
    fireEvent.click(view.getByLabelText('Jump to C'))
    await waitFor(() => expect(hub.asked.at(-1)).toMatchObject({ cursor: 'cc' }))
    expect(view.getByTestId('media-letter-rail')).toBe(rail)
    expect(view.getByText('Amber Road')).toBeTruthy()
  })

  it('a next page, a read again and a return to the screen leave it where it was', async () => {
    const hub = paged()
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Amber Road')
    fireEvent.click(view.getByTestId('media-browse-list-end'))
    await view.findByText('Zinc')
    view.again()
    await view.findByText('Zinc')
    expect(listScrolls).toEqual([])
  })

  it('a list started at a letter says so in a chip, and the chip goes back to the start', async () => {
    const hub = paged()
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Amber Road')
    expect(view.queryByText(/^From C/)).toBeNull()
    fireEvent.click(view.getByLabelText('Jump to C'))
    await view.findByText('Cedar')
    fireEvent.click(view.getByText(/^From C/))
    await view.findByText('Amber Road')
    expect(hub.asked.at(-1)?.cursor).toBeUndefined()
    expect(view.queryByText(/^From C/)).toBeNull()
    expect(listScrolls).toEqual([toTop, toTop])
  })

  it('the entries before and after the alphabet are named for what they hold', async () => {
    const outside = [
      { letter: '#', cursor: 'c0' },
      { letter: 'A', cursor: 'ca' },
      { letter: '…', cursor: 'cz' },
    ]
    const hub = hubWith(() => pageOf([title('a', 'Amber Road')], { letters: outside }))
    const view = mountScreen(movies, hub.answers)
    await view.findByText('Amber Road')
    fireEvent.click(view.getByLabelText('Jump to the titles that start with a digit or a sign'))
    await view.findByText(/^From 0–9/)
    fireEvent.click(view.getByLabelText('Jump to the titles in other scripts'))
    await view.findByText(/^Other scripts/)
  })
})

describe('a hub that fails is not an older hub', () => {
  it('a refusal or a missing thing is an error on screen; the older method is not asked', async () => {
    const older: unknown[] = []
    const view = mountScreen(movies, {
      'mediaLibrary.browse': () => {
        throw Object.assign(new Error('provider not available'), { data: { code: 'NOT_FOUND' } })
      },
      'mediaLibrary.listMovies': (input: Input) => {
        older.push(input)
        return { items: [title('a', 'Amber Road')], total: 1 }
      },
    })
    await view.findByText('Could not load the list')
    expect(older).toEqual([])
  })

  it('the answer that the method is not there is the only one that lists the older way', async () => {
    const view = mountScreen(movies, {
      'mediaLibrary.browse': () => {
        throw new Error('No procedure found on path "mediaLibrary.browse"')
      },
      'mediaLibrary.listMovies': { items: [title('a', 'Amber Road')], total: 1 },
    })
    await view.findByText('Amber Road')
    expect(view.queryByTestId('media-browse-sort')).toBeNull()
  })
})

describe('a watched mark', () => {
  function Marked(): ReturnType<typeof createElement> {
    const pages = useBrowsePages({
      section: 'movies',
      choice: DEFAULT_CHOICE,
      personId: null,
      from: null,
      enabled: true,
    })
    const writer = useMediaProgressWriter()
    const items = pages.data?.pages.flatMap((page) => page.items) ?? []
    return createElement(
      'div',
      null,
      ...items.map((item) =>
        createElement(
          'p',
          { key: item.id },
          `${item.title}: ${item.progress?.watched === true ? 'seen' : 'new'}`,
        ),
      ),
      createElement('button', { onClick: () => void pages.fetchNextPage() }, 'more'),
      createElement('button', { onClick: () => void writer.markWatched('z', true) }, 'mark'),
      createElement('button', { onClick: () => void writer.markWatched('z', false) }, 'unmark'),
    )
  }

  it('changes its tile at once, and reads the pages again behind the tiles', async () => {
    let reread = false
    const hub = hubWith((input) => {
      if (reread) return new Promise(() => undefined)
      return input.cursor === 'c2'
        ? pageOf([title('z', 'Zinc')])
        : pageOf([title('a', 'Amber Road')], { nextCursor: 'c2' })
    })
    const view = mountScreen(createElement(Marked), {
      ...hub.answers,
      'mediaLibrary.markWatched': {
        itemId: 'z',
        positionMs: 0,
        durationMs: 9,
        updatedAt: 5,
        watched: true,
      },
    })
    await view.findByText('Amber Road: new')
    fireEvent.click(view.getByText('more'))
    await view.findByText('Zinc: new')
    expect(hub.asked).toHaveLength(2)
    reread = true
    fireEvent.click(view.getByText('mark'))
    await view.findByText('Zinc: seen')
    await waitFor(() => expect(hub.asked.length).toBeGreaterThan(2))
    expect(view.getByText('Amber Road: new')).toBeTruthy()
  })

  it('takes the title out of a list filtered on Unwatched, without a loader or a jump', async () => {
    let answer: () => void = () => undefined
    let reads = 0
    const hub = hubWith(() => {
      reads += 1
      if (reads === 1) return pageOf([title('a', 'Amber Road'), title('z', 'Zinc')])
      return new Promise((done) => {
        answer = () => done(pageOf([title('a', 'Amber Road')]))
      })
    })
    const Marker = (): ReturnType<typeof createElement> => {
      const writer = useMediaProgressWriter()
      return createElement('button', { onClick: () => void writer.markWatched('z', true) }, 'mark')
    }
    const view = mountScreen(
      createElement('div', null, movies, createElement(Marker)),
      {
        ...hub.answers,
        'mediaLibrary.markWatched': {
          itemId: 'z',
          positionMs: 0,
          durationMs: 9,
          updatedAt: 5,
          watched: true,
        },
      },
      (host) => {
        host.kitStorage.set(
          'media-browse/movies',
          JSON.stringify({ sort: { by: 'title', direction: 'asc' }, states: ['unwatched'] }),
        )
      },
    )
    await view.findByText('Zinc')
    listScrolls.length = 0
    fireEvent.click(view.getByText('mark'))
    await waitFor(() => expect(reads).toBe(2))
    expect(view.getByText('Zinc')).toBeTruthy()
    expect(view.queryByTestId('media-browse-pending')).toBeNull()
    await act(async () => answer())
    await waitFor(() => expect(view.queryByText('Zinc')).toBeNull())
    expect(view.getByText('Amber Road')).toBeTruthy()
    expect(listScrolls).toHaveLength(0)
  })

  it('shows what the hub kept of the title itself, also when it is not what was asked', async () => {
    // the read behind the tiles never answers: what is shown is what the mark left
    let reads = 0
    const hub = hubWith(() =>
      reads++ === 0 ? pageOf([title('z', 'Zinc')]) : new Promise(() => undefined),
    )
    const view = mountScreen(createElement(Marked), {
      ...hub.answers,
      // a later mark made elsewhere won: the film stays watched
      'mediaLibrary.markWatched': {
        itemId: 'z',
        positionMs: 0,
        durationMs: 9,
        updatedAt: 5,
        watched: true,
      },
    })
    await view.findByText('Zinc: new')
    fireEvent.click(view.getByText('unmark'))
    expect(await view.findByText('Zinc: seen')).toBeTruthy()
  })
})
