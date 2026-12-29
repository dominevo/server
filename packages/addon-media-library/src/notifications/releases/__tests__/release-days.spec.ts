/** Every release sentence that names a coming day, in both languages (planning#1740). */
import type { Locale } from '@dominevo/types'
import { NotificationRaiseInputSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { JoinedMovie } from '../../../collection-service.js'
import type { FollowedTitle, FollowRelease } from '../../../follow-service.js'
import { type News, newsWords } from '../news-text.js'
import type { DateNews } from '../release-dates.js'
import { groupReleases, releaseWords } from '../release-text.js'

/** A Tuesday. */
const TODAY = '2026-12-29'
const TOMORROW = '2026-12-30'
const IN_TWO = '2026-12-31'
const IN_SIX = '2027-01-04'
const IN_SEVEN = '2027-01-05'

const followed: FollowedTitle = {
  title: { kind: 'series', tmdbId: 1, followId: 'tmdb:1' },
  name: 'North Harbour',
  fromSeason: 1,
  libraryItemId: null,
}

/** What the message says after the name of the title. */
function said(locale: Locale, news: News): string {
  return newsWords(locale, [news], TODAY).body.replace(/^.*? · /, '')
}
const part = (over: Partial<DateNews>): DateNews => ({
  what: 'dated',
  season: 2,
  episode: 1,
  opens: true,
  from: null,
  to: TOMORROW,
  ...over,
})
const title = (locale: Locale, ...news: readonly DateNews[]): string =>
  said(locale, { followed, news })
const SEASON = {}
const EPISODE = { opens: false, episode: 4 }
const MOVIE = { season: null, episode: null }
const CINEMA = { ...MOVIE, isCinema: true }

describe('a date that appears', () => {
  it.each([
    ['it', SEASON, TODAY, 'La stagione 2 esce oggi (mar 29 dic)'],
    ['it', SEASON, TOMORROW, 'La stagione 2 esce domani (mer 30 dic)'],
    ['it', SEASON, IN_TWO, 'La stagione 2 esce tra 2 giorni (gio 31 dic)'],
    ['it', SEASON, IN_SIX, 'La stagione 2 esce tra 6 giorni (lun 4 gen)'],
    ['it', SEASON, IN_SEVEN, 'La stagione 2 esce martedì 5 gennaio 2027'],
    ['en', SEASON, TODAY, 'Season 2 comes today (Tue, Dec 29)'],
    ['en', SEASON, TOMORROW, 'Season 2 comes tomorrow (Wed, Dec 30)'],
    ['en', SEASON, IN_TWO, 'Season 2 comes in 2 days (Thu, Dec 31)'],
    ['en', SEASON, IN_SEVEN, 'Season 2 comes on Tuesday, January 5, 2027'],
    ['it', EPISODE, TOMORROW, 'Stagione 2, episodio 4: esce domani (mer 30 dic)'],
    ['en', EPISODE, IN_TWO, 'Season 2, episode 4 comes in 2 days (Thu, Dec 31)'],
    ['it', MOVIE, TOMORROW, 'esce domani (mer 30 dic)'],
    ['en', MOVIE, TOMORROW, 'comes out tomorrow (Wed, Dec 30)'],
    ['it', CINEMA, IN_TWO, 'al cinema tra 2 giorni (gio 31 dic)'],
    ['en', CINEMA, IN_TWO, 'in cinemas in 2 days (Thu, Dec 31)'],
    ['en', CINEMA, IN_SEVEN, 'in cinemas on Tuesday, January 5, 2027'],
  ] as const)('%s %o %s', (locale, what, to, text) => {
    expect(title(locale, part({ ...what, to }))).toBe(text)
  })

  it('several episodes say the first of them', () => {
    const several = [part({ ...EPISODE }), part({ ...EPISODE, episode: 5, to: IN_SEVEN })]
    expect(title('it', ...several)).toBe(
      'Stagione 2, 2 episodi hanno di nuovo una data, il primo domani (mer 30 dic)',
    )
    expect(title('en', ...several)).toBe(
      'Season 2, 2 episodes have a date again, the first tomorrow (Wed, Dec 30)',
    )
  })
})

describe('a date that moves', () => {
  const moved = { what: 'moved', from: '2027-05-09' } as const
  it.each([
    ['it', SEASON, 'Stagione 2: nuova data domani (mer 30 dic), prima 9 maggio 2027'],
    ['en', SEASON, 'Season 2: new date tomorrow (Wed, Dec 30), it was May 9, 2027'],
    ['it', EPISODE, 'Stagione 2, episodio 4: nuova data domani (mer 30 dic), prima 9 maggio 2027'],
    ['en', EPISODE, 'Season 2, episode 4: new date tomorrow (Wed, Dec 30), it was May 9, 2027'],
    ['it', MOVIE, 'nuova data domani (mer 30 dic), prima 9 maggio 2027'],
    ['en', MOVIE, 'new date tomorrow (Wed, Dec 30), it was May 9, 2027'],
    ['it', CINEMA, 'al cinema: nuova data domani (mer 30 dic), prima 9 maggio 2027'],
    ['en', CINEMA, 'in cinemas: new date tomorrow (Wed, Dec 30), it was May 9, 2027'],
  ] as const)('%s %o', (locale, what, text) => {
    expect(title(locale, part({ ...what, ...moved }))).toBe(text)
  })

  it('several episodes say the first of them', () => {
    const several = [4, 5].map((episode) => part({ ...EPISODE, ...moved, episode }))
    expect(title('it', ...several)).toBe(
      'Stagione 2, 2 episodi con una nuova data, il primo domani (mer 30 dic), prima 9 maggio 2027',
    )
    expect(title('en', ...several)).toBe(
      'Season 2, 2 episodes have a new date, the first tomorrow (Wed, Dec 30), it was May 9, 2027',
    )
  })

  it('a week ahead, and the day it was, stay dates', () => {
    const later = part({ ...MOVIE, what: 'moved', from: TOMORROW, to: IN_SEVEN })
    expect(title('it', later)).toBe('nuova data 5 gennaio 2027 (prima 30 dicembre)')
    expect(title('en', later)).toBe('moved from December 30 to January 5, 2027')
  })
})

describe('a movie that joined a collection', () => {
  const joined = (dates: Partial<JoinedMovie>): News => ({
    name: 'Tales of the Harbour',
    movies: [
      {
        title: { kind: 'movie', tmdbId: 7, followId: 'tmdb-movie:7' },
        name: 'Harbour 7',
        addedAt: 0,
        isRead: true,
        homeDate: null,
        cinemaDate: null,
        held: [[], undefined],
        ...dates,
      },
    ],
  })
  it.each([
    ['it', { cinemaDate: TODAY }, 'al cinema da oggi (mar 29 dic).'],
    ['it', { cinemaDate: TOMORROW }, 'al cinema da domani (mer 30 dic).'],
    ['it', { cinemaDate: IN_TWO }, 'al cinema tra 2 giorni (gio 31 dic).'],
    ['it', { cinemaDate: IN_SEVEN }, 'al cinema da martedì 5 gennaio 2027.'],
    ['it', { homeDate: TOMORROW }, 'in casa da domani (mer 30 dic).'],
    ['it', { homeDate: IN_SIX }, 'in casa tra 6 giorni (lun 4 gen).'],
    ['en', { cinemaDate: TOMORROW }, 'in cinemas from tomorrow (Wed, Dec 30).'],
    ['en', { cinemaDate: IN_TWO }, 'in cinemas in 2 days (Thu, Dec 31).'],
    ['en', { homeDate: TOMORROW }, 'at home from tomorrow (Wed, Dec 30).'],
    ['en', { homeDate: IN_TWO }, 'at home in 2 days (Thu, Dec 31).'],
    ['en', { cinemaDate: '2026-12-03' }, 'in cinemas from Thursday, December 3.'],
  ] as const)('%s %o', (locale, dates, text) => {
    expect(said(locale, joined(dates))).toContain(`“Harbour 7”, ${text}`)
  })
})

describe('what comes out', () => {
  const film = (id: number, releaseDate: string, name = `Film ${String(id)}`): FollowRelease => ({
    entry: { kind: 'movie', followId: `f${String(id)}`, title: name, year: 2026, releaseDate },
    title: { kind: 'movie', tmdbId: id, followId: `f${String(id)}` },
    libraryItemId: null,
    waitedFrom: releaseDate,
  })
  const days = [TODAY, TOMORROW, IN_TWO, IN_SIX, IN_SEVEN].map((day, at) => film(at, day))
  const headings = (locale: Locale): readonly string[] =>
    releaseWords(locale, 'week', groupReleases(days), TODAY)
      .body.split('\n')
      .filter((_, at) => at % 2 === 0)

  it('the week heads its days in words', () => {
    expect(headings('it')).toEqual([
      'Oggi (mar 29 dic)',
      'Domani (mer 30 dic)',
      'Tra 2 giorni (gio 31 dic)',
      'Tra 6 giorni (lun 4 gen)',
      'Martedì 5 gennaio',
    ])
    expect(headings('en')).toEqual([
      'Today (Tue, Dec 29)',
      'Tomorrow (Wed, Dec 30)',
      'In 2 days (Thu, Dec 31)',
      'In 6 days (Mon, Jan 4)',
      'Tuesday, January 5',
    ])
  })

  it('the day before says its date in the title, inside the limits of the send door', () => {
    const one = groupReleases([film(1, TOMORROW)])
    expect(releaseWords('it', 'tomorrow', one, TODAY).title).toBe('Domani (mer 30 dic): Film 1')
    expect(releaseWords('en', 'tomorrow', one, TODAY).title).toBe('Tomorrow (Wed, Dec 30): Film 1')
    const long = groupReleases([1, 2].map((id) => film(id, TOMORROW, 'x'.repeat(400))))
    for (const locale of ['it', 'en'] as const) {
      const words = releaseWords(locale, 'tomorrow', long, TODAY)
      expect(
        NotificationRaiseInputSchema.safeParse({
          ...words,
          occurrenceKey: 'k',
          recipients: [{ kind: 'target', targetId: 't' }],
        }).error,
      ).toBeUndefined()
    }
  })
})
