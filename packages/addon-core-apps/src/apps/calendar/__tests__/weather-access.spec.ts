/** Who has the weather, and what is remembered about it (planning#1660). */
import { describe, expect, it } from 'vitest'
import {
  NOTHING_REMEMBERED,
  parseWeatherMemory,
  probeOf,
  weatherAccess,
  type WeatherAccessInput,
} from '../weather-access.js'

const access = (patch: Partial<WeatherAccessInput>): ReturnType<typeof weatherAccess> =>
  weatherAccess({ feature: 'granted', probe: 'has', remembered: false, ...patch })
const NONE = { offered: false, readable: false }

describe('weatherAccess', () => {
  it('needs the permission and a hub that answers the places', () => {
    expect(access({})).toEqual({ offered: true, readable: true })
  })
  it('a person without the permission has none, whatever is remembered', () => {
    expect(access({ feature: 'denied', remembered: true })).toEqual(NONE)
    expect(access({ feature: 'unavailable', remembered: true })).toEqual(NONE)
  })
  it('a hub without the capability is the same as no permission', () => {
    expect(access({ probe: 'missing', remembered: true })).toEqual(NONE)
  })
  it('until the hub said so the entry is what it was last time, and nothing is asked', () => {
    expect(access({ feature: 'pending', remembered: true })).toEqual({
      offered: true,
      readable: false,
    })
    expect(access({ probe: 'waiting', remembered: true })).toEqual({
      offered: true,
      readable: false,
    })
    expect(access({ probe: 'waiting' })).toEqual(NONE)
  })
  it('a question that got no answer is not a yes: only who had the weather before keeps it', () => {
    expect(access({ probe: 'failed' })).toEqual(NONE)
    expect(access({ probe: 'failed', remembered: true })).toEqual({ offered: true, readable: true })
  })
})

describe('probeOf', () => {
  const nothing = { data: undefined, isError: false, error: null }
  it('tells an answer, a hub without the capability, and a question that failed', () => {
    expect(probeOf(nothing)).toBe('waiting')
    expect(probeOf({ ...nothing, data: [] })).toBe('has')
    expect(probeOf({ ...nothing, data: null })).toBe('missing')
    expect(probeOf({ ...nothing, isError: true, error: { data: { code: 'NOT_FOUND' } } })).toBe(
      'missing',
    )
    expect(probeOf({ ...nothing, isError: true, error: new Error('deadline') })).toBe('failed')
  })
  it('a later read that fails does not take the answer back', () => {
    expect(probeOf({ data: [], isError: true, error: new Error('deadline') })).toBe('has')
  })
})

describe('parseWeatherMemory', () => {
  it('reads back what was written', () => {
    expect(parseWeatherMemory(JSON.stringify({ placeId: 'm1', offered: true }))).toEqual({
      placeId: 'm1',
      offered: true,
    })
  })
  it('takes anything unreadable as nothing remembered', () => {
    for (const raw of [
      null,
      '',
      '{',
      'null',
      '3',
      '{}',
      '{"placeId":4,"offered":"yes"}',
      '{"placeId":""}',
    ])
      expect(parseWeatherMemory(raw)).toEqual(NOTHING_REMEMBERED)
  })
})
