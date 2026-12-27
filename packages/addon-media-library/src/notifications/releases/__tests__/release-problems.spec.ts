/** The problems of the library: told when they are still there, and not again for a week. */
import { NotificationRaiseInputSchema } from '@dominevo/types'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { LibraryProblem } from '../../../library-health.js'
import { MIN, type ReleaseWorld, releaseWorld, SUNDAY_EVENING as W0 } from './release-world.js'

const DAY = 24 * 60 * MIN
const TB = 1e12
const SERIES: LibraryProblem = { kind: 'source', source: 'series' }
const EMPTY: LibraryProblem = { kind: 'folder', root: '/films', why: 'empty' }
let w: ReleaseWorld

beforeEach(async () => {
  w = await releaseWorld()
})
afterEach(() => w.close())

const disk = (root: string, percent: number) => ({
  root,
  freeBytes: (percent / 100) * TB,
  totalBytes: TB,
})
/** The evening of a day, and the second look some minutes later. */
async function evening(day: number): Promise<void> {
  await w.tickAt(W0 + day * DAY + MIN)
  await w.tickAt(W0 + day * DAY + 7 * MIN)
}

it('says every problem in one message, about no title', async () => {
  await w.save('problems', 'ann')
  w.health = () => ({ problems: [SERIES, EMPTY], disks: [disk('/shows', 4), disk('/films', 40)] })
  await evening(0)
  expect(w.raised).toHaveLength(1)
  const [sent] = w.raised
  expect(NotificationRaiseInputSchema.safeParse(sent).error).toBeUndefined()
  expect(sent?.subject).toBeUndefined()
  expect(sent).toMatchObject({
    title: 'Media library: 3 problems',
    body: [
      'The source of the series does not answer',
      'The folder /films is empty, but the library has files in it: is the disk mounted?',
      'The disk of /shows is nearly full: 4% free, 40 GB',
    ].join('\n'),
    translations: { it: { title: 'Libreria multimediale: 3 problemi' } },
  })
})

it('no problem is no message', async () => {
  await w.save('problems', 'ann')
  w.health = () => ({ problems: [], disks: [disk('/films', 40)] })
  await evening(0)
  expect(w.raised).toEqual([])
  expect(w.said('the library has no problem')).toBe(1)
})

it('a source that answers at the second look is not a problem, also after a restart', async () => {
  await w.save('problems', 'ann')
  w.health = () => ({ problems: [SERIES], disks: [] })
  await w.tickAt(W0 + MIN)
  w.made()
  await w.tickAt(W0 + 2 * MIN)
  expect(w.raised).toEqual([])
  w.health = () => ({ problems: [], disks: [] })
  await w.tickAt(W0 + 9 * MIN)
  expect(w.raised).toEqual([])
})

it('the same problem is told again after a week, a new one the same day', async () => {
  await w.save('problems', 'ann')
  w.health = () => ({ problems: [SERIES], disks: [] })
  await evening(0)
  await evening(1)
  expect(w.raised).toHaveLength(1)
  w.health = () => ({ problems: [SERIES], disks: [disk('/films', 9)] })
  await evening(2)
  expect(w.raised.at(-1)?.body).toMatch(/^The disk of/)
  for (const day of [3, 4, 5, 6]) await evening(day)
  expect(w.raised).toHaveLength(2)
  await evening(7)
  expect(w.raised.at(-1)?.body).toBe('The source of the series does not answer')
})

it('the room that must stay free is the one chosen', async () => {
  await w.save('problems', 'ann', { freePercent: '5' })
  await w.save('problems', 'ben', { freePercent: '20' })
  w.health = () => ({ problems: [], disks: [disk('/films', 9)] })
  await evening(0)
  expect(w.raised.map((r) => JSON.stringify(r.recipients))).toEqual([
    expect.stringContaining('ben-phone'),
  ])
})

it('a library that cannot be looked at is asked again, never "no problem"', async () => {
  await w.save('problems', 'ann')
  w.health = () => {
    throw new Error('settings not read')
  }
  await w.tickAt(W0 + MIN)
  expect(w.said('the library has no problem')).toBe(0)
  w.health = () => ({ problems: [], disks: [disk('/films', 1)] })
  await w.tickAt(W0 + 20 * MIN)
  expect(w.raised).toHaveLength(1)
})
