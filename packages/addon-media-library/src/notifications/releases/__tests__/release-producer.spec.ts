/** One message about what comes out, to the phones a person chose, and nothing that is not theirs to know. */
import { NotificationRaiseInputSchema } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAudienceProvider } from '../../../audience-provider.js'
import { RELEASE_POSTER_KEEP_MS, RELEASE_POSTER_WAIT_MS } from '../release-posters.js'
import {
  account,
  member,
  MIN,
  QUEUED,
  type ReleaseWorld,
  releaseWorld,
  SUNDAY_EVENING as W0,
} from './release-world.js'

const HOUR = 60 * MIN
const DAY = 24 * HOUR
const poster = { bytes: Buffer.from('p'), mime: 'image/jpeg' } as const
let w: ReleaseWorld

beforeEach(async () => {
  w = await releaseWorld()
})
afterEach(() => {
  vi.useRealTimers()
  w.close()
})

describe("tomorrow's releases", () => {
  it('names what comes out the day after, once to each chosen phone, and leads to Media', async () => {
    await w.episodes(1, 'North Harbour', { '2x4': '2026-06-08', '2x5': '2026-06-08' })
    await w.movie(2, 'The Paper Lantern', '2026-06-08')
    await w.movie(3, 'Two Days Later', '2026-06-09')
    await w.movie(4, 'Out Today', '2026-06-07')
    await w.save('tomorrow', 'ann')
    await w.tickAt(W0 - MIN)
    expect(w.raised).toEqual([])
    await w.tickAt(W0 + MIN)
    await w.tickAt(W0 + 2 * MIN)
    w.made()
    await w.tickAt(W0 + 3 * MIN)
    expect(w.raised).toHaveLength(1)
    const [sent] = w.raised
    expect(NotificationRaiseInputSchema.safeParse(sent).error).toBeUndefined()
    expect(sent).toMatchObject({
      occurrenceKey: `rel:v1:release-tomorrow:ann:${String(W0)}`,
      recipients: [{ kind: 'target', targetId: 'ann-phone' }],
      title: 'Tomorrow (Mon, Jun 8): North Harbour and The Paper Lantern',
      body: 'North Harbour, 2 episodes · Season 2 · episodes 4–5\nThe Paper Lantern · Movie',
      translations: {
        it: {
          title: 'Domani (lun 8 giu): North Harbour e The Paper Lantern',
          body: 'North Harbour, 2 episodi · Stagione 2 · episodi 4–5\nThe Paper Lantern · Film',
        },
      },
      category: 'media',
      open: { app: 'media', target: 'home:media' },
      // After midnight the word "tomorrow" is wrong.
      notAfter: new Date(2026, 5, 8).getTime(),
    })
  })

  it('three titles are counted, and nothing coming out is no message', async () => {
    for (const id of [1, 2, 3]) await w.movie(id, `Film ${String(id)}`, '2026-06-08')
    await w.save('tomorrow', 'ann')
    await w.tickAt(W0 + MIN)
    expect(w.raised[0]?.title).toBe('Tomorrow (Mon, Jun 8): 3 releases')
    await w.tickAt(W0 + DAY + MIN)
    expect(w.raised).toHaveLength(1)
    expect(w.said('nothing comes out')).toBe(1)
  })

  it('a date that moves after the send tells nobody again; one that moved before is told right', async () => {
    await w.movie(1, 'Moving Film', '2026-06-08')
    await w.movie(2, 'Late News', '2026-06-20')
    await w.save('tomorrow', 'ann')
    await w.movie(2, 'Late News', '2026-06-08')
    await w.tickAt(W0 + MIN)
    expect(w.raised[0]?.title).toBe('Tomorrow (Mon, Jun 8): Late News and Moving Film')
    await w.movie(1, 'Moving Film', '2026-06-11')
    await w.tickAt(W0 + HOUR)
    expect(w.raised).toHaveLength(1)
  })

  it('is not sent once the day has begun', async () => {
    await w.movie(1, 'A Film', '2026-06-08')
    await w.save('tomorrow', 'ann')
    await w.tickAt(W0 + 6 * HOUR)
    expect(w.raised).toEqual([])
    expect(w.said('has already begun')).toBe(1)
  })

  it('switched on, or given another hour, it does not make up for an hour that is over', async () => {
    await w.movie(1, 'A Film', '2026-06-08')
    await w.movie(2, 'Next Film', '2026-06-09')
    const id = await w.save('tomorrow', 'ann')
    const { source } = w.made()
    await source.setRuleEnabled({ id, enabled: false })
    w.now = W0 + HOUR
    await source.setRuleEnabled({ id, enabled: true })
    await w.tickAt(W0 + HOUR + MIN)
    await w.save('tomorrow', 'ann', { hour: 18 })
    await w.tickAt(W0 + HOUR + 2 * MIN)
    expect(w.raised).toEqual([])
    await w.tickAt(W0 + DAY - HOUR + MIN)
    expect(w.raised.map((r) => r.title)).toEqual(['Tomorrow (Tue, Jun 9): Next Film'])
  })
})

