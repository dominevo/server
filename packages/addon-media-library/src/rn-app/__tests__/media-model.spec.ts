/** The wire parsers drop what they cannot read instead of rendering it half-empty. */
import { describe, expect, it } from 'vitest'
import {
  parseContinue,
  parsePage,
  parseSeasons,
  parseSummary,
  parseSummaryList,
} from '../media-model.js'
import { DEFAULT_MEDIA_PREFS, parseMediaPrefs } from '../media-prefs-store.js'
import { activeMediaSection, itemPath, parseMediaPath, openPath } from '../media-routes.js'
import { initialSeason, resumingEpisode } from '../media-series.js'
import { gridLayout } from '../media-grid.js'

const wire = {
  id: 'e1',
  kind: 'episode',
  title: 'Pilot',
  year: null,
  seriesId: 's1',
  seasonNumber: 1,
  episodeNumber: 1,
  posterPath: '/p/e1',
  addedAt: 5,
  durationMs: 2_400_000,
  playable: true,
  progress: null,
}

describe('wire parsers', () => {
  it('reads a summary and drops a row with no id or an unknown kind', () => {
    expect(parseSummary(wire)?.title).toBe('Pilot')
    expect(parseSummary({ ...wire, id: undefined })).toBeNull()
    expect(parseSummary({ ...wire, kind: 'song' })).toBeNull()
    expect(parseSummaryList([wire, 7, { ...wire, id: 'e2' }]).map((i) => i.id)).toEqual([
      'e1',
      'e2',
    ])
  })

  it('an answer that is not a page is not an empty page', () => {
    expect(parsePage(null)).toBeNull()
    expect(parsePage({ items: [wire], total: 70 })?.total).toBe(70)
  })

  it('reads seasons and continue entries, skipping unreadable ones', () => {
    expect(
      parseSeasons([
        { seasonNumber: 1, episodeCount: 22, watchedCount: 3, posterUrl: null },
        { nope: true },
      ]),
    ).toHaveLength(1)
    const progress = { itemId: 'e1', positionMs: 1, durationMs: 2, updatedAt: 3, watched: false }
    expect(
      parseContinue([
        { item: wire, progress },
        { item: wire, progress: null },
      ]),
    ).toHaveLength(1)
  })
})

describe('media prefs', () => {
  it('unreadable storage is the default; a stored off stays off', () => {
    expect(parseMediaPrefs(null)).toEqual(DEFAULT_MEDIA_PREFS)
    expect(parseMediaPrefs('{broken')).toEqual(DEFAULT_MEDIA_PREFS)
    expect(parseMediaPrefs('{"autoplayNext":false}')).toEqual({
      ...DEFAULT_MEDIA_PREFS,
      autoplayNext: false,
    })
  })
})

describe('routes and series choices', () => {
  it('a series and a movie open their page, an episode plays', () => {
    expect(itemPath({ id: 's 1', kind: 'series' })).toBe('/series/s%201')
    expect(itemPath({ id: 'm1', kind: 'movie' })).toBe('/movie/m1')
  })

  it('an episode card opens its series on the episode season; the host path round-trips', () => {
    expect(openPath({ id: 'e1', kind: 'episode', seriesId: 's1', seasonNumber: 2 })).toBe(
      '/series/s1?season=2',
    )
    expect(parseMediaPath('/series/s1?season=2')).toEqual({
      name: 'Series',
      params: { id: 's1', season: 2 },
    })
    expect(parseMediaPath('/play/e%201')).toEqual({ name: 'Play', params: { id: 'e 1' } })
    expect(parseMediaPath('/')).toEqual({ name: 'Browse', params: { section: 'home' } })
    expect(parseMediaPath('/movies')).toEqual({ name: 'Browse', params: { section: 'movies' } })
    expect(parseMediaPath('/search')).toEqual({ name: 'Search', params: {} })
    expect(parseMediaPath('/nope')).toBeNull()
  })

  it('the section bar opens on the section a path belongs to', () => {
    expect(activeMediaSection('/')).toBe('home')
    expect(activeMediaSection('/series')).toBe('series')
    expect(activeMediaSection('/series/abc')).toBe('series')
    expect(activeMediaSection('/movies')).toBe('movies')
  })

  it('the series page opens on the season in progress, else the first one with something left', () => {
    const seasons = [
      { seasonNumber: 1, episodeCount: 22, watchedCount: 22, posterUrl: null },
      { seasonNumber: 2, episodeCount: 22, watchedCount: 3, posterUrl: null },
    ]
    expect(initialSeason(seasons, { seasonNumber: 1 })).toBe(1)
    expect(initialSeason(seasons, null)).toBe(2)
    expect(initialSeason([], null)).toBeNull()
  })

  it('finds the episode in progress of a series among the continue entries', () => {
    const e = parseContinue([
      {
        item: wire,
        progress: { itemId: 'e1', positionMs: 1, durationMs: 2, updatedAt: 3, watched: false },
      },
    ])
    expect(resumingEpisode(e, 's1')?.item.id).toBe('e1')
    expect(resumingEpisode(e, 'other')).toBeNull()
  })

  it('a grid spans the gutters exactly with at least two columns', () => {
    const { columns, tileWidth } = gridLayout(390, 16)
    expect(columns).toBe(3)
    expect(columns * tileWidth + 12 * (columns - 1)).toBeLessThanOrEqual(390 - 32)
    expect(gridLayout(200, 16).columns).toBe(2)
  })
})

describe('the capability the surface calls', () => {
  it('every method name resolves on the media-library capability the hub serves', async () => {
    const types = await import('@dominevo/types')
    const { MEDIA_CAP, MEDIA_METHODS } = await import('../use-media.js')
    const methods = Object.keys(types.mediaLibraryCapability.methods)
    expect(types.mediaLibraryCapability.name).toBe('media-library')
    expect(MEDIA_CAP).toBe('mediaLibrary')
    for (const m of MEDIA_METHODS) expect(methods).toContain(m)
  })
})
