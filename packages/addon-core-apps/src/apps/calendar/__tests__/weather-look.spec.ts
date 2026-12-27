/** One mapping from a condition to its icon, tone and word (planning#1660). */
import { describe, expect, it } from 'vitest'
import en from '../../../../i18n/en.json'
import it_ from '../../../../i18n/it.json'
import { CONDITION_KEYS, chanceTone, conditionKey, weatherLook } from '../weather-look.js'
import type { WeatherCondition } from '../weather-types.js'

const CONDITIONS: readonly WeatherCondition[] = [
  'clear',
  'mostly-clear',
  'partly-cloudy',
  'cloudy',
  'fog',
  'haze',
  'drizzle',
  'light-rain',
  'rain',
  'heavy-rain',
  'rain-showers',
  'freezing-rain',
  'sleet',
  'light-snow',
  'snow',
  'heavy-snow',
  'snow-showers',
  'hail',
  'thunderstorm',
  'windy',
  'unknown',
]

describe('weatherLook', () => {
  it('has an icon for every condition except the unknown one, which is no guess', () => {
    for (const condition of CONDITIONS) {
      if (condition === 'unknown') expect(weatherLook(condition, true)).toBeNull()
      else expect(weatherLook(condition, true)?.icon).toMatch(/^[a-z-]+$/)
    }
  })
  it('a clear or partly cloudy night has the moon; not known counts as day', () => {
    expect(weatherLook('clear', true)?.icon).toBe('sun')
    expect(weatherLook('clear', false)?.icon).toBe('moon')
    expect(weatherLook('partly-cloudy', false)?.icon).toBe('cloud-moon')
    expect(weatherLook('clear', null)?.icon).toBe('sun')
    expect(weatherLook('rain', false)?.icon).toBe('cloud-rain')
  })
  it('water is told in the info tone, a storm in the warning one, the rest is quiet', () => {
    expect(weatherLook('drizzle', true)?.tone).toBe('info')
    expect(weatherLook('snow', true)?.tone).toBe('info')
    expect(weatherLook('thunderstorm', true)?.tone).toBe('warning')
    expect(weatherLook('cloudy', true)?.tone).toBe('foregroundMuted')
  })
  it('a chance of rain is coloured only under a wet sky, and never when it is not known', () => {
    expect(chanceTone('rain', 80)).toBe('info')
    expect(chanceTone('thunderstorm', 85)).toBe('info')
    expect(chanceTone('cloudy', 20)).toBe('foregroundMuted')
    expect(chanceTone('rain', null)).toBe('foregroundMuted')
  })
  it('a condition added by a newer hub is one not said, never a crash', () => {
    const newer: WeatherCondition = JSON.parse('"sandstorm"')
    expect(weatherLook(newer, true)).toBeNull()
    expect(chanceTone(newer, 40)).toBe('foregroundMuted')
    expect(conditionKey(newer)).toBe(CONDITION_KEYS.unknown)
  })
  it('every condition has a word in both languages', () => {
    for (const condition of CONDITIONS) {
      expect(en).toHaveProperty([CONDITION_KEYS[condition]])
      expect(it_).toHaveProperty([CONDITION_KEYS[condition]])
    }
  })
})
