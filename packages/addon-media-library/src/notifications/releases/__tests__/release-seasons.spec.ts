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

  it('a date that moves after the announcement reaches the news', async () => {
    await w.save('news', 'ann')
    await noon(0, () => reads([]))
    await noon(1, () => reads([], { ...AIRED, '2x1': '2027-03-14' }))
    await evening(1)
    await noon(2, () => reads([], { ...AIRED, '2x1': '2027-04-01' }))
    await evening(2)
    expect(said().filter((line) => line.startsWith('News'))).toHaveLength(1)
    expect(said().at(-1)).toContain('April 1')
  })

  it('a date that leaves after the announcement reaches the news', async () => {
    await w.save('news', 'ann')
    await noon(0, () => reads([]))
    await noon(1, () => reads([], { ...AIRED, '2x1': '2027-03-14' }))
    await evening(1)
    for (const day of [2, 3]) await noon(day, () => reads([], { ...AIRED, '2x1': null }))
    await evening(3)
    expect(said().filter((line) => line.startsWith('News'))).toHaveLength(1)
  })

  it('the news give a date to a person whose announcement had none', async () => {
    await w.save('dated', 'ann', { targetIds: [] })
    await w.save('news', 'ann')
    await noon(0, () => reads([]))
    await noon(1, () => reads([{ season: 2, date: null }]))
    await evening(1)
    await noon(2, () => reads([], { ...AIRED, '2x1': '2027-03-14' }))
    await evening(2)
    expect(said().filter((line) => line.startsWith('News'))).toHaveLength(1)
  })

  it('numbered another way, takes its date from its own source and never from the catalogue', async () => {
    const elsewhere = (date: string | null) =>
      w.answers(
        1,
        NAME,
        { ...AIRED, '3x1': '2027-09-09' },
        {
          announced: [{ season: 3, date }],
          numberedElsewhere: true,
        },
      )
    await noon(0, () => elsewhere(null))
    await noon(1, () => elsewhere(null))
    await evening(1)
    expect(said()).toEqual([])
    await noon(2, () => elsewhere('2027-03-14'))
    await evening(2)
    expect(said()).toEqual(['Season 3 has a date | North Harbour · from March 14, 2027'])
  })

  it('switched off and on again, sends nothing of the time it was off', async () => {
    await noon(0, () => reads([]))
    await noon(1, () => reads([{ season: 2, date: null }]))
    await evening(1)
    await w.save('announced', 'ann', { targetIds: [] })
    await noon(2, () =>
      reads([
        { season: 2, date: null },
        { season: 3, date: null },
      ]),
    )
    await w.save('announced', 'ann')
    await evening(2)
    expect(said()).toHaveLength(1)
  })

  it('a phone added to a live notice gets nothing old', async () => {
    await noon(0, () => reads([]))
    await noon(1, () => reads([{ season: 2, date: null }]))
    await evening(1)
    await w.save('announced', 'ann', { targetIds: ['ann-phone', 'ben-phone'] })
    await evening(2)
    expect(said()).toHaveLength(1)
  })

  const dated = (date: string | null): Promise<void> => reads([{ season: 2, date }])

  it('says once that the day of an announced season moved, and once that it was withdrawn', async () => {
    await noon(0, () => reads([]))
    await noon(1, () => dated('2027-03-14'))
    await evening(1)
    for (const day of [2, 3]) {
      await noon(day, () => dated('2027-04-01'))
      await evening(day)
    }
    for (const day of [4, 5, 6]) {
      await noon(day, () => dated(null))
      await evening(day)
    }
    expect(said().slice(1)).toEqual([
      'Season 2 has a new date | North Harbour · now from April 1, 2027',
      'Season 2: date withdrawn | North Harbour · no date any more',
    ])
  })

  it('says nothing of a day that one answer lacks', async () => {
    await noon(0, () => reads([]))
    await noon(1, () => dated('2027-03-14'))
    await evening(1)
    await noon(2, () => dated(null))
    await evening(2)
    await noon(3, () => dated('2027-03-14'))
    await evening(3)
    expect(said()).toHaveLength(1)
  })

  it('says a moved day of a series numbered another way', async () => {
    const elsewhere = (date: string) =>
      w.answers(1, NAME, AIRED, { announced: [{ season: 3, date }], numberedElsewhere: true })
    await noon(0, () => w.answers(1, NAME, AIRED, { announced: [], numberedElsewhere: true }))
    await noon(1, () => elsewhere('2027-03-14'))
    await evening(1)
    await noon(2, () => elsewhere('2027-04-01'))
    await evening(2)
    expect(said().at(-1)).toBe('Season 3 has a new date | North Harbour · now from April 1, 2027')
  })

  it('says a first episode on another day than the season had', async () => {
    await w.save('announced', 'ann', { targetIds: [] })
    await noon(0, () => reads([]))
    await noon(1, () => dated('2027-03-14'))
    await noon(2, () => reads([], { ...AIRED, '2x1': '2027-03-21' }))
    await evening(2)
    expect(said()).toEqual(['Season 2 has a new date | North Harbour · now from March 21, 2027'])
  })

  it('compares no day of one numbering with a day of the other', async () => {
    await noon(0, () => reads([]))
    await noon(1, () => dated('2027-03-14'))
    await evening(1)
    await noon(2, () =>
      w.answers(1, NAME, AIRED, {
        announced: [{ season: 2, date: '2027-05-05' }],
        numberedElsewhere: true,
      }),
    )
    await evening(2)
    expect(said()).toHaveLength(1)
  })

  it('read in the other numbering for a day, says nothing again when it is back', async () => {
    const dated = (): Promise<void> => reads([{ season: 2, date: '2027-03-14' }])
    await noon(0, () => reads([]))
    await noon(1, dated)
    await evening(1)
    await noon(2, () => w.answers(1, NAME, AIRED, { announced: [], numberedElsewhere: true }))
    await evening(2)
    await noon(3, () =>
      w.answers(1, NAME, AIRED, {
        announced: [{ season: 2, date: null }],
        numberedElsewhere: true,
      }),
    )
    await evening(3)
    await noon(4, dated)
    await evening(4)
    expect(said()).toEqual(['Season 2 announced | North Harbour · from March 14, 2027'])
  })

  it('the news do not repeat a season announced with a day whose first episode has none', async () => {
    await w.save('news', 'ann')
    await noon(0, () => reads([]))
    await noon(1, () => reads([{ season: 2, date: '2027-03-14' }], { ...AIRED, '2x1': null }))
    await evening(1)
    expect(said()).toEqual(['Season 2 announced | North Harbour · from March 14, 2027'])
  })
})
