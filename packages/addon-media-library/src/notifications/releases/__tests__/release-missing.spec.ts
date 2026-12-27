/** What is out since some days and has no file: each release once, when the days are over. */
import { NotificationRaiseInputSchema } from '@dominevo/types'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { TitlesBlock } from '../../../library-problems.js'
import {
  MIN,
  QUEUED,
  type ReleaseWorld,
  releaseWorld,
  SUNDAY_EVENING as W0,
} from './release-world.js'

const DAY = 24 * 60 * MIN
/** Sunday 7 June: with three days, what came out on 4 June is due this evening. */
let w: ReleaseWorld

beforeEach(async () => {
  w = await releaseWorld()
})
afterEach(() => w.close())

const evening = (day: number) => w.tickAt(W0 + day * DAY + MIN)
const bodies = () => w.raised.map((r) => r.body)
const HARBOUR = 'North Harbour · Season 2 · episode 1 · out since June 5'

it('tells each release once, on the evening its days are over', async () => {
  await w.answers(1, 'North Harbour', {
    '1x9': '2026-06-02',
    '2x1': '2026-06-05',
    '2x2': '2026-06-06',
  })
  await w.answers(2, 'The Paper Lantern', '2026-06-05')
  await w.save('missing', 'ann')
  await evening(0)
  expect(w.raised).toEqual([])
  await evening(1)
  await w.tickAt(W0 + DAY + 5 * MIN)
  await evening(2)
  await evening(3)
  const [sent] = w.raised
  expect(NotificationRaiseInputSchema.safeParse(sent).error).toBeUndefined()
  expect(sent).toMatchObject({
    title: 'Still missing: North Harbour and The Paper Lantern',
    body: `${HARBOUR}\nThe Paper Lantern · Movie · out since June 5`,
    translations: {
      it: { title: 'Mancano ancora: North Harbour e The Paper Lantern' },
    },
    subject: { ids: ['follow:series:1:tmdb:1', 'follow:movie:2:tmdb-movie:2'] },
  })
  expect(bodies().slice(1)).toEqual(['North Harbour · Season 2 · episode 2 · out since June 6'])
})

it('leaves out what any copy has, what a person stopped, and what the library numbers another way', async () => {
  await w.answers(1, 'North Harbour', { '1x1': '2024-01-01', '2x1': '2026-06-05' })
  await w.answers(2, 'The Paper Lantern', '2026-06-05')
  await w.answers(3, 'Salt Roads', { '1x1': '2026-06-05', '1x2': '2026-06-05' })
  await w.answers(4, 'Glass Orchard', { '1x1': '2026-06-05', '1x2': '2026-06-05' })
  await w.files('harbour', 1, ['1x1'], 1)
  await w.files('harbour-4k', 1, ['2x1'], 1)
  await w.files('lantern', 2, null, 1)
  await w.files('roads', 3, ['7x77'], 1)
  await w.files('orchard', 4, ['1x1'], 1)
  await w.answers(5, 'Stopped Film', '2026-06-05')
  const { source } = w.made()
  const kinds = JSON.stringify(await source.listKinds({ ownerUserId: 'ann' }))
  const token = /"value":"([^"]+)","label":"Stopped Film/.exec(kinds)?.[1] ?? ''
  const never = { enabled: false, config: { exceptTitles: [token] } }
  const mine = { kindId: 'ready', id: 'me:ann', ownerUserId: 'ann', name: '' }
  expect(await source.saveRule({ ...mine, ...never })).toMatchObject({ status: 'saved' })
  await w.save('missing', 'ann')
  await evening(1)
  expect(bodies()).toEqual(['Glass Orchard · Season 1 · episode 2 · out since June 5'])
})

it('a movie that is only in cinemas is not missing', async () => {
  await w.answers(1, 'The Paper Lantern', null, { cinema: '2026-06-05' })
  await w.answers(2, 'Glass Orchard', '2026-06-05', { cinema: '2026-03-01' })
  await w.save('missing', 'ann')
  await evening(1)
  expect(bodies()).toEqual(['Glass Orchard · Movie · out since June 5'])
})

it('a movie whose home date is learned after its day is told once, so many days after that', async () => {
  const day = (count: number) => (w.now = W0 + count * DAY - 7 * 60 * MIN)
  day(0)
  await w.answers(1, 'The Paper Lantern', null, { cinema: '2026-03-01' })
  await w.answers(2, 'Old Film', '2020-01-01')
  await w.save('missing', 'ann')
  await w.save('news', 'ben')
  for (const at of [0, 1, 2, 3, 4]) await evening(at)
  expect(w.raised).toEqual([])
  day(5)
  await w.answers(1, 'The Paper Lantern', '2026-06-08', { cinema: '2026-03-01' })
  for (const at of [5, 6, 7]) await evening(at)
  expect(bodies()).toEqual(['The Paper Lantern · out since June 8'])
  for (const at of [8, 9, 10, 11, 12]) await evening(at)
  expect(bodies().slice(1)).toEqual(['The Paper Lantern · Movie · out since June 8'])
})

