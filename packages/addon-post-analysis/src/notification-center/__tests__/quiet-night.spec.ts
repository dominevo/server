import { describe, expect, it } from 'vitest'
import { isQuietNight, silentParams } from '../quiet-night.js'

const at = (iso: string): number => new Date(iso).getTime()

describe('the quiet night (planning#1580)', () => {
  it('runs from 22:00 to 07:00 in the hub zone, not in UTC', () => {
    // Rome is UTC+1 in December.
    expect(isQuietNight(at('2026-12-24T20:59:00Z'), 'Europe/Rome')).toBe(false)
    expect(isQuietNight(at('2026-12-24T21:00:00Z'), 'Europe/Rome')).toBe(true)
    expect(isQuietNight(at('2026-12-25T05:59:00Z'), 'Europe/Rome')).toBe(true)
    expect(isQuietNight(at('2026-12-25T06:00:00Z'), 'Europe/Rome')).toBe(false)
  })

  it('an unknown zone falls back to the process clock instead of throwing', () => {
    const noon = new Date(2026, 11, 24, 12).getTime()
    expect(isQuietNight(noon, 'Not/AZone')).toBe(false)
  })

  it('drops the params that would make a sound and keeps the others', () => {
    expect(silentParams({ priority: 5, level: 'critical', sound: 'siren', clickUrl: 'x' })).toEqual(
      { clickUrl: 'x' },
    )
    expect(silentParams({ sound: 'siren' })).toBeUndefined()
  })
})
