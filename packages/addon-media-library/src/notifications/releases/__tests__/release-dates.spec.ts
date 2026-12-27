/** Two reads of one title's catalogue compared: what is news of them, and what is not. */
import { describe, expect, it } from 'vitest'
import type { DatedPart } from '../../../follow-service.js'
import type { ReleaseDatesBody } from '../record-kinds.js'
import { afterRead, newsBetween } from '../release-dates.js'

const TODAY = '2026-06-10'
const DAY = 86_400_000
const AT = new Date(2026, 5, 10, 12).getTime()
const SINCE = { after: 0, until: AT }
const ALL = { after: 0, until: 100 * DAY }
const part = (season: number, episode: number, date: string | null): DatedPart => ({
  season,
  episode,
  date,
})

function reread(
  before: ReleaseDatesBody | null,
  checkedAt: number,
  ...parts: readonly DatedPart[]
): ReleaseDatesBody | null {
  return afterRead(before, { followedAt: 1, checkedAt, parts }, checkedAt, TODAY)
}

describe('afterRead', () => {
  it('the same answer read twice does not confirm that a date is gone', () => {
    const first = reread(null, 1, part(3, 1, '2026-07-01'))
    const slipped = reread(first, 2, part(3, 1, null))
    expect(slipped?.changes).toEqual([])
    // As after a restart, when only the stored row says what was read.
    expect(reread(slipped, 2, part(3, 1, null))).toBeNull()
    expect(reread(slipped, 3, part(3, 1, null))?.changes).toMatchObject([
      { from: '2026-07-01', to: null },
    ])
  })

  it('a date corrected to a day that is over is kept, and is not news', () => {
    const first = reread(null, 1, part(3, 1, '2026-07-01'))
    const corrected = reread(first, 2, part(3, 1, '2026-06-01'))
    expect(corrected?.parts).toMatchObject([{ date: '2026-06-01' }])
    expect(newsBetween(corrected?.changes ?? [], ALL, TODAY)).toEqual([])
  })

  it('the first date of an episode that turned out not to open its season is no change', () => {
    const first = reread(null, 1, part(3, 2, null))
    const next = reread(first, 2, part(3, 1, null), part(3, 2, '2026-07-08'))
    expect(next?.changes).toEqual([])
    const opening = reread(next, 3, part(3, 1, '2026-07-01'), part(3, 2, '2026-07-08'))
    expect(opening?.changes).toMatchObject([{ episode: 1, from: null, to: '2026-07-01' }])
  })

  it('what was kept while a movie had one date is compared with neither of its two', () => {
    const film = { season: null, episode: null }
    const change = { ...film, announced: false, opens: true, at: 1 }
    const old: ReleaseDatesBody = {
      followedAt: 1,
      checkedAt: 1,
      parts: [{ ...film, date: '2026-07-01', opens: true }],
      changes: [{ ...change, from: '2026-06-20', to: '2026-07-01' }],
    }
    const two = (home: string | null) => [
      { ...film, date: home },
      { ...film, date: '2026-07-01', isCinema: true },
    ]
    const first = reread(old, 2, ...two('2026-11-01'))
    expect(first?.changes).toEqual([])
    expect(reread(first, 3, ...two('2026-11-08'))?.changes).toMatchObject([
      { from: '2026-11-01', to: '2026-11-08' },
    ])
  })

  it('a movie that is out stays out: a date that is gone and back is no news, one learned late is', () => {
    const home = (date: string | null) => ({ season: null, episode: null, date })
    const first = reread(null, 1, home('2024-01-05'))
    const gone = reread(first, 2, home(null))
    expect(reread(reread(gone, 3, home(null)), 4, home('2024-01-05'))?.changes).toEqual([])
    const late = (from: string | null) => [
      {
        season: null,
        episode: null,
        opens: true,
        announced: false,
        from,
        to: '2026-06-08',
        at: AT,
      },
    ]
    expect(newsBetween(late(null), SINCE, TODAY)).toMatchObject([{ what: 'out', to: '2026-06-08' }])
    expect(newsBetween(late('2026-07-01'), SINCE, TODAY)).toMatchObject([{ what: 'out' }])
    expect(newsBetween(late('2026-06-02'), SINCE, TODAY)).toEqual([])
  })

  it('a move that was not told yet is not told as it was once the day is over', () => {
    const first = reread(null, 1, part(3, 1, '2026-07-01'))
    const moved = reread(first, 2, part(3, 1, '2026-07-08'))
    const over = reread(moved, 3, part(3, 1, '2026-06-01'))
    expect(newsBetween(over?.changes ?? [], ALL, TODAY)).toEqual([])
  })

  it('the first of two changes is kept with the second: a date that is back is not a move', () => {
    const first = reread(null, 1, part(3, 1, '2026-09-01'))
    const moved = reread(first, 2, part(3, 1, '2026-09-08'))
    const back = reread(moved, 10 * DAY, part(3, 1, '2026-09-01'))
    const later = reread(back, 20 * DAY, part(3, 1, '2026-09-01'))
    expect(newsBetween(later?.changes ?? [], ALL, TODAY)).toEqual([])
    expect(reread(later, 25 * DAY, part(3, 1, '2026-09-01'))?.changes).toEqual([])
  })
})