it('several episodes of a title are one line, over its days', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05', '2x2': '2026-06-06' })
  await w.save('missing', 'ann')
  await evening(2)
  expect(bodies()).toEqual([
    'North Harbour, 2 episodes · Season 2 · episodes 1–2 · out since June 5',
  ])
})

it('what the owner may not see is not named', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05' })
  await w.holds('harbour', 'series', 1)
  w.hidden = { ann: ['harbour'] }
  await w.save('missing', 'ann')
  await w.save('missing', 'ben')
  await evening(1)
  expect(bodies()).toEqual([HARBOUR])
  expect(JSON.stringify(w.raised[0]?.recipients)).toContain('ben-phone')
})

it('waits as many days as chosen, and a change of them tells nothing twice', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-07', '2x2': '2026-06-09' })
  await w.save('missing', 'ann', { missingDays: '1' })
  await evening(0)
  expect(w.raised).toEqual([])
  await evening(3)
  expect(bodies()).toEqual([
    'North Harbour, 2 episodes · Season 2 · episodes 1–2 · out since June 7',
  ])
  await w.save('missing', 'ann', { missingDays: '7' })
  for (const day of [4, 5, 6, 7, 8, 9, 10]) await evening(day)
  expect(w.raised).toHaveLength(1)
})

it('a phone that failed, and a hub that was off, are told later', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05' })
  w.phones = [
    { id: 'ann-phone', owner: 'ann' },
    { id: 'ann-tablet', owner: 'ann' },
  ]
  await w.save('missing', 'ann', { targetIds: ['ann-phone', 'ann-tablet'] })
  w.answer = ({ recipients }) =>
    JSON.stringify(recipients).includes('tablet')
      ? { recipient: 0, status: 'refused', reason: 'unknown-target' }
      : QUEUED
  await evening(1)
  w.answer = () => QUEUED
  w.made()
  const before = w.raised.length
  await evening(6)
  expect(w.raised.slice(before).map((r) => [r.body, JSON.stringify(r.recipients)])).toEqual([
    [HARBOUR, expect.stringContaining('ann-tablet')],
  ])
})

it('after quiet evenings, what is followed today and came out long ago is not announced', async () => {
  await w.save('missing', 'ann')
  for (const day of [1, 2, 3, 4, 5, 6, 7, 8, 9]) await evening(day)
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-06' })
  await w.answers(2, 'The Paper Lantern', '2026-06-14')
  await evening(10)
  expect(bodies()).toEqual(['The Paper Lantern · Movie · out since June 14'])
})

const blocked = (why: TitlesBlock['why'] = 'unreadable') => {
  w.health = () => ({ titlesBlock: { root: '/films', why } })
}
const GONE = 'The folder /films cannot be read'
/** An evening, and the look some minutes later. */
const lookedTwice = async (day: number) => {
  await evening(day)
  await w.tickAt(W0 + day * DAY + 7 * MIN)
}
const summaryOf = async (id: string) => {
  const { rules } = await w.made().source.listRules({ ownerUserId: 'ann' })
  return rules.find((rule) => rule.id === id)?.summary
}

it('while a folder cannot be read that is told once a week, and nothing is lost', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05' })
  const id = await w.save('missing', 'ann')
  blocked()
  await evening(1)
  expect(w.raised).toEqual([])
  await w.tickAt(W0 + DAY + 7 * MIN)
  expect(w.raised[0]).toMatchObject({
    title: 'What is missing cannot be checked',
    body: GONE,
    translations: { it: { body: 'La cartella /films non si legge' } },
  })
  expect(NotificationRaiseInputSchema.safeParse(w.raised[0]).error).toBeUndefined()
  expect(await summaryOf(id)).toBe(
    `Every day at 19:00. Could not be checked the last time: ${GONE}`,
  )
  for (const day of [2, 3, 4, 5, 6, 7]) await lookedTwice(day)
  expect(bodies()).toEqual([GONE])
  await lookedTwice(8)
  expect(bodies()).toEqual([GONE, GONE])
  w.health = () => ({})
  await evening(9)
  expect(bodies().slice(2)).toEqual([HARBOUR])
  expect(await summaryOf(id)).toBe('Every day at 19:00')
})