describe('kept in front (planning#1636)', () => {
  it.each(['tomorrow', 'week'] as const)('%s: as long as its rule says, else not', async (kind) => {
    await w.movie(1, 'A Film', '2026-06-08')
    await w.save(kind, 'ann', { delivery: { keepInFrontMin: 5 } })
    await w.save(kind, 'ben')
    await w.tickAt(W0 + MIN)
    const kept = w.raised.map((r) => [r.recipients[0], r.keepInFront])
    expect(kept).toHaveLength(2)
    expect(kept).toContainEqual([{ kind: 'target', targetId: 'ann-phone' }, { minutes: 5 }])
    expect(kept).toContainEqual([{ kind: 'target', targetId: 'ben-phone' }, undefined])
  })
})

describe('a movie that is in cinemas', () => {
  it('is named as such, tomorrow and in the week, and on its home release as a movie', async () => {
    await w.movie(1, 'The Paper Lantern', '2026-06-11', '2026-06-08')
    await w.save('tomorrow', 'ann')
    await w.save('week', 'ben')
    await w.tickAt(W0 + MIN)
    const [tomorrow, week] = ['ann', 'ben'].map((id) =>
      w.raised.find(({ occurrenceKey }) => occurrenceKey.includes(`:${id}:`)),
    )
    expect(tomorrow).toMatchObject({
      body: 'The Paper Lantern · Movie, in cinemas',
      translations: { it: { body: 'The Paper Lantern · Film, al cinema' } },
    })
    expect(week?.body).toBe(
      [
        'Tomorrow (Mon, Jun 8)',
        'The Paper Lantern · Movie, in cinemas',
        'In 4 days (Thu, Jun 11)',
        'The Paper Lantern · Movie',
      ].join('\n'),
    )
  })
})

describe('the releases of the week', () => {
  it('lists seven days from the day after, by day, and may leave late', async () => {
    await w.episodes(1, 'North Harbour', { '2x4': '2026-06-08', '2x5': '2026-06-14' })
    await w.movie(2, 'The Paper Lantern', '2026-06-10')
    await w.movie(3, 'Eighth Day', '2026-06-15')
    await w.save('week', 'ann')
    await w.tickAt(W0 + MIN)
    expect(w.raised[0]).toMatchObject({
      title: 'Next 7 days: North Harbour and The Paper Lantern',
      body: [
        'Tomorrow (Mon, Jun 8)',
        'North Harbour · Season 2 · episode 4',
        'In 3 days (Wed, Jun 10)',
        'The Paper Lantern · Movie',
        'Sunday, June 14',
        'North Harbour · Season 2 · episode 5',
      ].join('\n'),
      notAfter: W0 + 36 * HOUR,
    })
    await w.tickAt(W0 + DAY + MIN)
    expect(w.raised).toHaveLength(1)
  })

  it('a late one leaves out the days that are over', async () => {
    await w.movie(1, 'Out Already', '2026-06-08')
    await w.movie(2, 'Still To Come', '2026-06-09')
    await w.save('week', 'ann')
    await w.tickAt(W0 + 30 * HOUR)
    expect(w.raised.map((r) => r.title)).toEqual(['Next 7 days: Still To Come'])
  })

  it('beside the other kind it is a second message, never one per title', async () => {
    for (const id of [1, 2, 3, 4]) await w.movie(id, `Film ${String(id)}`, '2026-06-08')
    await w.save('week', 'ann')
    await w.save('tomorrow', 'ann')
    await w.tickAt(W0 + MIN)
    expect(w.raised.map((r) => r.title).toSorted()).toEqual([
      'Next 7 days: 4 releases',
      'Tomorrow (Mon, Jun 8): 4 releases',
    ])
  })
})

