import { describe, expect, it } from 'vitest'
import type { Followed, FollowCalendarItem } from '@dominevo/types'
import { EN, IT } from '../i18n/index.js'
import {
  calendarDays,
  dayHeading,
  followedLine,
  followedPill,
  lacksSomething,
  movieLineKey,
  parseCalendarItem,
  parseFollowed,
  parseHit,
  parseList,
  refusalOf,
  weeklyFrom,
} from '../media-catalogue.js'
import { parseMediaPath, sectionsWithin } from '../media-routes.js'

const now = new Date(2026, 11, 23, 9).getTime()
const clock = { now, language: 'en' }

const series = (over: Readonly<Record<string, unknown>> = {}): Followed => {
  const entry = parseFollowed({
    kind: 'series',
    id: 'f1',
    title: 'Cinder Bay',
    tmdbId: 7,
    year: 2024,
    createdAt: 1,
    libraryItemId: null,
    posterPath: null,
    catalogRefreshedAt: 5,
    fromSeason: 1,
    missingCount: 0,
    seasonCount: 3,
    airedCount: 20,
    ended: false,
    nextAirDate: null,
    ...over,
  })
  if (entry === null) throw new Error('fixture')
  return entry
}
const movie = (over: Readonly<Record<string, unknown>> = {}): Followed => {
  const entry = parseFollowed({
    kind: 'movie',
    id: 'm1',
    title: 'Low Tide',
    tmdbId: 7,
    year: 2024,
    createdAt: 1,
    libraryItemId: null,
    posterPath: null,
    catalogRefreshedAt: 5,
    releaseDate: '2026-12-01',
    hasFile: false,
    ...over,
  })
  if (entry === null) throw new Error('fixture')
  return entry
}
const airing = (airDate: string, over: Readonly<Record<string, unknown>> = {}) => {
  const item = parseCalendarItem({
    kind: 'series',
    followId: 'f1',
    seriesTitle: 'Cinder Bay',
    season: 3,
    episode: 1,
    title: null,
    airDate,
    ...over,
  })
  if (item === null) throw new Error('fixture')
  return item
}
const keys = (entry: Followed, calendar: readonly FollowCalendarItem[] | null = []) =>
  followedLine(entry, calendar, clock).map((p) => p.key.replace('media.catalogue.', ''))
const pill = (entry: Followed) => {
  const { tone, key } = followedPill(entry, now)
  return [tone, key.replace('media.catalogue.', '')]
}

describe('what a followed series says of itself', () => {
  it('one with no episode out waits for the first, with the date once there is one', () => {
    const none = { airedCount: 0, seasonCount: 0 }
    expect(keys(series(none))).toEqual(['kindSeries', 'waitsFirst'])
    expect(pill(series(none))).toEqual(['unknown', 'waiting'])
    const dated = series({ ...none, nextAirDate: '2027-02-01' })
    expect(keys(dated)).toEqual(['kindSeries', 'firstEpisodeOn'])
    expect(pill(dated)).toEqual(['unknown', 'waiting'])
    expect(keys(series({ ...none, nextAirDate: '2026-12-23' }))).toContain('firstEpisodeToday')
  })
  it('one never read online says so, and is not taken for complete or waiting', () => {
    const unread = series({ catalogRefreshedAt: null, airedCount: undefined })
    expect(keys(unread)).toEqual(['kindSeries', 'seasons'])
    expect(pill(unread)).toEqual(['unknown', 'notRead'])
  })
  it('followed from a season that is not out waits for that season', () => {
    expect(keys(series({ fromSeason: 4, airedCount: 0 }))).toEqual([
      'kindSeries',
      'seasons',
      'fromSeason',
      'waitsSeason',
    ])
  })
  it('missing beats every other word; ended and up to date are told apart', () => {
    expect(pill(series({ missingCount: 2, ended: true }))).toEqual(['degraded', 'missingCount'])
    expect(pill(series({ ended: true }))).toEqual(['online', 'complete'])
    expect(pill(series({ ended: null }))).toEqual(['online', 'upToDate'])
    expect(keys(series({ ended: true }))).toEqual(['kindSeries', 'seasons', 'ended'])
  })
  it('is weekly only when every next episode is a week after the one before', () => {
    const next = series({ nextAirDate: '2026-12-24' })
    // across the end of the year, and two episodes on one day are one day
    const weekly = ['2026-12-24', '2026-12-24', '2026-12-31', '2027-01-07'].map((d) => airing(d))
    expect(keys(next, weekly)).toContain('everyWeekday')
    expect(followedLine(next, weekly, clock).at(-2)?.values).toEqual({ weekday: 'Thursday' })
    expect(keys(next, [airing('2026-12-24')])).not.toContain('everyWeekday')
    expect(keys(next, [airing('2026-12-24'), airing('2027-01-07')])).not.toContain('everyWeekday')
    // the episodes of another series say nothing of this one
    expect(weeklyFrom('f2', weekly)).toBeNull()
  })
})