it('a rule that is switched on again says nothing of what was before, and tells it anew', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05', '2x2': '2026-06-07' })
  const id = await w.save('missing', 'ann')
  blocked('unwalked')
  await lookedTwice(1)
  const { source } = w.made()
  await source.setRuleEnabled({ id, enabled: false })
  await source.setRuleEnabled({ id, enabled: true })
  expect(await summaryOf(id)).toBe('Every day at 19:00')
  await lookedTwice(3)
  const line = 'The last scan could not read all of the folder /films'
  expect(bodies()).toEqual([line, line])
})

it('a scan that failed as a whole is said without a folder', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05' })
  await w.save('missing', 'ann')
  w.health = () => ({ titlesBlock: { root: null, why: 'failed' } })
  await lookedTwice(1)
  expect(bodies()).toEqual(['The last scan of the library failed'])
})

it.each([
  ['unwalked', '/films', 'The last scan could not read all of the folder /films'],
  ['seriesUnread', null, 'The last scan could not read the list of the series from their source'],
  ['titlesUnnamed', null, expect.stringContaining('could not identify every title')],
] as const)('what one scan could not read is told once another could not either: %s', async (why, root, line) => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05' })
  await w.save('missing', 'ann')
  const of = (isScanHiccup: boolean) => () => ({ titlesBlock: { root, why }, isScanHiccup })
  w.health = of(true)
  await lookedTwice(1)
  await w.tickAt(W0 + DAY + 70 * MIN)
  expect(w.raised).toEqual([])
  w.health = of(false)
  await w.tickAt(W0 + DAY + 90 * MIN)
  expect(bodies()).toEqual([line])
})

it('what the next scan can read is told as nothing but what is missing', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05' })
  await w.save('missing', 'ann')
  w.health = () => ({ titlesBlock: { root: null, why: 'moviesUnread' }, isScanHiccup: true })
  await lookedTwice(1)
  expect(w.raised).toEqual([])
  w.health = () => ({})
  await w.tickAt(W0 + DAY + 70 * MIN)
  expect(bodies()).toEqual([HARBOUR])
})

it('a folder that is read at the second look is no news, and what is missing is told', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05' })
  await w.save('missing', 'ann')
  blocked()
  await evening(1)
  w.health = () => ({})
  await w.tickAt(W0 + DAY + 7 * MIN)
  expect(bodies()).toEqual([HARBOUR])
})

it('a folder that is back is waited for: told only when the scan is late', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05' })
  await w.save('missing', 'ann')
  blocked('unscanned')
  await lookedTwice(1)
  await w.tickAt(W0 + DAY + 70 * MIN)
  expect(w.raised).toEqual([])
  await w.tickAt(W0 + DAY + 400 * MIN)
  expect(bodies()).toEqual([expect.stringContaining('has not been scanned since')])
})

it('a send whose answer was lost says the same again, whatever the folder does since', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05' })
  await w.save('missing', 'ann')
  blocked()
  w.answer = () => {
    throw new Error('the hub went down')
  }
  await lookedTwice(1)
  w.answer = () => QUEUED
  w.health = () => ({})
  w.made()
  await w.tickAt(W0 + DAY + 20 * MIN)
  expect(bodies()).toEqual([GONE, GONE])
  await evening(2)
  expect(bodies().at(-1)).toBe(HARBOUR)
})

it('a list that is still owed to a phone does not become the line of the folder', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05' })
  await w.save('missing', 'ann')
  w.answer = () => {
    throw new Error('the hub went down')
  }
  await evening(1)
  w.answer = () => QUEUED
  blocked()
  await w.tickAt(W0 + DAY + 12 * MIN)
  await w.tickAt(W0 + DAY + 80 * MIN)
  expect(bodies()).toEqual([HARBOUR])
  w.health = () => ({})
  await w.tickAt(W0 + DAY + 150 * MIN)
  expect(bodies()).toEqual([HARBOUR, HARBOUR])
})

it('a retry after midnight tells what the first try did', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05', '2x2': '2026-06-06' })
  await w.save('missing', 'ann', { hour: 23 })
  w.answer = () => {
    throw new Error('the hub went down')
  }
  const elevenOf = (day: number) => W0 + day * DAY + 4 * 60 * MIN
  await w.tickAt(elevenOf(1) + 58 * MIN)
  w.answer = () => QUEUED
  await w.tickAt(elevenOf(1) + 65 * MIN)
  expect(bodies()).toEqual([HARBOUR, HARBOUR])
  await w.tickAt(elevenOf(2) + MIN)
  expect(bodies().at(-1)).toContain('episode 2')
})

it('a hub that was off for months makes up the last thirty days only', async () => {
  await w.answers(1, 'North Harbour', { '2x1': '2026-06-05', '2x2': '2026-07-20' })
  await w.save('missing', 'ann')
  await evening(60)
  expect(bodies()).toEqual(['North Harbour · Season 2 · episode 2 · out since July 20'])
})
