/** Which word of a lock's slice is the BOLT's (planning#1702). */
import { describe, expect, it } from 'vitest'
import { lockBoltWordOf } from '../lock-bolt.js'
import { sensorLevelOf } from '../sensor-level.js'

describe('lockBoltWordOf', () => {
  it('with no door contact, or a closed door, it is the state', () => {
    expect(lockBoltWordOf({ state: 'unlocked' })).toBe('unlocked')
    expect(lockBoltWordOf({ state: 'locked', boltState: 'locked' })).toBe('locked')
  })

  it('behind an open door it is what the lock itself reports', () => {
    expect(lockBoltWordOf({ state: 'door-open', boltState: 'locked' })).toBe('locked')
    expect(lockBoltWordOf({ state: 'door-open', boltState: 'unlocked' })).toBe('unlocked')
  })

  it('is not known when nobody says it, or the two words disagree', () => {
    expect(lockBoltWordOf({ state: 'door-open' })).toBeUndefined()
    expect(lockBoltWordOf({ state: 'locked', boltState: 'unlocked' })).toBeUndefined()
    expect(lockBoltWordOf(null)).toBeUndefined()
  })
})

describe('how long a lock stays open', () => {
  const level = (slice: Record<string, unknown>) =>
    sensorLevelOf('lock', { ...slice, lastChangedAt: 5 })

  it('is about the bolt, whatever the door does', () => {
    expect(level({ state: 'door-open', boltState: 'locked' })).toBe(false)
    expect(level({ state: 'door-open', boltState: 'unlocked' })).toBe(true)
  })
})
