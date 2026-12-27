/** What changed in the dates of the followed titles: once a day at most, and only what is really new. */
import { NotificationRaiseInputSchema } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { releaseRecordKinds } from '../record-kinds.js'
import {
  account,
  MIN,
  QUEUED,
  type ReleaseWorld,
  releaseWorld,
  SUNDAY_EVENING as W0,
} from './release-world.js'

const HOUR = 60 * MIN
const DAY = 24 * HOUR
let w: ReleaseWorld

/** Two titles are followed and were read before the rule of ann is on. */
beforeEach(async () => {
  w = await releaseWorld()
  w.now = W0 - DAY
  await w.answers(1, 'North Harbour', {
    '1x1': '2024-01-01',
    '2x1': '2026-06-01',
    '2x5': '2026-06-29',
  })
  await w.answers(2, 'The Paper Lantern', '2027-05-02')
  await w.tickAt(W0 - DAY)
  await w.save('news', 'ann')
})
afterEach(() => w.close())

/** The catalogue answers at noon of the day whose evening is `W0 + day`, and the pass sees it. */
async function noon(day: number, change: () => Promise<void>): Promise<void> {
  w.now = W0 + day * DAY - 7 * HOUR
  await change()
  await w.tickAt(w.now + MIN)
}
const evening = (day: number) => w.tickAt(W0 + day * DAY + MIN)
const bodies = () => w.raised.map((r) => r.body)
const series = (dates: Readonly<Record<string, string | null>>) =>
  w.answers(1, 'North Harbour', {
    '1x1': '2024-01-01',
    '2x1': '2026-06-01',
    '2x5': '2026-06-29',
    ...dates,
  })