describe('a pass with several people', () => {
  const readsOf = async (people: readonly string[]) => {
    w.accounts = people.map((id) => account(id))
    w.phones = people.map((id) => ({ id: `${id}-phone`, owner: id }))
    for (const id of people) await w.save('tomorrow', id)
    w.reads.clear()
    await w.tickAt(W0 + MIN)
    expect(w.raised).toHaveLength(people.length)
    return Object.fromEntries(w.reads)
  }

  it('reads the follow list and the episodes once, however many people are due', async () => {
    const fill = async () => {
      await w.episodes(1, 'North Harbour', { '2x4': '2026-06-08' })
      await w.episodes(2, 'Late Ferry', { '1x1': '2026-06-08' })
    }
    await fill()
    const forOne = await readsOf(['ann'])
    w.close()
    w = await releaseWorld()
    await fill()
    expect(await readsOf(['ann', 'ben', 'cleo', 'dan'])).toEqual(forOne)
  })

  it('reads them again on the next pass', async () => {
    await w.movie(1, 'A Film', '2026-06-08')
    await w.movie(2, 'A Later Film', '2026-06-09')
    await w.save('tomorrow', 'ann')
    await w.tickAt(W0 + MIN)
    await w.movie(3, 'A New Film', '2026-06-09')
    await w.tickAt(W0 + DAY + MIN)
    expect(w.raised.at(-1)?.title).toBe('Tomorrow (Tue, Jun 9): A Later Film and A New Film')
  })
})

describe('what a person may not know', () => {
  it('a title hidden from them is not named and not counted, in their message only', async () => {
    await w.movie(1, 'Hidden Film', '2026-06-08')
    await w.movie(2, 'Open Film', '2026-06-08')
    await w.holds('m1', 'movie', 1)
    w.hidden = { ben: ['m1'] }
    await w.save('tomorrow', 'ann')
    await w.save('tomorrow', 'ben')
    await w.tickAt(W0 + MIN)
    const of = (phone: string) => w.raised.find((r) => JSON.stringify(r.recipients).includes(phone))
    expect(of('ann-phone')?.title).toBe('Tomorrow (Mon, Jun 8): Hidden Film and Open Film')
    expect(of('ben-phone')?.title).toBe('Tomorrow (Mon, Jun 8): Open Film')
    expect(JSON.stringify(of('ben-phone'))).not.toMatch(/Hidden|:1:/)
    expect(JSON.stringify(w.log.lines)).not.toContain('Film')
  })

  it('the centre is told what each message is about, and judges a title nobody follows any more', async () => {
    await w.movie(1, 'Hidden Film', '2026-06-08')
    await w.holds('m1', 'movie', 1)
    await w.save('tomorrow', 'ann')
    await w.tickAt(W0 + MIN)
    const ids = w.raised[0]?.subject?.ids ?? []
    expect(ids).toEqual(['follow:movie:1:tmdb-movie:1'])
    await w.follows.unfollow('tmdb-movie:1')
    w.hidden = { ben: ['m1'] }
    const audience = createAudienceProvider({
      store: {
        whoMaySeeAll: async (_ids, userIds) => userIds.filter((id) => id !== 'ann'),
        titleRuleFor: async (userId) => {
          if (userId === 'eve') throw new Error('unreadable')
          return (copies) => copies.every((row) => !(w.hidden[userId] ?? []).includes(row.id))
        },
      },
      follows: w.follows,
      logger: w.log,
    })
    const ask = async (asked: readonly string[], userIds: readonly string[]) =>
      (
        await audience.whoMaySee(
          Object.assign(
            { ids: [...asked], userIds: [...userIds] },
            {
              callerAddonId: 'pipeline-analytics',
            },
          ),
        )
      ).userIds
    expect(await ask(ids, ['ann', 'ben', 'eve'])).toEqual(['ann'])
    expect(await ask([...ids, 'folder:m:x'], ['ann', 'ben'])).toEqual([])
    await expect(ask(ids, ['eve'])).rejects.toThrow('unreadable')
  })

  it('a title they said they are never told about is left out', async () => {
    await w.movie(1, 'Stopped Film', '2026-06-08')
    await w.movie(2, 'Open Film', '2026-06-08')
    await w.save('tomorrow', 'ann')
    const { source } = w.made()
    const kinds = JSON.stringify(await source.listKinds({ ownerUserId: 'ann' }))
    const token = /"value":"([^"]+)","label":"Stopped Film/.exec(kinds)?.[1] ?? ''
    const saved = await source.saveRule({
      kindId: 'ready',
      id: 'me:ann',
      ownerUserId: 'ann',
      name: '',
      enabled: false,
      config: { exceptTitles: [token] },
    })
    expect(saved.status).toBe('saved')
    await w.tickAt(W0 + MIN)
    expect(w.raised.map((r) => r.title)).toEqual(['Tomorrow (Mon, Jun 8): Open Film'])
  })
})

