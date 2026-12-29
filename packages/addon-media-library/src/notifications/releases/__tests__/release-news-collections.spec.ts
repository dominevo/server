/** A movie that joined a followed collection: said once to each phone, and only to who may know of it. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAudienceProvider } from '../../../audience-provider.js'
import type { JoinedMovie, JoinedMovies } from '../../../collection-service.js'
import {
  MIN,
  QUEUED,
  type ReleaseWorld,
  releaseWorld,
  SUNDAY_EVENING as W0,
} from './release-world.js'

const HOUR = 60 * MIN
const DAY = 24 * HOUR
const NOON = W0 - 7 * HOUR
let w: ReleaseWorld

beforeEach(async () => {
  w = await releaseWorld()
  w.now = W0 - DAY
  await w.save('news', 'ann')
})
afterEach(() => w.close())

const movie = (tmdbId: number, more: Partial<JoinedMovie> = {}): JoinedMovie => ({
  title: { kind: 'movie', tmdbId, followId: `tmdb-movie:${String(tmdbId)}` },
  name: `Harbour ${String(tmdbId)}`,
  addedAt: NOON,
  isRead: true,
  homeDate: null,
  cinemaDate: null,
  held: [[], { certification: 'T', certificationCountry: 'IT' }],
  ...more,
})
const joins = (...movies: readonly JoinedMovie[]): void => {
  const set: JoinedMovies = { collectionId: 90, name: 'Tales of the Harbour', movies }
  w.joined = () => [set]
}
const evening = (day = 0) => w.tickAt(W0 + day * DAY + MIN)
const bodies = () => w.raised.map((r) => r.body)

describe('a movie that joined a followed collection', () => {
  it('is said with the collection it is of, and that it is followed already', async () => {
    joins(movie(7))
    await evening()
    expect(w.raised).toHaveLength(1)
    expect(w.raised[0]).toMatchObject({
      title: 'News: Tales of the Harbour',
      body: 'Tales of the Harbour · a new movie is announced: “Harbour 7”, still without a date. You already follow it.',
      translations: {
        it: {
          title: 'Novità: Tales of the Harbour',
          body: 'Tales of the Harbour · annunciato un nuovo film: “Harbour 7”, ancora senza data. Lo segui già.',
        },
      },
      subject: { ids: ['follow:movie:7:tmdb-movie:7'] },
    })
  })

  it.each([
    [
      'its home release',
      { homeDate: '2027-02-12', cinemaDate: '2026-12-03' },
      'announced: “Harbour 7”, at home from Friday, February 12, 2027',
    ],
    [
      'its day in cinemas while it has no other',
      { cinemaDate: '2026-12-03' },
      'announced: “Harbour 7”, in cinemas from Thursday, December 3',
    ],
    ['that it is out', { homeDate: '2026-06-07' }, 'joined it: “Harbour 7”, already out'],
    ['no date at all when it was not read yet', { isRead: false }, 'announced: “Harbour 7”. You'],
  ])('says %s', async (_, dates, said) => {
    joins(movie(7, dates))
    await evening()
    expect(bodies()).toEqual([expect.stringContaining(said)])
  })

  it('is one line per collection, however many join it, beside the news of the other titles', async () => {
    await w.answers(2, 'The Paper Lantern', '2027-05-02')
    await w.tickAt(NOON - HOUR)
    joins(movie(7), movie(8), movie(9))
    w.now = NOON
    await w.answers(2, 'The Paper Lantern', '2027-05-09')
    await w.tickAt(NOON + MIN)
    await evening()
    expect(bodies()).toEqual([
      [
        'Tales of the Harbour · 3 new movies are announced, you already follow them',
        'The Paper Lantern · moved from May 2, 2027 to May 9, 2027',
      ].join('\n'),
    ])
    expect(w.raised[0]).toMatchObject({ title: 'News: Tales of the Harbour and The Paper Lantern' })
  })
})

describe('is said once', () => {
  it('and not again on the next evening', async () => {
    joins(movie(7))
    await evening()
    await evening(1)
    expect(w.raised).toHaveLength(1)
  })

  it('and not when it joined before the rule was on', async () => {
    joins(movie(7, { addedAt: W0 - DAY - HOUR }))
    await evening()
    expect(w.raised).toEqual([])
  })

  it('and one that joins after the first try of a window is told the next day', async () => {
    joins(movie(7))
    w.answer = () => ({ recipient: 0, status: 'failed', error: 'no answer' })
    await evening()
    joins(movie(7), movie(8, { addedAt: W0 + 5 * MIN }))
    w.answer = () => QUEUED
    await w.tickAt(W0 + 12 * MIN)
    expect(bodies().at(-1)).toContain('“Harbour 7”')
    await evening(1)
    expect(bodies().at(-1)).toContain('“Harbour 8”')
  })

  it('and not a month later, to a phone that was away', async () => {
    joins(movie(7))
    w.phones = []
    for (let day = 0; day < 14; day += 1) await evening(day)
    w.phones = [{ id: 'ann-phone', owner: 'ann' }]
    await evening(14)
    expect(w.raised).toEqual([])
  })
})

describe('is kept back', () => {
  it('when its owner stopped the title, and is not counted', async () => {
    await w.movie(7, 'Harbour 7', null)
    const { source } = w.made()
    const kinds = JSON.stringify(await source.listKinds({ ownerUserId: 'ann' }))
    const token = /"value":"([^"]+)","label":"Harbour 7/.exec(kinds)?.[1] ?? ''
    const saved = await source.saveRule({
      kindId: 'ready',
      id: 'me:ann',
      ownerUserId: 'ann',
      name: '',
      enabled: false,
      config: { exceptTitles: [token] },
    })
    expect(saved.status).toBe('saved')
    joins(movie(7), movie(8))
    await evening()
    expect(bodies()).toEqual([expect.stringContaining('a new movie is announced: “Harbour 8”')])
  })

  it.each([
    ['whose rating is over the limit', [[], { certification: '18', certificationCountry: null }]],
    ['whose rating was not read yet', [[], undefined]],
  ] as const)('from a person with an age limit, a movie %s, and is not counted', async (_, held) => {
    joins(movie(7, { held }), movie(8))
    w.limited = ['ann']
    await evening()
    expect(bodies()).toEqual([expect.stringContaining('“Harbour 8”')])
    expect(JSON.stringify([w.raised, w.log.lines])).not.toContain('Harbour 7')
  })

  it('and nothing is sent, not even the name of the collection, when none is left', async () => {
    joins(movie(7, { held: [[], undefined] }))
    w.limited = ['ann']
    await evening()
    expect(w.raised).toEqual([])
    expect(JSON.stringify(w.log.lines)).not.toContain('Harbour')
  })

  describe('from the phone of another person, whom the rule of its owner names', () => {
    const G = { certification: 'G', certificationCountry: 'US', collection: null }
    /** Whether the centre, which asks before it sends, may tell each of them. */
    const toldTo = async (...userIds: string[]): Promise<readonly string[]> => {
      const { store, follows, log: logger } = w
      const ids = w.raised.at(-1)?.subject?.ids ?? []
      expect(ids).not.toEqual([])
      const ask = { ids: [...ids], userIds, callerAddonId: 'pipeline-analytics' }
      return (await createAudienceProvider({ store, follows, logger }).whoMaySee(ask)).userIds
    }
    beforeEach(async () => {
      await w.save('news', 'ann', { targetIds: ['ben-phone'] })
      await w.store.ageLimits.set('ben', { maxAge: 12, showUnrated: true })
    })

    it('a movie whose rating was not read yet, until it is', async () => {
      joins(movie(7, { held: [[], undefined] }))
      await evening()
      expect(w.raised).toHaveLength(1)
      expect(await toldTo('ann', 'ben')).toEqual(['ann'])
      await w.follows.facts.keep(7, { homeDate: null, cinemaDate: null, facts: G }, w.now)
      expect(await toldTo('ann', 'ben')).toEqual(['ann', 'ben'])
    })

    it('but not a series, which has no rating to read', async () => {
      await w.episodes(5, 'Night Ferry', { '1x1': '2026-06-08' })
      await w.save('tomorrow', 'ann', { targetIds: ['ben-phone'] })
      await evening()
      expect(await toldTo('ben')).toEqual(['ben'])
    })
  })

  it('and any other message of theirs is sent without that movie, not held back whole', async () => {
    const facts = { certification: 'T', certificationCountry: 'IT', collection: null }
    await w.movie(7, 'Harbour 7', '2026-06-08')
    await w.movie(8, 'Harbour 8', '2026-06-08')
    await w.follows.facts.keep(8, { homeDate: null, cinemaDate: null, facts }, NOON)
    await w.save('tomorrow', 'ann')
    w.limited = ['ann']
    await evening()
    expect(w.raised.map(({ title }) => title)).toEqual(['Tomorrow (Mon, Jun 8): Harbour 8'])
  })

  it('collections that cannot be read are not "nothing new": the message stays owed', async () => {
    w.joined = () => {
      throw new Error('the store is down')
    }
    await evening()
    expect(w.raised).toEqual([])
    joins(movie(7))
    await w.tickAt(W0 + 10 * MIN)
    expect(w.raised).toHaveLength(1)
  })
})
