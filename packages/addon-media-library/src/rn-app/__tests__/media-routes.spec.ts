import { describe, expect, it } from 'vitest'
import {
  followedPath,
  seriesPath,
  activeMediaSection,
  initialStateFor,
  itemPath,
  linkedSection,
  openPath,
  albumPath,
  parseMediaPath,
  playPath,
} from '../media-routes.js'

const HOME = { name: 'Browse', params: { section: 'home' } }

describe('initialStateFor — every path of the host contract', () => {
  it('opens a section root alone', () => {
    expect(initialStateFor('/')).toEqual({ index: 0, routes: [HOME] })
    expect(initialStateFor('/series')).toEqual({
      index: 0,
      routes: [{ name: 'Browse', params: { section: 'series' } }],
    })
    expect(initialStateFor('/movies')).toEqual({
      index: 0,
      routes: [{ name: 'Browse', params: { section: 'movies' } }],
    })
  })

  it('puts Home underneath every other screen', () => {
    const cases: readonly [string, unknown][] = [
      ['/search', { name: 'Search', params: {} }],
      ['/settings', { name: 'Settings', params: {} }],
      ['/settings?section=subtitles', { name: 'Settings', params: { section: 'subtitles' } }],
      ['/settings?section=other', { name: 'Settings', params: {} }],
      ['/list/my-list', { name: 'List', params: { id: 'my-list' } }],
      [
        '/list/comedies?genre=Com%C3%A9die',
        { name: 'List', params: { id: 'comedies', genre: 'Comédie' } },
      ],
      ['/person/42', { name: 'Person', params: { id: 42 } }],
      ['/movie/m1', { name: 'Movie', params: { id: 'm1' } }],
      ['/play/e9', { name: 'Play', params: { id: 'e9' } }],
      ['/series/s1', { name: 'Series', params: { id: 's1', season: null } }],
      ['/series/s1?season=2', { name: 'Series', params: { id: 's1', season: 2 } }],
    ]
    for (const [path, top] of cases) {
      expect(initialStateFor(path)).toEqual({ index: 1, routes: [HOME, top] })
    }
  })

  it('keeps season 0 (Specials); only an absent or invalid season means "choose"', () => {
    expect(parseMediaPath('/series/s1?season=0')).toEqual({
      name: 'Series',
      params: { id: 's1', season: 0 },
    })
    for (const bad of ['', '?season=', '?season=x', '?season=-1', '?season=2.5']) {
      expect(parseMediaPath(`/series/s1${bad}`)).toEqual({
        name: 'Series',
        params: { id: 's1', season: null },
      })
    }
  })

  it('opens Home for a list it does not know, and for comedies without their genre', () => {
    expect(parseMediaPath('/list/anything')).toBeNull()
    expect(parseMediaPath('/list/comedies')).toBeNull()
  })

  it('a title opened by a link belongs to a section, and still has Home underneath', () => {
    const cases = [
      ['/series/s1?season=2', 'series'],
      ['/movie/m1', 'movies'],
      ['/album/a1', 'videos'],
    ] as const
    for (const [path, section] of cases) {
      expect(linkedSection(path)).toBe(section)
      expect(initialStateFor(path).routes[0]).toEqual(HOME)
    }
    for (const path of ['/', '/movies', '/search', '/play/m1', '/nope'])
      expect(linkedSection(path)).toBeNull()
  })

  it('opens Home for an unknown path', () => {
    expect(initialStateFor('/nope')).toEqual({ index: 0, routes: [HOME] })
    expect(initialStateFor('/series/')).toEqual(initialStateFor('/series'))
  })

  it('a Continue card of a Specials episode opens Specials', () => {
    const path = openPath({
      id: 'e1',
      kind: 'episode',
      seriesId: 's1',
      seasonNumber: 0,
    })
    expect(path).toBe('/series/s1?season=0')
    expect(parseMediaPath(path)).toEqual({
      name: 'Series',
      params: { id: 's1', season: 0 },
    })
  })
})

describe('openPath', () => {
  it('opens an episode on its series season, never the player', () => {
    expect(openPath({ id: 'e1', kind: 'episode', seriesId: 's1', seasonNumber: 3 })).toBe(
      '/series/s1?season=3',
    )
  })
  it('opens a series on its page and a movie on its detail page', () => {
    expect(openPath({ id: 's1', kind: 'series' })).toBe('/series/s1')
    expect(openPath({ id: 'm1', kind: 'movie' })).toBe('/movie/m1')
  })
  it('the grid route (itemPath) opens a movie on its page; play stays the player', () => {
    expect(itemPath({ id: 'm1', kind: 'movie' })).toBe('/movie/m1')
    expect(playPath('m1')).toBe('/play/m1')
  })
  it('keeps the Movies section active on a movie page', () => {
    expect(activeMediaSection('/movie/m1')).toBe('movies')
  })
})

describe('the page of a followed title', () => {
  it('is reached by a link, over Home, with the Catalogue marked', () => {
    expect(followedPath('movie', 42)).toBe('/catalogue/movie/42')
    expect(initialStateFor(followedPath('series', 7))).toEqual({
      index: 1,
      routes: [HOME, { name: 'Followed', params: { kind: 'series', tmdbId: 7 } }],
    })
    expect(linkedSection('/catalogue/series/7')).toBe('catalogue')
    expect(activeMediaSection('/catalogue/series/7')).toBe('catalogue')
  })
  it.each([
    '/catalogue/album/7',
    '/catalogue/series/x',
    '/catalogue/series/',
    '/catalogue/7',
  ])('%s is no page', (path) => expect(parseMediaPath(path)).toBeNull())
})

describe('Videos routes', () => {
  it('opens /videos as a section and /album/:id above Home', () => {
    expect(initialStateFor('/videos')).toEqual({
      index: 0,
      routes: [{ name: 'Browse', params: { section: 'videos' } }],
    })
    expect(initialStateFor('/album/a%201')).toEqual({
      index: 1,
      routes: [HOME, { name: 'Album', params: { id: 'a 1' } }],
    })
    expect(parseMediaPath(albumPath('a 1'))).toEqual({
      name: 'Album',
      params: { id: 'a 1' },
    })
    expect(activeMediaSection('/album/a1')).toBe('videos')
    expect(activeMediaSection('/videos')).toBe('videos')
  })
  it('sends an album to its own page, a video like a movie', () => {
    expect(itemPath({ id: 'a1', kind: 'album' })).toBe('/album/a1')
    expect(itemPath({ id: 'v1', kind: 'video' })).toBe('/movie/v1')
    expect(openPath({ id: 'a1', kind: 'album' })).toBe('/album/a1')
  })

  it('a NEW EPISODES card carries its first new episode through the path', () => {
    const path = seriesPath('s1', 2, 'e 9')
    expect(path).toBe('/series/s1?season=2&episode=e%209')
    expect(parseMediaPath(path)).toEqual({
      name: 'Series',
      params: { id: 's1', season: 2, episode: 'e 9' },
    })
    expect(seriesPath('s1', null, 'e9')).toBe('/series/s1?episode=e9')
    expect(seriesPath('s1', 2)).toBe('/series/s1?season=2')
  })
})
