/** The two notices of a followed series: a season was announced, and it got a date (planning#1784). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MIN, releaseWorld, type ReleaseWorld, SUNDAY_EVENING } from './release-world.js'

const DAY = 24 * 60 * MIN
const W0 = SUNDAY_EVENING
const NAME = 'North Harbour'
const AIRED = { '1x1': '2026-01-01' }

let w: ReleaseWorld
beforeEach(async () => {
  w = await releaseWorld()
  await w.save('announced', 'ann')
  await w.save('dated', 'ann')
})
afterEach(() => w.close())

async function noon(day: number, change: () => Promise<void>): Promise<void> {
  w.now = W0 + day * DAY - 7 * 60 * MIN
  await change()
  await w.tickAt(w.now)
}
const evening = (day: number): Promise<void> => w.tickAt(W0 + day * DAY + MIN)
const said = (): readonly string[] => w.raised.map((r) => `${r.title} | ${r.body}`)
const reads = (
  announced: readonly { season: number; date: string | null }[] | null,
  dates: Readonly<Record<string, string | null>> = AIRED,
): Promise<void> => w.answers(1, NAME, dates, { announced })

describe('a followed series', () => {
  it('says once that a season is announced, and once that it got a date', async () => {
    await noon(0, () => reads([]))
    await evening(0)
    await noon(1, () => reads([{ season: 2, date: null }]))
    await evening(1)
    await noon(2, () => reads([{ season: 2, date: null }]))
    await evening(2)
    await noon(3, () => reads([], { ...AIRED, '2x1': '2027-03-14' }))
    await evening(3)
    await noon(4, () => reads([], { ...AIRED, '2x1': '2027-03-14' }))
    await evening(4)
    expect(said()).toEqual([
      'Season 2 announced | North Harbour · date not known yet',
      'Season 2 has a date | North Harbour · from March 14, 2027',
    ])
    expect(w.raised[0]?.translations?.['it']).toEqual({
      title: 'Annunciata la stagione 2',
      body: 'North Harbour · data non ancora nota',
    })
    expect(w.raised[0]).toMatchObject({ subject: { ids: ['follow:series:1:tmdb:1'] } })
  })

  it('says the year or the date when they are known already at the announcement', async () => {
    await noon(0, () => reads([]))
    await noon(1, () => reads([{ season: 2, date: '2027' }]))
    await evening(1)
    expect(said()).toEqual(['Season 2 announced | North Harbour · expected in 2027'])
  })

  it('says nothing of what was known at the first read of the seasons', async () => {
    await noon(0, () => reads(null))
    await evening(0)
    await noon(1, () => reads([{ season: 2, date: null }]))
    await evening(1)
    await noon(2, () => reads([{ season: 2, date: null }]))
    await evening(2)
    expect(said()).toEqual([])
  })

  it('a season that leaves the list and comes back is not announced again', async () => {
    await noon(0, () => reads([]))
    await noon(1, () => reads([{ season: 2, date: null }]))
    await evening(1)
    await noon(2, () => reads([]))
    await noon(3, () => reads([{ season: 2, date: null }]))
    await evening(3)
    expect(said()).toHaveLength(1)
  })

  it('each notice can be switched off', async () => {
    await w.save('dated', 'ann', { targetIds: [] })
    await noon(0, () => reads([{ season: 2, date: null }]))
    await noon(1, () => reads([], { ...AIRED, '2x1': '2027-03-14' }))
    await evening(1)
    expect(said()).toEqual([])
  })

  it('is not told a second time by the news of the releases', async () => {
    await w.save('news', 'ann')
    await noon(0, () => reads([]))
    await noon(1, () => reads([], { ...AIRED, '2x1': '2027-03-14' }))
    await evening(1)
    expect(said()).toEqual(['Season 2 announced | North Harbour · from March 14, 2027'])
  })

  it('is still told by the news to a person who has only those', async () => {
    await w.save('news', 'ben')
    await noon(0, () => reads([]))
    await noon(1, () => reads([], { ...AIRED, '2x1': '2027-03-14' }))
    await evening(1)
    expect(said().filter((line) => line.startsWith('News'))).toHaveLength(1)
  })
})
