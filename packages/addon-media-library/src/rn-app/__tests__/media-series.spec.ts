import { describe, expect, it } from 'vitest'
import {
  continueTarget,
  openingSeason,
  overviewNeedsMore,
  parseSeasonParam,
  scrollOffsetFor,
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

describe('continueTarget', () => {
  const ep = (id: string, watched: boolean, playable = true) => ({
    id,
    playable,
    progress: watched
      ? { itemId: id, positionMs: 1, durationMs: 1, updatedAt: 1, watched: true }
      : null,
  })
  it('the episode in progress wins, in its own season', () => {
    expect(continueTarget(seasons, { id: 'e9', seasonNumber: 3 }, () => undefined)).toEqual({
      season: 3,
      episodeId: 'e9',
    })
  })
  it('else the first unwatched playable episode of the first open season', () => {
    const episodes = (n: number) =>
      n === 2 ? [ep('a', true), ep('b', false, false), ep('c', false)] : undefined
    expect(continueTarget(seasons, null, episodes)).toEqual({ season: 2, episodeId: 'c' })
  })
  it('names the season while its episodes are not loaded', () => {
    expect(continueTarget(seasons, null, () => undefined)).toEqual({ season: 2, episodeId: null })
  })
  it('is null when everything is watched', () => {
    expect(
      continueTarget(
        [{ seasonNumber: 1, episodeCount: 2, watchedCount: 2, posterUrl: null }],
        null,
        () => undefined,
      ),
    ).toBeNull()
  })
})

describe('overviewNeedsMore', () => {
  it('offers More only for a long overview', () => {
    expect(overviewNeedsMore('short')).toBe(false)
    expect(overviewNeedsMore(null)).toBe(false)
    expect(overviewNeedsMore('x'.repeat(200))).toBe(true)
  })
})

describe('scrollOffsetFor', () => {
  it('answers only for the row waited for', () => {
    expect(scrollOffsetFor(null, 'a', 100, 40, 16)).toBeNull()
    expect(scrollOffsetFor('b', 'a', 100, 40, 16)).toBeNull()
    expect(scrollOffsetFor('a', 'a', 100, 40, 16)).toBe(124)
  })
  it('never scrolls above the top', () => {
    expect(scrollOffsetFor('a', 'a', 0, 4, 16)).toBe(0)
  })
})
