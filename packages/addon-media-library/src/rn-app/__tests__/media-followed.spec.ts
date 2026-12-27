/** A followed title's page, pure: its seasons, what is counted as missing, and what is said of it. */
import { describe, expect, it } from 'vitest'
import type { Followed, FollowEpisode } from '@dominevo/types'
import {
  episodeLine,
  episodeState,
  followedEpisodes,
  followedFacts,
  followedStatus,
  openSeasons,
  parseFollowEpisode,
  seasonChoices,
  seasonPill,
} from '../media-followed.js'

const NOW = new Date(2026, 11, 25, 15).getTime()
const CLOCK = { now: NOW, language: 'en-GB' }
const TODAY = '2026-12-25'

const ep = (season: number, episode: number, over: Partial<FollowEpisode> = {}): FollowEpisode => ({
  season,
  episode,
  absolute: null,
  title: null,
  airDate: '2025-01-01',
  hasFile: true,
  ...over,
})
const out = { hasFile: false }
const later = { hasFile: false, airDate: '2026-12-31' }
const series = (over: Partial<Extract<Followed, { kind: 'series' }>> = {}): Followed => ({
  kind: 'series',
  id: 'f1',
  title: 'Cinder Bay',
  tmdbId: 7,
  year: 2023,
  createdAt: 1,
  libraryItemId: null,
  posterPath: null,
  onlinePosterUrl: null,
  catalogRefreshedAt: 5,
  fromSeason: 1,
  missingCount: 0,
  seasonCount: 3,
  airedCount: 9,
  ended: false,
  nextAirDate: null,
  ...over,
})
const movie = (over: Partial<Extract<Followed, { kind: 'movie' }>> = {}): Followed => ({
  kind: 'movie',
  id: 'm1',
  title: 'Low Tide',
  tmdbId: 9,
  year: 2025,
  createdAt: 1,
  libraryItemId: null,
  posterPath: null,
  onlinePosterUrl: null,
  catalogRefreshedAt: 5,
  releaseDate: '2026-11-12',
  hasFile: false,
  ...over,
})
const keys = (phrases: readonly { readonly key: string }[]): readonly string[] =>
  phrases.map((phrase) => phrase.key.replace('media.catalogue.', ''))

describe('an episode', () => {
  it.each([
    ['in the library, whatever its date', { hasFile: true, airDate: '2099-01-01' }, 'held'],
    ['out before today', { hasFile: false, airDate: '2026-12-24' }, 'missing'],
    // as the hub counts it: the number beside the title and the rows are then the same
    ['out today', { hasFile: false, airDate: TODAY }, 'missing'],
    ['out tomorrow', { hasFile: false, airDate: '2026-12-26' }, 'coming'],
  ])('%s', (_, over, state) => {
    expect(episodeState(ep(1, 1, over), NOW)).toBe(state)
  })

  it('says when it came out, or on which day it comes out', () => {
    const line = (airDate: string | null) => episodeLine(ep(1, 1, { airDate }), CLOCK)
    expect(line('2026-12-10').key).toBe('media.catalogue.outSince')
    expect(line(TODAY).key).toBe('media.catalogue.outToday')
    expect(line('2026-12-31')).toEqual({
      key: 'media.catalogue.outOnDay',
      values: { date: expect.stringMatching(/^Thursday.* 31 Dec$/) },
    })
    // a day of another year needs its year, one a week away does not
    expect(line('2028-01-07').values?.date).toMatch(/2028/)
    expect(line('2027-01-07').values?.date).not.toMatch(/2027/)
    expect(line(null).key).toBe('media.catalogue.noDate')
  })

  it('without a word on its file is not read: it would be called missing', () => {
    const raw = { season: 1, episode: 2, title: 'x', airDate: TODAY, absolute: 2 }
    expect(parseFollowEpisode(raw)).toBeNull()
    expect(parseFollowEpisode({ ...raw, hasFile: false })).toMatchObject({ hasFile: false })
    expect(parseFollowEpisode({ ...raw, hasFile: true, season: 0 })).toBeNull()
  })
})