describe('one message', () => {
  it('is kept in front only as long as its rule says (planning#1636)', async () => {
    await noon(0, () => series({ '3x1': '2027-03-14' }))
    await evening(0)
    await w.save('news', 'ann', { delivery: { keepInFrontMin: 2 } })
    await noon(1, () => series({ '3x1': '2027-03-21' }))
    await evening(1)
    expect(w.raised.map((r) => r.keepInFront)).toEqual([undefined, { minutes: 2 }])
  })

  it('groups the changes of a day, names them, and leaves once at the hour', async () => {
    await noon(0, async () => {
      await series({ '3x1': '2027-03-14', '3x2': '2027-03-21' })
      await w.answers(2, 'The Paper Lantern', '2027-05-09')
    })
    expect(w.raised).toEqual([])
    await evening(0)
    await w.tickAt(W0 + 2 * MIN)
    expect(w.raised).toHaveLength(1)
    const [sent] = w.raised
    expect(NotificationRaiseInputSchema.safeParse(sent).error).toBeUndefined()
    expect(sent).toMatchObject({
      title: 'News: North Harbour and The Paper Lantern',
      body: [
        'North Harbour · Season 3 comes on Sunday, March 14, 2027',
        'The Paper Lantern · moved from May 2, 2027 to May 9, 2027',
      ].join('\n'),
      translations: {
        it: {
          title: 'Novità: North Harbour e The Paper Lantern',
          body: [
            'North Harbour · La stagione 3 esce domenica 14 marzo 2027',
            'The Paper Lantern · nuova data 9 maggio 2027 (prima 2 maggio 2027)',
          ].join('\n'),
        },
      },
      open: { app: 'media', target: 'home:media' },
      subject: { ids: ['follow:series:1:tmdb:1', 'follow:movie:2:tmdb-movie:2'] },
    })
    await evening(1)
    expect(w.raised).toHaveLength(1)
    expect(w.said('no date changed')).toBe(1)
  })

  it('the two dates of a movie are told apart', async () => {
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-02', { cinema: '2027-01-10' }))
    await evening(0)
    await noon(1, () => w.answers(2, 'The Paper Lantern', '2027-05-09', { cinema: '2027-01-17' }))
    await evening(1)
    expect(bodies()).toEqual([
      'The Paper Lantern · in cinemas on Sunday, January 10, 2027',
      [
        'The Paper Lantern · moved from May 2, 2027 to May 9, 2027',
        'The Paper Lantern · in cinemas: moved from January 10, 2027 to January 17, 2027',
      ].join('\n'),
    ])
  })

  it('a date that moved twice is told once, and one that came back is not news', async () => {
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    await w.tickAt(w.now + HOUR)
    await w.answers(2, 'The Paper Lantern', '2027-06-01')
    await w.tickAt(w.now + MIN)
    await evening(0)
    expect(bodies()).toEqual(['The Paper Lantern · moved from May 2, 2027 to June 1, 2027'])
    await noon(1, () => w.answers(2, 'The Paper Lantern', '2027-07-01'))
    await w.tickAt(w.now + HOUR)
    await w.answers(2, 'The Paper Lantern', '2027-06-01')
    await w.tickAt(w.now + MIN)
    await evening(1)
    expect(w.raised).toHaveLength(1)
  })

  it('a new season without a date is announced; its date is told when it comes', async () => {
    await noon(0, () => series({ '3x1': null }))
    await evening(0)
    await noon(1, () => series({ '3x1': '2026-09-05' }))
    await evening(1)
    expect(bodies()).toEqual([
      'North Harbour · Season 3 is announced',
      'North Harbour · Season 3 comes on Saturday, September 5',
    ])
  })

  it('a season announced by an episode that turns out not to be its first', async () => {
    await noon(0, async () => {
      await series({ '3x2': '2027-03-21' })
      await w.tickAt(w.now)
      w.now += MIN
      await series({ '3x1': null, '3x2': '2027-03-21' })
      await w.tickAt(w.now)
      w.now += MIN
      await series({ '3x1': null, '3x2': '2027-03-28' })
    })
    await evening(0)
    expect(bodies()).toEqual(['North Harbour · Season 3 is announced'])
  })

  it('a line that cannot be written is left out, and blocks no other', async () => {
    await noon(0, () => series({ '3x1': '2027-03-14' }))
    const rows = w.records.kind(releaseRecordKinds['release-dates'])
    const row = await rows.get('movie:2')
    if (row === null) throw new Error('the movie was not followed')
    const odd = { season: null, episode: null, opens: true, announced: true, from: null }
    const changes = [{ ...odd, to: '2027-05-09', at: w.now }]
    await rows.put({ id: row.id, at: w.now, data: { ...row.data, changes } })
    await evening(0)
    expect(bodies()).toEqual(['North Harbour · Season 3 comes on Sunday, March 14, 2027'])
    expect(w.said('cannot be written')).toBe(1)
    expect(JSON.stringify(w.log.lines)).not.toMatch(/Lantern/)
  })

  it('episodes that move are one line; a first date inside a running season is not news', async () => {
    await noon(0, () => series({ '2x5': '2026-07-06', '2x6': '2026-07-13' }))
    await evening(0)
    await noon(1, () => series({ '2x5': '2026-07-13', '2x6': '2026-07-20' }))
    await evening(1)
    expect(bodies()).toEqual([
      'North Harbour · Season 2, episode 5 moved from June 29 to July 6',
      'North Harbour · Season 2, 2 episodes moved, the first from July 6 to July 13',
    ])
  })

  it('an old season or a past day the catalogue corrects is not news', async () => {
    await noon(0, () => series({ '1x1': '2024-01-08', '0x1': '2026-08-01' }))
    await evening(0)
    expect(w.raised).toEqual([])
  })
})

