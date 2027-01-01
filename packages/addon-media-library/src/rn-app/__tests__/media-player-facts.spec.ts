import { describe, expect, it } from 'vitest'
import {
  dockRows,
  isUpright,
  nextValue,
  overviewLines,
  playerFoot,
  queuePlace,
  pictureBand,
  playerFacts,
  playerHeading,
  shortEpisodeCode,
} from '../media-player-facts.js'

const EPISODE = {
  kind: 'episode' as const,
  title: 'A Long Way Round',
  seasonNumber: 2,
  episodeNumber: 1,
  year: 2019,
}

describe('the heading of what plays', () => {
  it('says the series and the whole name of an episode', () => {
    expect(shortEpisodeCode(EPISODE)).toBe('S2 E1')
    expect(playerHeading(EPISODE, 'Example Series')).toEqual({
      series: 'Example Series',
      heading: 'S2 E1 · A Long Way Round',
    })
  })
  it('is the title alone for a film', () => {
    expect(playerHeading({ ...EPISODE, kind: 'movie' }, null)).toEqual({
      series: null,
      heading: 'A Long Way Round',
    })
  })
})

describe('the details line', () => {
  const input = {
    kind: 'episode' as const,
    durationMs: 24 * 60_000,
    year: 2019,
    publishedAt: null,
    resolution: '1080p',
    details: { certification: '12', runtimeMinutes: 25 },
    language: 'en',
  }
  it('lists the length, the picture height and the rating, and no date an episode has not', () => {
    expect(playerFacts(input)).toEqual(['24m', '1080p', '12'])
  })
  it('says a film’s year, and leaves out what is unknown', () => {
    expect(playerFacts({ ...input, kind: 'movie', resolution: null, details: null })).toEqual([
      '24m',
      '2019',
    ])
  })
  it('says the day a video was published', () => {
    const at = new Date(2019, 3, 10, 12).getTime()
    expect(playerFacts({ ...input, kind: 'video', publishedAt: at })).toContain('Apr 10, 2019')
  })
})

describe('the picture of an upright window', () => {
  it('is upright when taller than wide', () => {
    expect(isUpright({ width: 390, height: 844 })).toBe(true)
    expect(isUpright({ width: 844, height: 390 })).toBe(false)
  })
  it('sits under the top row at its own shape, never taking the whole window', () => {
    const at = { width: 390, height: 844, top: 100 }
    expect(pictureBand({ ...at, video: null })).toEqual({ top: 100, bottom: 319 })
    const tall = pictureBand({ ...at, video: { width: 1080, height: 1920 } })
    expect(tall.bottom - tall.top).toBeLessThan(420)
  })
})

describe('the foot of an upright window', () => {
  it('holds the bar and the rows of buttons, whatever is shown', () => {
    expect(dockRows(3, true)).toBe(2)
    expect(dockRows(1, true)).toBe(1)
    expect(dockRows(4, false)).toBe(1)
    expect(playerFoot({ buttons: 3, upright: true, insetBottom: 34 })).toBe(
      34 + 8 + 44 + 48 + 8 + 48,
    )
    expect(playerFoot({ buttons: 1, upright: true, insetBottom: 0 })).toBe(8 + 44 + 48)
  })
  it('gives the description the lines that fit, three at most', () => {
    expect(overviewLines(300, 90)).toBe(3)
    expect(overviewLines(140, 90)).toBe(2)
    expect(overviewLines(100, 90)).toBe(0)
    expect(overviewLines(80, 120)).toBe(0)
  })
  it('gives it none before the names were measured', () => {
    expect(overviewLines(300, 0)).toBe(0)
  })
})

describe('what the buttons under the bar say', () => {
  const numbered = (n: number): string => `Episode ${String(n)}`
  it('names the next episode by its number in the same season', () => {
    expect(nextValue({ seasonNumber: 2 }, { seasonNumber: 2, episodeNumber: 2 }, numbered)).toBe(
      'Episode 2',
    )
  })
  it('says the season too when the next one opens another', () => {
    expect(nextValue({ seasonNumber: 2 }, { seasonNumber: 3, episodeNumber: 1 }, numbered)).toBe(
      'S3 E1',
    )
  })
  it('places an episode in its season, and nowhere while the season is not read', () => {
    expect(queuePlace([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'b')).toEqual({ at: 2, total: 3 })
    expect(queuePlace(undefined, 'b')).toBeNull()
    expect(queuePlace([{ id: 'a' }], 'b')).toBeNull()
  })
})
