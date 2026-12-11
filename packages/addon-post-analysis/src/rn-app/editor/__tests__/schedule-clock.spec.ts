import { describe, expect, it } from 'vitest'
import { endMinuteOfHhmm, minutesToHhmm, startMinuteOfHhmm } from '../schedule-clock.js'

describe('the phone schedule editor clock (planning#1137)', () => {
  it('the end of the day (1440) reads as 00:00, never 24:00', () => {
    expect(minutesToHhmm(1440)).toBe('00:00')
    expect(minutesToHhmm(1439)).toBe('23:59')
  })

  it('an END typed as 00:00 is stored as 1440 so a whole-day window loses no minute', () => {
    expect(endMinuteOfHhmm('00:00')).toBe(1440)
    expect(endMinuteOfHhmm('23:59')).toBe(1439)
    expect(endMinuteOfHhmm('06:30')).toBe(390)
  })

  it('a START stays within the day', () => {
    expect(startMinuteOfHhmm('00:00')).toBe(0)
    expect(startMinuteOfHhmm('24:00')).toBe(1439)
  })
})
