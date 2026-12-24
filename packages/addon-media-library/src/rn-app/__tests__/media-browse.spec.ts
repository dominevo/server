import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CHOICE,
  browseInput,
  isMissingMethod,
  legacyPage,
  mergedItems,
  parseBrowsePage,
  parseChoice,
  parseSearchResults,
  serializeChoice,
  type BrowseChoice,
} from '../media-browse.js'
import { activeFilters, keepFilters } from '../media-browse-labels.js'
import { translatorFor } from '../i18n/index.js'

const title = (id: string): Record<string, unknown> => ({
  id,
  kind: 'movie',
  title: id,
  year: 2001,
  posterPath: null,
  addedAt: 1,
})
const CHOICE: BrowseChoice = {
  sort: { by: 'year', direction: 'desc' },
  states: ['unwatched'],
  genres: ['Drama'],
  decades: [1990],
}

describe('the choice of a section', () => {
  it('comes back from storage as it was written', () => {
    expect(parseChoice(serializeChoice(CHOICE))).toEqual(CHOICE)
  })

  it('unreadable storage is the default, and an unknown part falls back alone', () => {
    expect(parseChoice(null)).toEqual(DEFAULT_CHOICE)
    expect(parseChoice('{not json')).toEqual(DEFAULT_CHOICE)
    expect(
      parseChoice(
        JSON.stringify({
          sort: { by: 'colour' },
          states: ['watched', 'burnt'],
          genres: [3, 'Crime'],
        }),
      ),
    ).toEqual({ ...DEFAULT_CHOICE, states: ['watched'], genres: ['Crime'] })
  })

  it('a sort without a direction starts in its usual one', () => {
    expect(parseChoice(JSON.stringify({ sort: { by: 'added' } })).sort).toEqual({
      by: 'added',
      direction: 'desc',
    })
  })
})

describe('what the list asks the hub', () => {
  it('names nothing that was not chosen', () => {
    expect(
      browseInput({ section: 'movies', choice: DEFAULT_CHOICE, personId: null, cursor: null }),
    ).toEqual({ section: 'movies', limit: 60, sort: { by: 'title', direction: 'asc' } })
  })

  it('carries the filters, the person and the cursor', () => {
    expect(browseInput({ section: 'titles', choice: CHOICE, personId: 7, cursor: 'c1' })).toEqual({
      section: 'titles',
      limit: 60,
      sort: { by: 'year', direction: 'desc' },
      filters: { states: ['unwatched'], genres: ['Drama'], decades: [1990], personId: 7 },
      cursor: 'c1',
    })
  })
})

describe('what the hub answered', () => {
  it('an answer without its counts is unreadable, never an empty list', () => {
    expect(parseBrowsePage({ items: [] })).toBeNull()
    expect(parseBrowsePage(null)).toBeNull()
    expect(parseBrowsePage([])).toBeNull()
  })

  it('reads a page, its counts, its letters and the filter values', () => {
    const page = parseBrowsePage({
      items: [title('a'), { broken: true }],
      nextCursor: 'n',
      total: 5,
      sectionTotal: 9,
      facets: {
        states: [
          { value: 'watched', count: 2 },
          { value: 'burnt', count: 1 },
        ],
        genres: [{ value: 'Drama', count: 4 }],
        decades: [{ value: 1990, count: 3 }],
      },
      letters: [{ letter: 'A', cursor: 'ca' }, { letter: 7 }],
      person: { id: 4, name: 'Nora Castellan', photoPath: null },
    })
    expect(page?.items.map((item) => item.id)).toEqual(['a'])
    expect(page).toMatchObject({
      nextCursor: 'n',
      total: 5,
      sectionTotal: 9,
      legacy: false,
      facets: {
        states: [{ value: 'watched', count: 2 }],
        genres: [{ value: 'Drama', count: 4 }],
        decades: [{ value: 1990, count: 3 }],
      },
      letters: [{ letter: 'A', cursor: 'ca' }],
      person: { id: 4, name: 'Nora Castellan' },
    })
  })

  it('the whole list of an older hub is one last page with nothing to filter by', () => {
    const page = legacyPage([])
    expect(page).toMatchObject({ legacy: true, nextCursor: null, total: 0, letters: [] })
  })

  it('a title that moved between two pages is drawn once', () => {
    const one = parseBrowsePage({ items: [title('a'), title('b')], total: 3, sectionTotal: 3 })
    const two = parseBrowsePage({ items: [title('b'), title('c')], total: 3, sectionTotal: 3 })
    if (one === null || two === null) throw new Error('unreadable fixture')
    expect(mergedItems([one, two]).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })

  it('reads the three groups of a search, and refuses an answer missing one', () => {
    const results = parseSearchResults({
      titles: { items: [title('a')], total: 30 },
      people: {
        items: [
          { id: 1, name: 'Sam Ortega', photoPath: null, titleCount: 2 },
          { id: 2, name: 'Nobody', photoPath: null, titleCount: 0 },
        ],
        total: 1,
      },
      episodes: {
        items: [{ ...title('e'), kind: 'episode', seriesId: 's', seriesTitle: 'Harbor Lights' }],
        total: 1,
      },
    })
    expect(results?.titles.total).toBe(30)
    expect(results?.people.items).toEqual([
      { id: 1, name: 'Sam Ortega', photoPath: null, titleCount: 2 },
    ])
    expect(results?.episodes.items[0]?.seriesTitle).toBe('Harbor Lights')
    expect(parseSearchResults({ titles: { items: [], total: 0 } })).toBeNull()
  })

  it('tells "no such method" from a call that failed', () => {
    expect(isMissingMethod({ data: { code: 'NOT_FOUND' } })).toBe(true)
    expect(isMissingMethod(new Error('No procedure found on path "mediaLibrary.browse"'))).toBe(
      true,
    )
    expect(isMissingMethod(new Error('deadline'))).toBe(false)
    expect(isMissingMethod({ data: { code: 'FORBIDDEN' } })).toBe(false)
  })
})

describe('the filters that are on', () => {
  const t = translatorFor('it')

  it('are named as the person reads them, and one is taken away alone', () => {
    const filters = activeFilters(t, CHOICE)
    expect(filters.map((filter) => filter.label)).toEqual(['Non visti', 'Drama', '1990 – 1999'])
    const kept = keepFilters(
      CHOICE,
      filters.filter((filter) => filter.label !== 'Drama').map((filter) => filter.id),
    )
    expect(kept).toEqual({ ...CHOICE, genres: [] })
  })
})
