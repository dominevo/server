/** From which day a movie counts as out, when its home date is learned late. */
import { describe, expect, it } from 'vitest'
import { countsFrom, homeLearned } from '../home-learned.js'

const at = (day: number): number => new Date(2026, 5, day, 12).getTime()
const NEVER_READ = { homeDate: null, datesCheckedAt: null }
const read = (homeDate: string | null) => ({ homeDate, datesCheckedAt: at(1) })
/** The day it counts from when the provider answers `homeDate` on that day. */
const after = (row: Parameters<typeof homeLearned>[0], homeDate: string, day: number, days = 3) =>
  countsFrom({ ...row, homeDate, ...homeLearned(row, homeDate, at(day)) }, homeDate, days)

describe('a date that is learned later', () => {
  it('counts from the day it is learned when it had passed, else from itself', () => {
    expect(after(read(null), '2026-06-08', 12)).toBe('2026-06-12')
    expect(after(read('2026-06-20'), '2026-06-08', 12)).toBe('2026-06-12')
    expect(after(read(null), '2026-06-12', 12)).toBe('2026-06-12')
    expect(after(read(null), '2026-06-20', 12)).toBe('2026-06-20')
  })

  it('that was gone for some answers and is back is not learned again', () => {
    const held = read('2024-01-05')
    const gone = { ...held, homeDate: null, ...homeLearned(held, null, at(10)) }
    const still = { ...gone, ...homeLearned(gone, null, at(11)) }
    expect(after(still, '2024-01-05', 12)).toBe('2024-01-05')
    expect(after(still, '2026-06-08', 12)).toBe('2026-06-12')
  })

  it('withdrawn while its day was ahead, and back after it, counts from the day it is back', () => {
    const held = read('2026-06-11')
    const gone = { ...held, homeDate: null, ...homeLearned(held, null, at(10)) }
    expect(after(gone, '2026-06-11', 14)).toBe('2026-06-14')
    const onItsDay = { ...held, homeDate: null, ...homeLearned(held, null, at(11)) }
    expect(after(onItsDay, '2026-06-11', 14)).toBe('2026-06-11')
  })

  it('corrected to an earlier day, of a movie that is out, does not take it from who waits', () => {
    expect(after(read('2026-06-10'), '2026-06-02', 12)).toBe('2026-06-10')
    expect(after(read('2024-01-05'), '2023-01-05', 12)).toBe('2024-01-05')
  })
})

describe('the first answer', () => {
  it('at once is no news, however long ago the movie came out', () => {
    expect(after(NEVER_READ, '2020-01-01', 12)).toBe('2020-01-01')
    expect(after(NEVER_READ, '2026-06-09', 12)).toBe('2026-06-09')
  })

  it('after days of silence is late for who was due in them, and for nobody else', () => {
    const silent = { ...NEVER_READ, homeAskedAt: at(8) }
    expect(after(silent, '2026-06-07', 12)).toBe('2026-06-12')
    expect(after(silent, '2026-06-04', 12)).toBe('2026-06-04')
    expect(after(silent, '2026-06-04', 12, 7)).toBe('2026-06-12')
    expect(after(silent, '2026-06-11', 12)).toBe('2026-06-11')
    expect(after(silent, '2020-01-01', 12)).toBe('2020-01-01')
  })
})
