import { describe, expect, it } from 'vitest'
import {
  SLEEP_OFF,
  sleepChoices,
  sleepDue,
  sleepMinutesLeft,
  sleepStopsAtEnd,
  startSleep,
} from '../media-sleep-timer.js'

const NOW = 1_000_000

describe('sleep timer', () => {
  it('is off until one is chosen', () => {
    expect(sleepDue(SLEEP_OFF, NOW)).toBe(false)
    expect(sleepStopsAtEnd(SLEEP_OFF)).toBe(false)
    expect(sleepMinutesLeft(SLEEP_OFF, NOW)).toBeNull()
  })
  it('30 minutes is due exactly 30 minutes later, not before', () => {
    const timer = startSleep('30', NOW)
    expect(sleepDue(timer, NOW + 30 * 60_000 - 1)).toBe(false)
    expect(sleepDue(timer, NOW + 30 * 60_000)).toBe(true)
  })
  it('60 minutes counts down in whole minutes, rounded up', () => {
    const timer = startSleep('60', NOW)
    expect(sleepMinutesLeft(timer, NOW)).toBe(60)
    expect(sleepMinutesLeft(timer, NOW + 59 * 60_000 + 1)).toBe(1)
  })
  it('"end of this episode" is never due by the clock: it stops the next episode', () => {
    const timer = startSleep('end', NOW)
    expect(sleepDue(timer, NOW + 24 * 3_600_000)).toBe(false)
    expect(sleepStopsAtEnd(timer)).toBe(true)
    expect(sleepMinutesLeft(timer, NOW)).toBeNull()
  })
  it('choosing off clears a running timer', () => {
    expect(startSleep('off', NOW)).toEqual(SLEEP_OFF)
  })
  it('offers "end of this episode" only where a next episode could start', () => {
    expect(sleepChoices(true)).toEqual(['off', 'end', '30', '60'])
    expect(sleepChoices(false)).toEqual(['off', '30', '60'])
  })
})