describe('the seasons', () => {
  const ALL = [
    ep(2, 2, out),
    ep(1, 1),
    ep(2, 1),
    ep(3, 2, later),
    ep(3, 1, out),
    ep(4, 1, { ...later, airDate: null }),
  ]

  it('are the newest first, their episodes in order, each counted once', () => {
    const { seasons, before, ...total } = followedEpisodes(ALL, 1, NOW)
    expect(seasons.map((s) => s.season)).toEqual([3, 2, 1])
    expect(seasons[1]?.episodes.map((e) => e.episode)).toEqual([1, 2])
    expect(before).toBeNull()
    expect(total).toEqual({ held: 2, missing: 2, coming: 1 })
  })

  it('that are not followed are named apart and count for nothing', () => {
    const { seasons, before, missing, held } = followedEpisodes(ALL, 3, NOW)
    expect(seasons.map((s) => s.season)).toEqual([3])
    expect(before).toEqual({ from: 1, to: 2 })
    expect({ missing, held }).toEqual({ missing: 1, held: 0 })
  })

  it('an episode without a date and a file is left out, as the hub does: an ended series is complete', () => {
    const undated = { airDate: null }
    const { seasons, ...total } = followedEpisodes(
      [ep(1, 1), ep(1, 2, undated), ep(1, 3, { ...out, ...undated })],
      1,
      NOW,
    )
    expect(total).toMatchObject({ held: 2, missing: 0, coming: 0 })
    expect(seasons.map((s) => s.episodes.map((e) => e.episode))).toEqual([[1, 2]])
    expect(seasons.map((s) => seasonPill(s).key)).toEqual(['media.catalogue.complete'])
  })

  it('with room for it only the newest few open, however many lack something', () => {
    const many = Array.from({ length: 30 }, (_, n) => ep(n + 1, 1, out))
    const { seasons } = followedEpisodes(many, 1, NOW)
    expect(openSeasons(seasons, true)).toEqual([30, 29, 28])
    expect(openSeasons(seasons, false)).toEqual([30])
  })

  it('open by themselves only where something is missing: the newest, or more with room for it', () => {
    const { seasons } = followedEpisodes(ALL, 1, NOW)
    expect(openSeasons(seasons, false)).toEqual([3])
    expect(openSeasons(seasons, true)).toEqual([3, 2])
    expect(openSeasons(followedEpisodes([ep(1, 1)], 1, NOW).seasons, true)).toEqual([])
  })

  it.each([
    [{ held: 3, missing: 2, coming: 2 }, 'missingCount'],
    [{ held: 9, missing: 0, coming: 0 }, 'complete'],
    [{ held: 3, missing: 0, coming: 2 }, 'upToDate'],
    [{ held: 0, missing: 0, coming: 2 }, 'notOut'],
  ])('%o is said to be %s', (counts, word) => {
    expect(seasonPill(counts).key).toBe(`media.catalogue.${word}`)
  })
})

describe('what is said of a title', () => {
  it('its kind, its year, its seasons; what is not known is left out', () => {
    expect(keys(followedFacts(series()))).toEqual(['kindSeries', 'year', 'seasons'])
    expect(keys(followedFacts(series({ year: null, seasonCount: 0 })))).toEqual(['kindSeries'])
    expect(keys(followedFacts(movie()))).toEqual(['kindMovie', 'year'])
  })

  it('from which season a series is followed, and what comes next', () => {
    const next = {
      kind: 'series',
      followId: 'f1',
      seriesTitle: 'x',
      season: 3,
      episode: 6,
      title: null,
      airDate: '2026-12-31',
      hasFile: false,
    } as const
    const entry = series({ nextAirDate: '2026-12-31' })
    expect(keys(followedStatus(entry, [next], CLOCK))).toEqual(['followsAll', 'nextEpisode'])
    // the calendar is not known: nothing is said of what comes next
    expect(keys(followedStatus(entry, null, CLOCK))).toEqual(['followsAll'])
    expect(keys(followedStatus(series({ fromSeason: 2, ended: true }), [], CLOCK))).toEqual([
      'followsFrom',
      'ended',
    ])
  })

  it('that nothing was read yet, instead of guessing', () => {
    expect(keys(followedStatus(series({ catalogRefreshedAt: null }), [], CLOCK))).toEqual([
      'justFollowed',
    ])
    expect(keys(followedStatus(movie({ catalogRefreshedAt: null }), [], CLOCK))).toEqual([
      'justFollowedMovie',
    ])
  })

  it('of a movie: out and not here, still to come, or nothing once it is in the library', () => {
    expect(keys(followedStatus(movie(), [], CLOCK))).toEqual(['outNotHere'])
    expect(keys(followedStatus(movie({ releaseDate: '2027-01-14' }), [], CLOCK))).toEqual(['outOn'])
    const cinema = (cinemaDate: string) =>
      keys(followedStatus(movie({ releaseDate: null, cinemaDate }), [], CLOCK))
    expect(cinema('2027-01-14')).toEqual(['cinemaOn'])
    expect(cinema('2020-01-14')).toEqual(['cinemaSince'])
    expect(keys(followedStatus(movie({ releaseDate: null }), [], CLOCK))).toEqual(['noDate'])
    expect(followedStatus(movie({ hasFile: true }), [], CLOCK)).toEqual([])
  })

  it('can be followed from a season it has, the one it is followed from always among them', () => {
    expect(seasonChoices(series())).toEqual([1, 2, 3])
    expect(seasonChoices(series({ seasonCount: 1, fromSeason: 4 }))).toEqual([1, 2, 3, 4])
    expect(seasonChoices(series({ seasonCount: 1 }))).toEqual([])
    expect(seasonChoices(movie())).toEqual([])
  })
})
