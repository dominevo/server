import { describe, expect, it } from 'vitest'
import { matchCatalog } from '../plex-match.js'
import { PlexClient } from '../plex-client.js'
import { OUR_ITEMS, OWNER_TOKEN, PLEX_BASE, fakePlex, itemRow } from './plex-fixtures.js'

const catalog = () =>
  new PlexClient({ baseUrl: PLEX_BASE, token: OWNER_TOKEN }, fakePlex().http).catalog()
const PATHS = { from: '/data', to: '/mnt' }

describe('matchCatalog', () => {
  it('matches a movie by tmdb, then imdb, then tvdb, then the mapped file path', async () => {
    const m = matchCatalog(await catalog(), OUR_ITEMS, PATHS)
    expect(m.itemByRatingKey.get('1001')).toBe('m1') // tmdb 101
    expect(m.itemByRatingKey.get('1002')).toBe('m2') // imdb
    expect(m.itemByRatingKey.get('1003')).toBe('m3') // tvdb
    expect(m.itemByRatingKey.get('1004')).toBe('m4') // path only
    expect(m.via).toMatchObject({ tmdb: 1, imdb: 1, tvdb: 1, path: 1 })
  })

  it('matches an episode through its series ids, or its series title and year, and its numbers', async () => {
    const m = matchCatalog(await catalog(), OUR_ITEMS, PATHS)
    expect(m.itemByRatingKey.get('3001')).toBe('e1') // series by tvdb 11
    expect(m.itemByRatingKey.get('3002')).toBe('e2')
    expect(m.itemByRatingKey.get('3003')).toBe('e3') // series by exact title + year
  })

  it('never guesses: what matches nothing is counted and listed', async () => {
    const m = matchCatalog(await catalog(), OUR_ITEMS, PATHS)
    expect(m.itemByRatingKey.has('1005')).toBe(false)
    expect(m.itemByRatingKey.has('3004')).toBe(false)
    expect(m.unmatched).toBe(2)
    expect(m.unmatchedTitles).toEqual(['Stranger Cut (2000)', 'Ghost Show S04E07'])
    expect(m.matched).toBe(7)
  })

  it('without a path mapping the file path does not match', async () => {
    const m = matchCatalog(await catalog(), OUR_ITEMS, { from: '', to: '' })
    expect(m.itemByRatingKey.has('1004')).toBe(false)
  })

  it('an id two of our items share is not a match', async () => {
    const twin = itemRow({
      id: 'm1b',
      kind: 'movie',
      title: 'Moon Harbor Again',
      tmdbId: 101,
    })
    const m = matchCatalog(await catalog(), [...OUR_ITEMS, twin], {
      from: '',
      to: '',
    })
    expect(m.itemByRatingKey.has('1001')).toBe(false)
  })

  it('pins the ids Plex holds where our item lacks or disagrees, and nothing where it agrees', async () => {
    const m = matchCatalog(await catalog(), OUR_ITEMS, PATHS)
    const byItem = new Map(m.pins.map((pin) => [pin.itemId, pin]))
    // m1 holds tmdb 101 already: a pin is only for an id the item lacks
    expect(byItem.get('m1')?.ids).toEqual({
      tmdbId: null,
      imdbId: 'tt0000101',
      tvdbId: null,
    })
    expect(byItem.get('s1')?.ids).toEqual({
      tvdbId: null,
      tmdbId: 5555,
      imdbId: 'tt0000011',
    })
    expect(byItem.get('s2')?.ids.tvdbId).toBe(22)
    // m3 already holds tvdb 303 and Plex has nothing else
    expect(byItem.has('m3')).toBe(false)
    // an episode is never pinned: only series and movies carry ids
    expect(byItem.has('e1')).toBe(false)
  })

  it('an id the item holds from elsewhere is never pinned, even when Plex disagrees', async () => {
    const m = matchCatalog(await catalog(), OUR_ITEMS, PATHS)
    for (const pin of m.pins) {
      const row = OUR_ITEMS.find((item) => item.id === pin.itemId)
      if (row?.tvdbId != null) expect(pin.ids.tvdbId).toBeNull()
      if (row?.tmdbId != null) expect(pin.ids.tmdbId).toBeNull()
      if (row?.imdbId != null) expect(pin.ids.imdbId).toBeNull()
    }
  })

  it('an earlier Plex pin that no longer applies is stale; one still supplying the id is kept', async () => {
    const earlier = new Map([
      ['m3', { tvdbId: null, tmdbId: 1, imdbId: null }], // m3 matched, Plex has no id to pin now
      ['m1', { tvdbId: null, tmdbId: null, imdbId: 'tt0000101' }], // still the one Plex gives
      ['gone', { tvdbId: null, tmdbId: 9, imdbId: null }], // not in this catalogue: left alone
    ])
    const m = matchCatalog(await catalog(), OUR_ITEMS, PATHS, earlier)
    expect(m.stalePins).toEqual(['m3'])
  })
})
