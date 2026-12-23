/**
 * "When" in a spoken sentence (planning#1498): today, yesterday, the weekday
 * inside the week, a day and a month before — read on the calendar of the
 * site's zone, never as elapsed hours.
 */
import { describe, expect, it } from 'vitest'
import { NcTextCatalog } from '../text-catalog.js'
import { ncDayText, ncOnDayText, ncSinceText } from '../when-text.js'

const IT = new NcTextCatalog({ language: 'it' })
const EN = new NcTextCatalog({ language: 'en' })
const ROME = 'Europe/Rome'

/** A wall-clock moment in UTC, to keep the fixtures readable. */
const utc = (y: number, mo: number, d: number, h = 0, mi = 0): number =>
  Date.UTC(y, mo - 1, d, h, mi)

describe('ncDayText', () => {
  const now = utc(2026, 12, 23, 12, 0) // a Wednesday

  it('says today, yesterday, the weekday for 2-6 days back, a date from a week back', () => {
    const day = (atMs: number) => ncDayText({ texts: IT, atMs, nowMs: now, timeZone: 'UTC' })
    expect(day(utc(2026, 12, 23, 0, 5))).toBe('oggi')
    expect(day(utc(2026, 12, 22, 23, 59))).toBe('ieri')
    expect(day(utc(2026, 12, 21, 8))).toBe('lunedì')
    expect(day(utc(2026, 12, 17, 8))).toBe('giovedì') // 6 days back
    expect(day(utc(2026, 12, 16, 8))).toBe('16 dicembre') // a week back is not "Wednesday"
    expect(day(utc(2026, 11, 2, 8))).toBe('2 novembre')
  })

  it('speaks the notification language', () => {
    const day = (atMs: number) => ncDayText({ texts: EN, atMs, nowMs: now, timeZone: 'UTC' })
    expect(day(utc(2026, 12, 22, 20))).toBe('yesterday')
    expect(day(utc(2026, 12, 20, 8))).toBe('Sunday')
  })

  it('a moment in the future of the clock is today, never a negative day', () => {
    expect(ncDayText({ texts: IT, atMs: now + 3_600_000, nowMs: now, timeZone: 'UTC' })).toBe(
      'oggi',
    )
  })

  it('counts calendar days in the site zone across midnight', () => {
    // 23:30 UTC on the 22nd is already 00:30 on the 23rd in Rome (UTC+1).
    const at = utc(2026, 12, 22, 23, 30)
    const nowRome = utc(2026, 12, 23, 9, 0)
    expect(ncDayText({ texts: IT, atMs: at, nowMs: nowRome, timeZone: ROME })).toBe('oggi')
    expect(ncDayText({ texts: IT, atMs: at, nowMs: nowRome, timeZone: 'UTC' })).toBe('ieri')
  })

  it('a day that is 23 hours long (spring forward) is still one day', () => {
    // Rome moved to summer time on 2026-03-29: 12:00 local to 12:00 local is 23 h.
    const at = utc(2026, 3, 28, 11, 0) // 12:00 CET
    const now28 = utc(2026, 3, 29, 10, 0) // 12:00 CEST
    expect(now28 - at).toBe(23 * 3_600_000)
    expect(ncDayText({ texts: IT, atMs: at, nowMs: now28, timeZone: ROME })).toBe('ieri')
  })

  it('a day that is 25 hours long (fall back) does not turn yesterday into the day before', () => {
    // 2026-10-25 has 25 hours in Rome: 00:30 local that day to 00:10 local on the 26th is 24 h 40.
    const at = utc(2026, 10, 24, 22, 30) // 00:30 CEST on the 25th
    const now = utc(2026, 10, 25, 23, 10) // 00:10 CET on the 26th
    expect(ncDayText({ texts: IT, atMs: at, nowMs: now, timeZone: ROME })).toBe('ieri')
    // And 23:50 local the day before, 20 minutes earlier, is yesterday too.
    const late = utc(2026, 10, 25, 22, 50) // 23:50 CET on the 25th
    expect(ncDayText({ texts: IT, atMs: late, nowMs: now, timeZone: ROME })).toBe('ieri')
  })
})

describe('ncSinceText', () => {
  const now = utc(2026, 12, 23, 12, 0)

  it('joins the day and the clock', () => {
    expect(
      ncSinceText({ texts: IT, atMs: utc(2026, 12, 22, 21, 10), nowMs: now, timeZone: 'UTC' }),
    ).toBe('da ieri alle 21:10')
    expect(
      ncSinceText({ texts: EN, atMs: utc(2026, 12, 23, 7, 55), nowMs: now, timeZone: 'UTC' }),
    ).toBe('since today at 07:55 AM')
  })

  it('takes the Italian article of one o’clock', () => {
    expect(
      ncSinceText({ texts: IT, atMs: utc(2026, 12, 23, 1, 10), nowMs: now, timeZone: 'UTC' }),
    ).toBe("da oggi all'01:10")
  })
})

describe('the words a date needs', () => {
  const now = utc(2026, 12, 23, 12, 0)
  const since = (texts: NcTextCatalog, day: number) =>
    ncSinceText({ texts, atMs: utc(2026, 12, day, 21, 10), nowMs: now, timeZone: 'UTC' })
  const on = (texts: NcTextCatalog, day: number) =>
    ncOnDayText({ texts, atMs: utc(2026, 12, day, 21, 10), nowMs: now, timeZone: 'UTC' })

  it('a date from a week back is "dal", the 8th and the 11th elide, a weekday keeps "da"', () => {
    expect(since(IT, 12)).toBe('dal 12 dicembre alle 21:10')
    expect(since(IT, 8)).toBe("dall'8 dicembre alle 21:10")
    expect(since(IT, 11)).toBe("dall'11 dicembre alle 21:10")
    expect(since(IT, 21)).toBe('da lunedì alle 21:10')
    expect(since(IT, 22)).toBe('da ieri alle 21:10')
    expect(
      ncSinceText({ texts: IT, atMs: utc(2026, 12, 12, 1, 10), nowMs: now, timeZone: 'UTC' }),
    ).toBe("dal 12 dicembre all'01:10")
    expect(since(EN, 12)).toBe('since 12 December at 09:10 PM')
    expect(since(EN, 21)).toBe('since Monday at 09:10 PM')
  })

  it('"on" a day: il / l\' for a date, nothing for the weekday, yesterday, today', () => {
    expect(on(IT, 12)).toBe('il 12 dicembre')
    expect(on(IT, 8)).toBe("l'8 dicembre")
    expect(on(IT, 11)).toBe("l'11 dicembre")
    expect(on(IT, 21)).toBe('lunedì')
    expect(on(IT, 22)).toBe('ieri')
    expect(on(IT, 23)).toBe('oggi')
    expect(on(EN, 12)).toBe('on 12 December')
    expect(on(EN, 21)).toBe('on Monday')
    expect(on(EN, 22)).toBe('yesterday')
  })
})