describe('what each phone was told', () => {
  let got: string[]
  let down: readonly string[]
  /** Ann has two phones; those of `down` cannot take anything. */
  beforeEach(async () => {
    got = []
    down = []
    w.phones = [
      { id: 'ann-phone', owner: 'ann' },
      { id: 'ann-tablet', owner: 'ann' },
    ]
    w.answer = ({ recipients, body }) => {
      const [to] = recipients
      const id = to?.kind === 'target' ? to.targetId : ''
      if (down.includes(id)) return { recipient: 0, status: 'failed', error: 'busy' }
      got.push(`${id}: ${body}`)
      return QUEUED
    }
  })

  const MOVED = 'The Paper Lantern · moved from May 2, 2027 to May 9, 2027'
  const SEASON = 'North Harbour · Season 3 comes on Sunday, March 14, 2027'

  it('a phone that fails for days gets all it missed, once, and the other nothing twice', async () => {
    await w.save('news', 'ann', { targetIds: ['ann-phone', 'ann-tablet'] })
    down = ['ann-tablet']
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    await evening(0)
    await evening(1)
    expect(got).toEqual([`ann-phone: ${MOVED}`])
    await noon(2, () => series({ '3x1': '2027-03-14' }))
    await evening(2)
    expect(got).toEqual([`ann-phone: ${MOVED}`, `ann-phone: ${SEASON}`])
    const { source } = w.made()
    const sentAt = async () => {
      const { rules } = await source.listRules({ ownerUserId: 'ann' })
      return rules.find(({ kindId }) => kindId === 'release-news')?.lastSentAt
    }
    const last = await sentAt()
    expect(last).toBe(w.now)
    await evening(3)
    expect(await sentAt()).toBe(last)
    down = []
    await evening(4)
    await w.tickAt(w.now + 2 * MIN)
    await evening(5)
    expect(got.slice(2)).toEqual([`ann-tablet: ${SEASON}\n${MOVED}`])
  })

  it('a phone the rule has no time for is told once too', async () => {
    const rows = w.records.kind(releaseRecordKinds['release-rules'])
    const row = await rows.get('release-news:ann')
    if (row === null) throw new Error('no rule')
    const { newsUntil: _none, ...data } = row.data
    await rows.put({ id: row.id, data })
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    await evening(0)
    await evening(1)
    expect(got).toEqual([`ann-phone: ${MOVED}`])
  })

  it('a rule stored before keeps up to when each phone was told', async () => {
    const rows = w.records.kind(releaseRecordKinds['release-rules'])
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    const row = await rows.get('release-news:ann')
    if (row === null) throw new Error('no rule')
    // By its stored name: renamed, every phone would be told again what it knows.
    const stored = JSON.stringify({ ...row.data, newsUntil: { 'ann-phone': W0 - MIN } })
    await rows.put({ id: row.id, data: JSON.parse(stored) })
    w.made()
    await evening(0)
    expect(got).toEqual([])
    await noon(1, () => w.answers(2, 'The Paper Lantern', '2027-05-10'))
    await evening(1)
    expect(got).toHaveLength(1)
  })

  it('what is new between a send whose answer was lost and its retry is told the next day', async () => {
    const taken = new Set<string>()
    w.answer = ({ occurrenceKey, body }) => {
      if (taken.has(occurrenceKey)) return { recipient: 0, status: 'duplicate', deliveryId: 'd' }
      taken.add(occurrenceKey)
      got.push(body)
      if (taken.size === 1) throw new Error('the hub went down')
      return QUEUED
    }
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    await evening(0)
    await series({ '3x1': '2027-03-14' })
    w.made()
    await w.tickAt(W0 + 10 * MIN)
    await evening(1)
    await evening(2)
    expect(got).toEqual([MOVED, SEASON])
  })

  it('a phone chosen later is told what changes from then on', async () => {
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    await w.save('news', 'ann', { targetIds: ['ann-phone', 'ann-tablet'] })
    await evening(0)
    expect(got).toEqual([`ann-phone: ${MOVED}`])
    await noon(1, () => w.answers(2, 'The Paper Lantern', '2027-05-16'))
    await evening(1)
    expect(got).toHaveLength(3)
  })

  it('what changed before a day the hub was off is told on the next one', async () => {
    await w.save('news', 'ann', { days: [0] })
    await noon(5, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    w.made()
    await w.tickAt(W0 + 9 * DAY)
    expect(got).toEqual([])
    await evening(14)
    expect(got).toEqual([`ann-phone: ${MOVED}`])
    await evening(21)
    expect(got).toHaveLength(1)
  })

  it('what could not be sent until it was too late is told on the next day', async () => {
    await w.save('news', 'ann', { days: [0] })
    await noon(5, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    down = ['ann-phone']
    await evening(7)
    await w.tickAt(W0 + 7 * DAY + 37 * HOUR)
    expect(w.said('given up')).toBe(1)
    down = []
    await evening(14)
    expect(got).toEqual([`ann-phone: ${MOVED}`])
  })
})

describe('a baseline', () => {
  it('what changed before the rule was switched on is not told', async () => {
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    await w.save('news', 'ben')
    await evening(0)
    expect(w.raised.map((r) => r.recipients)).toEqual([[{ kind: 'target', targetId: 'ann-phone' }]])
  })

  it('another hour forgets nothing', async () => {
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    await w.save('news', 'ann', { hour: 20 })
    await w.tickAt(W0 + HOUR + MIN)
    expect(w.raised).toHaveLength(1)
  })

  it('a title followed now, or followed again, sends nothing', async () => {
    await noon(0, async () => {
      await w.answers(3, 'Late Ferry', { '1x1': '2026-08-01' })
      await w.answers(2, 'The Paper Lantern', '2027-05-09', { createdAt: w.now })
    })
    await evening(0)
    expect(w.raised).toEqual([])
    await noon(1, () => w.answers(3, 'Late Ferry', { '1x1': '2026-08-08' }))
    await evening(1)
    expect(bodies()).toEqual(['Late Ferry · Season 1 moved from August 1 to August 8'])
  })

  it('a hub that restarts goes on from what it stored', async () => {
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    w.made()
    await evening(0)
    expect(w.raised).toHaveLength(1)
  })
})

describe('a date that disappears', () => {
  it('is told after a second answer without it', async () => {
    await noon(0, () => w.answers(2, 'The Paper Lantern', null))
    await evening(0)
    expect(w.raised).toEqual([])
    await noon(1, () => w.answers(2, 'The Paper Lantern', null))
    await evening(1)
    expect(bodies()).toEqual(['The Paper Lantern · has no date any more (it was May 2, 2027)'])
  })

  it('and comes back before it was told is nothing, or a move', async () => {
    await w.save('news', 'ann', { days: [0] })
    const lost = async (day: number, then: () => Promise<void>) => {
      const without = () =>
        w.answers(1, 'North Harbour', { '1x1': '2024-01-01', '2x1': '2026-06-01' })
      await noon(day, without)
      await noon(day + 1, without)
      await noon(day + 2, then)
    }
    await lost(1, () => series({ '2x5': '2026-06-29' }))
    await evening(7)
    expect(w.raised).toEqual([])
    await lost(8, () => series({ '2x5': '2026-07-06' }))
    await evening(14)
    expect(bodies()).toEqual(['North Harbour · Season 2, episode 5 moved from June 29 to July 6'])
  })

  it('and comes back after it was told is told again', async () => {
    const without = () =>
      w.answers(1, 'North Harbour', { '1x1': '2024-01-01', '2x1': '2026-06-01' })
    await noon(0, without)
    await noon(1, without)
    await evening(1)
    await noon(2, () => series({ '2x5': '2026-06-29' }))
    await evening(2)
    expect(bodies()).toEqual([
      'North Harbour · Season 2, episode 5 has no date any more (it was June 29)',
      'North Harbour · Season 2, episode 5 comes on Monday, June 29',
    ])
  })

  it('and is back at the next answer was never gone', async () => {
    await noon(0, () => w.answers(2, 'The Paper Lantern', null))
    await noon(1, () => w.answers(2, 'The Paper Lantern', '2027-05-02'))
    await noon(2, () => w.answers(2, 'The Paper Lantern', null))
    await evening(2)
    expect(w.raised).toEqual([])
  })

  it('the same answer looked at twice confirms nothing', async () => {
    await noon(0, () => w.answers(2, 'The Paper Lantern', null))
    w.made()
    await w.tickAt(w.now + HOUR)
    await evening(0)
    await evening(1)
    expect(w.raised).toEqual([])
  })
})

describe('what is kept back', () => {
  it('a title that is hidden, stopped, or of a season that is not wanted', async () => {
    await w.holds('film', 'movie', 2)
    w.hidden = { ann: ['film'] }
    await noon(0, async () => {
      await w.answers(2, 'The Paper Lantern', '2027-05-09')
      await w.answers(
        1,
        'North Harbour',
        { '1x1': '2026-12-01', '2x1': '2026-06-01' },
        { fromSeason: 2 },
      )
    })
    await evening(0)
    expect(w.raised).toEqual([])
    expect(JSON.stringify(w.log.lines)).not.toMatch(/Lantern|Harbour/)
  })

  it('dates that cannot be compared are not "no news": the message stays owed', async () => {
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    w.beforeDates = () => {
      throw new Error('the store is down')
    }
    await evening(0)
    expect(w.raised).toEqual([])
    expect(w.said('no date changed')).toBe(0)
    w.beforeDates = () => undefined
    await w.tickAt(W0 + 10 * MIN)
    expect(w.raised).toHaveLength(1)
  })

  it('a day nobody could be told is told with the next', async () => {
    w.accounts = [account('ann', { isAdmin: false })]
    await noon(0, () => w.answers(2, 'The Paper Lantern', '2027-05-09'))
    await evening(0)
    expect(w.raised).toEqual([])
    w.accounts = [account('ann')]
    await evening(1)
    expect(bodies()).toEqual(['The Paper Lantern · moved from May 2, 2027 to May 9, 2027'])
  })
})
