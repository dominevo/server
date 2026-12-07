import { describe, expect, it } from 'vitest'
import { parseRecentList, parseSummary } from '../media-model.js'
import { recentBadgeKey, publishedLabel } from '../media-videos.js'
import { canWatchlist, watchlistRefFor } from '../media-watchlist.js'
import { ALBUM_WATCH_ACTIONS, watchMenuShape } from '../media-watched.js'

const base = { id: 'a1', title: 'Chan', addedAt: 1, playable: false }

describe('recentBadgeKey', () => {
  it('labels an album with new videos NEW VIDEOS and a series NEW EPISODES', () => {
    expect(recentBadgeKey({ kind: 'album', reason: 'newEpisodes' })).toBe('media.home.newVideos')
    expect(recentBadgeKey({ kind: 'series', reason: 'newEpisodes' })).toBe('media.home.newEpisodes')
    expect(recentBadgeKey({ kind: 'album', reason: 'new' })).toBeNull()
  })
  it('reads an album row from the wire', () => {
    const [row] = parseRecentList([
      {
        ...base,
        kind: 'album',
        reason: 'newEpisodes',
        newEpisodeCount: 3,
        targetEpisode: { itemId: 'v9' },
      },
    ])
    expect(row && recentBadgeKey(row)).toBe('media.home.newVideos')
    expect(row?.newEpisodeCount).toBe(3)
    expect(row?.targetEpisode?.itemId).toBe('v9')
  })
})

describe('parseSummary — video fields', () => {
  it('keeps albumId and publishedAt, and omits them when absent or malformed', () => {
    const v = parseSummary({
      ...base,
      id: 'v1',
      kind: 'video',
      albumId: 'a1',
      publishedAt: 1700000000000,
    })
    expect(v?.albumId).toBe('a1')
    expect(v?.publishedAt).toBe(1700000000000)
    const loose = parseSummary({
      ...base,
      id: 'v2',
      kind: 'video',
      albumId: 5,
      publishedAt: 'x',
    })
    expect(loose).not.toBeNull()
    expect('albumId' in (loose ?? {})).toBe(false)
    expect('publishedAt' in (loose ?? {})).toBe(false)
  })
  it('reads the album and video kinds', () => {
    expect(parseSummary({ ...base, kind: 'album' })?.kind).toBe('album')
    expect(parseSummary({ ...base, kind: 'nope' })).toBeNull()
  })
})

describe('publishedLabel', () => {
  it('formats the publish day, and says nothing without one', () => {
    expect(publishedLabel({ publishedAt: Date.UTC(2026, 11, 6) }, 'en')).toContain('2026')
    expect(publishedLabel({ publishedAt: null }, 'en')).toBeNull()
    expect(publishedLabel({}, 'en')).toBeNull()
  })
})

describe('watchlist and watch menu by kind', () => {
  it('lets only a series and a movie onto My list', () => {
    expect(canWatchlist('series')).toBe(true)
    expect(canWatchlist('movie')).toBe(true)
    for (const k of ['album', 'video', 'episode'] as const) expect(canWatchlist(k)).toBe(false)
  })
  it('offers no My list entry for an album or a video, and keeps it for a movie', () => {
    const row = { id: 'x', seriesId: null }
    expect(watchlistRefFor({ ...row, kind: 'video' }, undefined)).toBeNull()
    expect(watchlistRefFor({ ...row, kind: 'album' }, undefined)).toBeNull()
    expect(watchlistRefFor({ ...row, kind: 'movie' }, undefined)).toEqual({
      itemId: 'x',
      kind: 'movie',
      on: false,
    })
  })
  it('gives an album the parent marks, a series its seasons, anything else one mark', () => {
    expect(watchMenuShape('album')).toBe('album')
    expect(watchMenuShape('series')).toBe('series')
    expect(watchMenuShape('movie')).toBe('single')
    expect(watchMenuShape('video')).toBe('single')
    expect(ALBUM_WATCH_ACTIONS).toEqual(['watched', 'unwatched'])
  })
})
