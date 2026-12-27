/** The numbers of the weather as text (planning#1660): a value that is missing is a dash, never a zero. */
import { describe, expect, it } from 'vitest'
import {
  MISSING,
  amountLabel,
  dateTitle,
  degrees,
  hourInZone,
  percent,
  shortDateTitle,
  timeInZone,
  windKmh,
} from '../weather-format.js'

describe('weather numbers', () => {
  it('a missing value is the dash', () => {
    expect([degrees(null, 'it'), percent(null, 'it'), windKmh(null, 'it')]).toEqual([
      MISSING,
      MISSING,
      MISSING,
    ])
    expect(amountLabel(null, 'it')).toBeNull()
  })
  it('zero is a value, and never minus zero', () => {
    expect(degrees(-0.3, 'it')).toBe('0°')
    expect(degrees(-2.4, 'it')).toBe('\u22122°')
    expect(percent(0, 'it')).toBe('0 %')
  })
  it('wind is stored in metres per second and read in km/h', () => {
    expect(windKmh(10, 'it')).toBe('36')
  })
  it('an amount follows the language', () => {
    expect(amountLabel(6.24, 'it')).toBe('6,2 mm')
    expect(amountLabel(6.24, 'en')).toBe('6.2 mm')
    expect(amountLabel(0.04, 'en')).toBe('0 mm')
  })
})

describe('weather moments', () => {
  const at = Date.UTC(2026, 11, 14, 15)
  it('are told in the zone of the place', () => {
    expect(timeInZone(at, 'it', 'Europe/Rome')).toBe('16:00')
    expect(timeInZone(at, 'it', 'America/New_York')).toBe('10:00')
    expect(hourInZone(at, 'it', 'Europe/Rome')).toBe('16')
  })
  it('a date is written as itself, never moved by a zone', () => {
    expect(dateTitle('2026-12-14', 'it')).toBe('Lunedì 14 dicembre')
    expect(shortDateTitle('2026-12-15', 'it')).toBe('mar 15')
  })
})
