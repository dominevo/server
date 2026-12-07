import { describe, expect, it } from 'vitest'
import {
  jumpSeason,
  episodeItemLayout,
  EPISODE_ROW_HEIGHT,
  episodeIndexById,
  firstUnwatchedIndex,
  resumingEpisode,
  seasonCardPoster,
  seasonLabelKey,
  openingSeason,
  overviewNeedsMore,
  parseSeasonParam,
} from '../media-series.js'

const seasons = [
  { seasonNumber: 1, episodeCount: 2, watchedCount: 2, posterUrl: null },
  { seasonNumber: 2, episodeCount: 2, watchedCount: 0, posterUrl: null },
  { seasonNumber: 3, episodeCount: 2, watchedCount: 0, posterUrl: null },
]

describe('parseSeasonParam', () => {
  it('reads a whole number and refuses the rest', () => {
    expect(parseSeasonParam('3')).toBe(3)
    expect(parseSeasonParam('0')).toBe(0)
    expect(parseSeasonParam(undefined)).toBeNull()
    expect(parseSeasonParam('x')).toBeNull()
    expect(parseSeasonParam('-1')).toBeNull()
    expect(parseSeasonParam('2.5')).toBeNull()
  })
})

describe('openingSeason', () => {
  it('the requested season wins over the resuming episode', () => {
    expect(openingSeason(seasons, 3, { seasonNumber: 2 })).toBe(3)
  })
  it('an unknown request falls back to the resuming episode, then the usual choice', () => {
    expect(openingSeason(seasons, 9, { seasonNumber: 2 })).toBe(2)
    expect(openingSeason(seasons, null, null)).toBe(2)
  })
})

describe('overviewNeedsMore', () => {
  it('offers More only for a long overview', () => {
    expect(overviewNeedsMore('short')).toBe(false)
    expect(overviewNeedsMore(null)).toBe(false)
    expect(overviewNeedsMore('x'.repeat(200))).toBe(true)
  })
})

describe('jumpSeason', () => {
  it('stays on the season shown while it has something to watch', () => {
    expect(jumpSeason(seasons, 3)).toBe(3)
  })
  it('else goes to the first season that has something to watch', () => {
    expect(jumpSeason(seasons, 1)).toBe(2)
    expect(jumpSeason(seasons, null)).toBe(2)
  })
  it('is null when everything is watched', () => {
    expect(
      jumpSeason(
        seasons.map((s) => ({ ...s, watchedCount: s.episodeCount })),
        1,
      ),
    ).toBeNull()
  })
})

const mark = (watched: boolean, positionMs = 0) => ({
  itemId: 'x',
  positionMs,
  durationMs: 100,
  updatedAt: 1,
  watched,
})
const row = (watched: boolean | null, playable = true, positionMs = 0) => ({
  playable,
  progress: watched === null ? null : mark(watched, positionMs),
})

describe('firstUnwatchedIndex', () => {
  it('the first episode that is not watched', () => {
    expect(firstUnwatchedIndex([row(true), row(true), row(null), row(null)])).toBe(2)
  })
  it('an episode in progress counts only when it is the first not watched', () => {
    expect(firstUnwatchedIndex([row(true), row(false, true, 50), row(null)])).toBe(1)
    expect(firstUnwatchedIndex([row(true), row(null), row(false, true, 90)])).toBe(1)
  })
  it('never picks by remaining time, and skips an episode with no file', () => {
    expect(firstUnwatchedIndex([row(false, true, 1), row(false, true, 99)])).toBe(0)
    expect(firstUnwatchedIndex([row(true), row(null, false), row(null)])).toBe(2)
  })
  it('is -1 when everything is watched or the list is empty', () => {
    expect(firstUnwatchedIndex([row(true), row(true)])).toBe(-1)
    expect(firstUnwatchedIndex([])).toBe(-1)
  })
})

describe('seasonLabelKey', () => {
  it('season 0 is the specials', () => {
    expect(seasonLabelKey(0)).toBe('media.series.specials')
    expect(seasonLabelKey(3)).toBe('media.series.season')
  })
})

describe('seasonCardPoster', () => {
  it('the season poster, else the series poster, else nothing', () => {
    expect(seasonCardPoster({ posterUrl: '/s1.jpg' }, '/series.jpg')).toBe('/s1.jpg')
    expect(seasonCardPoster({ posterUrl: null }, '/series.jpg')).toBe('/series.jpg')
    expect(seasonCardPoster({ posterUrl: null }, null)).toBeNull()
  })
})

describe('episodeItemLayout', () => {
  it('a fixed row below the header', () => {
    expect(episodeItemLayout(0, 500)).toEqual({
      length: EPISODE_ROW_HEIGHT,
      offset: 500,
      index: 0,
    })
    expect(episodeItemLayout(3, 500).offset).toBe(500 + 3 * EPISODE_ROW_HEIGHT)
  })
})

describe('resumingEpisode', () => {
  const entry = (upNext: boolean, seriesId = 's1') => ({
    item: { kind: 'episode', seriesId } as never,
    progress: mark(false),
    upNext,
  })
  it('an up-next entry is not an episode in progress', () => {
    expect(resumingEpisode([entry(true)], 's1')).toBeNull()
    const inProgress = entry(false)
    expect(resumingEpisode([entry(true), inProgress], 's1')).toBe(inProgress)
  })
})

describe('episodeIndexById', () => {
  it('finds the episode row, -1 when its file is gone', () => {
    const rows = [{ id: 'a' }, { id: 'b' }]
    expect(episodeIndexById(rows, 'b')).toBe(1)
    expect(episodeIndexById(rows, 'gone')).toBe(-1)
  })
})