describe('the next episode of a followed series', () => {
  const next = series({ nextAirDate: '2026-12-31' })
  const last = (calendar: readonly FollowCalendarItem[] | null) =>
    followedLine(next, calendar, clock).at(-1)

  it('is the soonest the library does not hold, by number on one day, and of this title', () => {
    const calendar = [
      airing('2027-01-07', { episode: 9 }),
      airing('2026-12-31', { episode: 7 }),
      airing('2026-12-31', { episode: 6 }),
      airing('2026-12-23', { episode: 5, hasFile: true }),
      airing('2026-12-24', { episode: 1, followId: 'f2' }),
    ]
    expect(last(calendar)?.values?.code).toBe('S03E06')
    expect(last(calendar)?.values?.date).toMatch(/Thursday.*31/)
    expect(last([airing('2026-12-23', { episode: 5 })])).toEqual({
      key: 'media.catalogue.nextEpisodeCodeToday',
      values: { code: 'S03E05' },
    })
  })
  it('further ahead than the calendar looks is a date alone; with no calendar it is not said', () => {
    expect(last([])?.key).toBe('media.catalogue.nextEpisodeOn')
    expect(keys(next, null)).toEqual(['kindSeries', 'seasons'])
  })
})

describe('what lacks something', () => {
  it('is what is out and not in the library, and not what is unread or not out yet', () => {
    const lacks = (entry: Followed) => lacksSomething(entry, now)
    expect(lacks(series({ missingCount: 1 }))).toBe(true)
    expect(lacks(movie())).toBe(true)
    expect(lacks(series())).toBe(false)
    expect(lacks(series({ catalogRefreshedAt: null }))).toBe(false)
    expect(lacks(movie({ releaseDate: '2026-12-24' }))).toBe(false)
    expect(lacks(movie({ hasFile: true }))).toBe(false)
  })
})

describe('a movie in the calendar', () => {
  it('says that it is in cinemas, and is a movie that comes out otherwise', () => {
    const line = (release?: string) => {
      const day = { kind: 'movie', followId: 'm1', title: 'Low Tide', releaseDate: '2026-12-24' }
      const item = parseCalendarItem({ ...day, release })
      return item?.kind === 'movie' ? movieLineKey(item) : null
    }
    expect(line('cinema')).toBe('media.catalogue.movieInCinemas')
    expect(line('home')).toBe('media.catalogue.movieComesOut')
    expect(line()).toBe('media.catalogue.movieComesOut')
  })
})

describe('what a followed movie says of itself', () => {
  it('missing from the day it is out, not out before, in the library once it is there', () => {
    expect(pill(movie())).toEqual(['degraded', 'missing'])
    expect(pill(movie({ releaseDate: '2026-12-23' }))).toEqual(['degraded', 'missing'])
    expect(pill(movie({ releaseDate: '2026-12-24' }))).toEqual(['unknown', 'notOut'])
    expect(pill(movie({ releaseDate: null }))).toEqual(['unknown', 'notOut'])
    expect(pill(movie({ hasFile: true }))).toEqual(['online', 'inLibrary'])
    expect(keys(movie({ releaseDate: '2026-12-24' }))).toEqual(['kindMovie', 'year', 'outOn'])
    expect(keys(movie())).toEqual(['kindMovie', 'year', 'outSince'])
  })
})

describe('the lists', () => {
  it('an answer that cannot be read is a failure, never an empty list', () => {
    expect(parseList([], parseFollowed)).toEqual([])
    expect(() => parseList({ items: [] }, parseFollowed)).toThrow()
    expect(() => parseList([{ kind: 'series' }, null], parseFollowed)).toThrow()
    expect(parseList([{ junk: 1 }, { tmdbId: 1, title: 'A' }], parseHit('movie'))).toHaveLength(1)
  })
  it('a series without its count of missing episodes is not read as missing none', () => {
    expect(parseFollowed({ kind: 'series', id: 'a', title: 'A', tmdbId: 1 })).toBeNull()
  })
  it('puts the calendar in days from today on, and marks today', () => {
    const days = calendarDays(
      ['2026-12-25', '2026-12-22', '2026-12-23', '2026-12-25'].map((d) => airing(d)),
      now,
    )
    expect(days.map((d) => [d.date, d.today, d.items.length])).toEqual([
      ['2026-12-23', true, 1],
      ['2026-12-25', false, 2],
    ])
    expect(dayHeading('2026-12-24', clock)).not.toContain('2026')
    expect(dayHeading('2027-01-07', clock)).toContain('2027')
  })
  it('tells a missing key for the online database from any other refusal', () => {
    expect(refusalOf(new Error('x tmdb-not-configured y'))).toBe('not-configured')
    expect(refusalOf(new Error('timeout'))).toBe('other')
    expect(refusalOf(null)).toBe('other')
  })
})

describe('the words and the way in', () => {
  it('no text of the catalogue promises a download', () => {
    for (const [language, catalog, promise] of [
      ['en', EN.strings, /download|grab|fetch|on its way|automatic/i],
      ['it', IT.strings, /scaric|in arrivo|automatic/i],
    ] as const) {
      const said = Object.entries(catalog).filter(([key]) => key.startsWith('media.catalogue.'))
      expect(said.length, language).toBeGreaterThan(40)
      const promising = said.filter(([, words]) => promise.test(words)).map(([key]) => key)
      // these two say that following does not do it by itself
      expect(promising, language).toEqual([
        'media.catalogue.emptyBody',
        'media.catalogue.followHint',
      ])
    }
  })
  it('is offered only where the bar takes five sections', () => {
    const ids = (max: number | undefined) => sectionsWithin(max).map((s) => s.id)
    expect(ids(undefined)).toEqual(['home', 'series', 'movies', 'videos'])
    expect(ids(4)).not.toContain('catalogue')
    expect(ids(5)).toEqual(['home', 'series', 'movies', 'videos', 'catalogue'])
    expect(parseMediaPath('/catalogue')).toEqual({
      name: 'Browse',
      params: { section: 'catalogue' },
    })
  })
})