describe('who gets one', () => {
  beforeEach(() => w.movie(1, 'A Film', '2026-06-08'))

  it('nobody without a chosen phone, and nobody for a rule that is off', async () => {
    await w.save('tomorrow', 'ann', { targetIds: [] })
    const id = await w.save('tomorrow', 'ben')
    await w.made().source.setRuleEnabled({ id, enabled: false })
    await w.tickAt(W0 + MIN)
    expect(w.raised).toEqual([])
    expect(w.said('targetIds')).toBe(1)
  })

  it.each([
    ['disabled', [account('ann', { disabled: true })], 'its owner is disabled'],
    ['deleted', [account('ben')], 'its owner no longer exists'],
  ])('nobody when the owner is %s', async (_what, accounts, why) => {
    await w.save('tomorrow', 'ann')
    w.accounts = accounts
    await w.tickAt(W0 + MIN)
    expect(w.raised).toEqual([])
    expect(w.said(why)).toBe(1)
  })

  it('a person whose access cannot be read stays owed, and gets it when it can', async () => {
    await w.save('tomorrow', 'ann')
    w.accounts = [member('ann')]
    w.beforeFeatures = () => {
      throw new Error('the catalog cannot be read')
    }
    await w.tickAt(W0 + MIN)
    expect(w.raised).toEqual([])
    w.beforeFeatures = () => undefined
    await w.tickAt(W0 + 10 * MIN)
    expect(w.raised).toHaveLength(1)
  })

  it('another person’s phone gets none when they may not use Media', async () => {
    await w.save('tomorrow', 'ann', { targetIds: ['ann-phone', 'ben-phone'] })
    w.accounts = [account('ann'), account('ben', { disabled: true })]
    await w.tickAt(W0 + MIN)
    expect(w.raised.map((r) => r.recipients)).toEqual([[{ kind: 'target', targetId: 'ann-phone' }]])
    expect(w.said('not-allowed')).toBe(1)
  })
})

describe('what cannot be read', () => {
  it.each([
    'beforeCalendar',
    'beforeRule',
  ] as const)('%s: the message stays owed, is not called empty, and leaves when it can be read', async (read) => {
    await w.movie(1, 'A Film', '2026-06-08')
    await w.save('tomorrow', 'ann')
    w[read] = () => {
      throw new Error('the store is down')
    }
    await w.tickAt(W0 + MIN)
    expect(w.raised).toEqual([])
    expect(w.said('not sent yet; it stays owed')).toBe(1)
    expect(w.said('nothing comes out')).toBe(0)
    w[read] = () => undefined
    await w.tickAt(W0 + 10 * MIN)
    expect(w.raised).toHaveLength(1)
  })
})

