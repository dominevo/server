import { judgeNotificationContent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { ItemRow } from '../../rows.js'
import {
  NAMED_EPISODES_MAX,
  type ReadyEpisode,
  readyMessage,
  runsOf,
  runtimeText,
} from '../ready-message.js'
import { episodeRow, itemRow, MOVIE_ID, SERIES_ID } from './support.js'

const film = (over: Partial<ItemRow> = {}): ItemRow =>
  itemRow({
    id: MOVIE_ID,
    kind: 'movie',
    title: 'The Lighthouse Keeper',
    year: 2026,
    overview: 'A keeper returns.',
    translations: { it: { title: 'Il faro', overview: 'Un guardiano torna.' } },
    details: {
      genres: { en: ['Drama'], it: ['Drammatico'] },
      runtimeMinutes: 112,
      certification: null,
      creators: [],
      directors: [],
      writers: [],
      cast: [],
      guestStars: [],
    },
    ...over,
  })
const series = itemRow({ id: SERIES_ID, kind: 'series', title: 'Costa Nord', filePath: null })
const ep = (season: number, n: number, minutes: number | null = 48): ReadyEpisode => ({
  row: episodeRow(season, n, `Title ${String(n)}`),
  season,
  episode: n,
  minutes,
})

describe('a film', () => {
  it('says its facts and plot in each language, and draws them in the hub language', () => {
    const message = readyMessage({ kind: 'movie', row: film(), minutes: 112 }, 'it')
    expect(message.title).toBe('Il faro')
    expect(message.body).toBe(
      'Pronto da guardare · 2026 · 1 h 52 min · Drammatico\nUn guardiano torna.',
    )
    expect(message.translations['en']).toEqual({
      title: 'Il faro',
      body: 'Ready to watch · 2026 · 1 h 52 min · Drama\nUn guardiano torna.',
    })
    expect(message.subject.ids).toEqual([MOVIE_ID])
    expect(message.open).toEqual({ app: 'media', target: `item:${MOVIE_ID}` })
    expect(judgeNotificationContent(message.content)).toMatchObject({ ok: true })
  })

  it('leaves out every fact it does not have: no zero, no empty line', () => {
    const bare = film({ year: null, overview: null, details: null, translations: null })
    const message = readyMessage({ kind: 'movie', row: bare, minutes: null }, 'en')
    expect(message.body).toBe('Ready to watch')
    expect(message.content.tree).toMatchObject({
      children: [{ bind: 'title.name' }, { bind: 'title.head' }],
    })
    expect(judgeNotificationContent(message.content)).toMatchObject({ ok: true })
  })
})

/** Every text a content binds, in one line. */
const drawnText = (message: ReturnType<typeof readyMessage>): string => {
  const { records = {}, collections = {} } = message.content.data
  return [...Object.values(records), ...Object.values(collections).flat()]
    .flatMap((fields) => Object.values(fields).map((field) => String(field.v)))
    .join(' ')
}

describe('a body the opened notification leaves out', () => {
  const plot = 'The keeper comes home. '.repeat(25).trim()
  it.each([
    [
      'a film',
      { kind: 'movie' as const, row: film({ translations: null, overview: plot }), minutes: 112 },
    ],
    [
      'episodes',
      {
        kind: 'series' as const,
        row: series,
        episodes: Array.from({ length: 60 }, (_, i) => ep(1, i + 1)),
      },
    ],
  ])('is drawn word for word: %s', (_, title) => {
    const message = readyMessage(title, 'en')
    expect(message.bodyRepeatsContent).toBe(true)
    const drawn = drawnText(message)
    const words = message.body.split(/[\s\u00B7]+/)
    expect(words.filter((word) => !drawn.includes(word))).toEqual([])
    // Nor is any of it cut: no drawn text is longer than the lines it has.
    expect(judgeNotificationContent(message.content)).toMatchObject({ ok: true })
    const plots = Object.entries(message.content.data.records?.['title'] ?? {}).filter(([name]) =>
      name.startsWith('plot'),
    )
    for (const [, field] of plots) expect(String(field.v).length).toBeLessThanOrEqual(180)
    if (title.kind === 'movie') {
      expect(plots.map(([, field]) => field.v).join(' ')).toBe(plot)
    }
  })
})

describe('a drawing that is not whole', () => {
  const long = 'The keeper comes home and nobody is there to light the lamp. '.repeat(5).trim()

  it.each([
    [
      'a long title of a film',
      { kind: 'movie' as const, row: film({ translations: null, title: long }), minutes: 112 },
    ],
    [
      'a long name of an episode',
      {
        kind: 'series' as const,
        row: series,
        episodes: [
          { ...ep(1, 1), row: episodeRow(1, 1, long) },
          { ...ep(1, 2), row: episodeRow(1, 2, 'Short') },
        ],
      },
    ],
  ])('leaves the body where it is: %s', (_, title) => {
    expect(readyMessage(title, 'en').bodyRepeatsContent).toBe(false)
  })
})

describe('episodes', () => {
  it('names the season, the range and each episode with its runtime', () => {
    const message = readyMessage(
      { kind: 'series', row: series, episodes: [ep(2, 6, 55), ep(2, 4), ep(2, 5, null)] },
      'it',
    )
    expect(message.body).toBe(
      '3 nuovi episodi · Stagione 2 · episodi 4–6\n4 · Title 4 · 48 min\n5 · Title 5\n6 · Title 6 · 55 min',
    )
    expect(message.subject.ids).toEqual([SERIES_ID, 'folder:e:2x4', 'folder:e:2x5', 'folder:e:2x6'])
    expect(judgeNotificationContent(message.content)).toMatchObject({ ok: true })
  })

  it('names at most 49, and only those: the rest is a number, not in the range either', () => {
    const episodes = Array.from({ length: 60 }, (_, i) => ep(1, i + 1))
    const message = readyMessage({ kind: 'series', row: series, episodes }, 'en')
    expect(message.subject.ids).toHaveLength(NAMED_EPISODES_MAX + 1)
    const said = JSON.stringify([message.body, message.translations, message.content])
    expect(said).toContain('60 new episodes')
    expect(said).toContain('episodes 1–49')
    expect(said).toContain('and 11 more')
    expect(said).not.toContain('Title 50')
    expect(said).not.toContain('–60')
  })

  it('one episode, specials and two seasons read right', () => {
    const body = (episodes: ReadyEpisode[]): string | undefined =>
      readyMessage({ kind: 'series', row: series, episodes }, 'en').body.split('\n')[0]
    expect(body([ep(1, 5)])).toBe('1 new episode · Season 1 · episode 5')
    expect(body([ep(0, 1)])).toBe('1 new episode · Specials · episode 1')
    expect(body([ep(1, 9), ep(2, 1)])).toBe('2 new episodes · Seasons 1–2')
  })

  it('shows a gap instead of a range that claims what did not arrive', () => {
    expect(runsOf([4, 6, 5, 8])).toBe('4–6, 8')
  })

  it('a runtime of zero is no runtime', () => {
    expect([0, null, 48, 60, 112].map((m) => runtimeText('en', m))).toEqual([
      '',
      '',
      '48 min',
      '1 h',
      '1 h 52 min',
    ])
  })
})