describe('the poster', () => {
  beforeEach(async () => {
    await w.movie(1, 'A Film', '2026-06-08')
    await w.holds('m1', 'movie', 1)
    w.loadPoster = async (id) => (id === 'm1' ? poster : null)
    await w.save('tomorrow', 'ann')
  })

  it('is on a message about one release, is filed once, and goes after a week', async () => {
    w.answer = () => ({ recipient: 0, status: 'failed', error: 'busy' })
    await w.tickAt(W0 + MIN)
    w.answer = () => QUEUED
    await w.tickAt(W0 + 10 * MIN)
    expect(w.raised.map((r) => r.media)).toEqual([
      [{ artifactId: 'art-1', mediaType: 'image' }],
      [{ artifactId: 'art-1', mediaType: 'image' }],
    ])
    expect([...w.kept.values()]).toEqual([['art-1']])
    await w.tickAt(W0 + RELEASE_POSTER_KEEP_MS + HOUR)
    expect([...w.kept.values()]).toEqual([[]])
  })

  it('is taken back when its reader may not see the title any more', async () => {
    await w.tickAt(W0 + MIN)
    w.hidden = { ann: ['m1'] }
    await w.tickAt(W0 + 2 * MIN)
    expect([...w.kept.values()]).toEqual([[]])
    expect(w.said('"why":"hidden"')).toBe(1)
  })

  it('is not on a message about two', async () => {
    await w.movie(2, 'B Film', '2026-06-08')
    await w.tickAt(W0 + MIN)
    expect(w.raised.map((r) => r.media)).toEqual([undefined])
  })

  it('is of the title the words are about, also when a later try is about another one', async () => {
    w.loadPoster = async () => poster
    w.answer = () => ({ recipient: 0, status: 'failed', error: 'busy' })
    await w.tickAt(W0 + MIN)
    await w.movie(1, 'A Film', '2026-07-01')
    await w.movie(2, 'Another Film', '2026-06-08')
    await w.holds('m2', 'movie', 2)
    w.answer = () => QUEUED
    await w.tickAt(W0 + 10 * MIN)
    expect(w.raised.map((r) => [r.title, r.media?.[0]?.artifactId])).toEqual([
      ['Tomorrow (Mon, Jun 8): A Film', 'art-1'],
      ['Tomorrow (Mon, Jun 8): Another Film', 'art-2'],
    ])
    expect([...w.kept.values()]).toEqual([['art-2']])
  })

  it('that fails, or that the centre refuses, costs the picture and not the message', async () => {
    w.loadPoster = async () => {
      throw new Error('no image')
    }
    await w.tickAt(W0 + MIN)
    expect(w.raised.map((r) => r.media)).toEqual([undefined])
    w.loadPoster = async () => poster
    await w.movie(1, 'A Film', '2026-06-09')
    w.answer = ({ media }) =>
      media === undefined
        ? QUEUED
        : { recipient: 0, status: 'refused', reason: 'media-not-readable' }
    await w.tickAt(W0 + DAY + MIN)
    expect(w.raised.slice(1).map((r) => r.media !== undefined)).toEqual([true, false])
    expect(w.said('goes without its poster')).toBe(1)
    expect(w.said('sent without its poster')).toBe(1)
  })

  it('that never comes is waited for only a moment', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    w.loadPoster = () => new Promise(() => undefined)
    const pass = w.tickAt(W0 + MIN)
    for (let i = 0; i < 200 && w.raised.length === 0; i += 1) {
      await vi.advanceTimersByTimeAsync(RELEASE_POSTER_WAIT_MS / 100)
      await new Promise((resolve) => setImmediate(resolve))
    }
    await pass
    expect(w.raised.map((r) => r.media)).toEqual([undefined])
    expect(w.said('too-slow')).toBe(1)
  })
})
