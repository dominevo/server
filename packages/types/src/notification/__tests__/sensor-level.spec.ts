import { describe, expect, it } from 'vitest'
import { NcConditionsSchema } from '../../capabilities/notification-rules.cap.js'
import {
  NC_SENSOR_LEVEL_KINDS,
  sensorChangedAtOf,
  sensorDwellOffered,
  sensorLevelCapOf,
  sensorLevelOf,
} from '../sensor-level.js'

describe('sensorLevelOf — the generic "is it raised right now" reader (planning#1145)', () => {
  it('reads a boolean kind through the same field table as the edge reader', () => {
    expect(sensorLevelOf('contact', { entryOpen: true, lastChangedAt: 5 })).toBe(true)
    expect(sensorLevelOf('contact', { entryOpen: false, lastChangedAt: 5 })).toBe(false)
    expect(sensorLevelOf('flood', { flooded: true, lastChangedAt: 5 })).toBe(true)
    expect(sensorLevelOf('Flood', { flooded: false, lastChangedAt: 5 })).toBe(false)
  })

  it('a cover is raised while it is anything but closed', () => {
    for (const state of ['open', 'opening', 'closing', 'stopped']) {
      expect(sensorLevelOf('cover', { state, lastChangedAt: 5 })).toBe(true)
    }
    expect(sensorLevelOf('cover', { state: 'closed', lastChangedAt: 5 })).toBe(false)
  })

  it('a lock is raised while it is anything but locked', () => {
    expect(sensorLevelOf('lock', { state: 'unlocked', lastChangedAt: 5 })).toBe(true)
    expect(sensorLevelOf('lock', { state: 'jammed', lastChangedAt: 5 })).toBe(true)
    expect(sensorLevelOf('lock', { state: 'locked', lastChangedAt: 5 })).toBe(false)
  })

  it('is undefined — inert — for a missing field, a placeholder slice, a null slice or a kind with no level', () => {
    expect(sensorLevelOf('contact', { lastChangedAt: 5 })).toBeUndefined()
    expect(sensorLevelOf('contact', { entryOpen: true, lastChangedAt: 0 })).toBeUndefined()
    expect(sensorLevelOf('cover', { state: 'open', lastChangedAt: 0 })).toBeUndefined()
    expect(sensorLevelOf('cover', { lastChangedAt: 5 })).toBeUndefined()
    expect(sensorLevelOf('lock', { state: 7, lastChangedAt: 5 })).toBeUndefined()
    expect(sensorLevelOf('contact', null)).toBeUndefined()
    expect(sensorLevelOf('doorbell', { on: true, lastChangedAt: 5 })).toBeUndefined()
  })
})

describe('sensorChangedAtOf / sensorLevelCapOf', () => {
  it('names the slice timestamp of the kind (motion rises on lastDetectedAt)', () => {
    expect(sensorChangedAtOf('contact', { entryOpen: true, lastChangedAt: 1234 })).toBe(1234)
    expect(sensorChangedAtOf('motion-sensor', { detected: true, lastDetectedAt: 99 })).toBe(99)
    expect(sensorChangedAtOf('contact', { entryOpen: true })).toBeUndefined()
    expect(sensorChangedAtOf('contact', { entryOpen: true, lastChangedAt: 0 })).toBeUndefined()
    // Read, at a time nobody knows: not a date in 1970.
    expect(sensorChangedAtOf('contact', { entryOpen: true, lastChangedAt: 1 })).toBeUndefined()
  })

  it('maps a kind back to the cap whose slice carries it', () => {
    expect(sensorLevelCapOf('contact')).toBe('contact')
    expect(sensorLevelCapOf('lock')).toBe('lock-control')
    expect(sensorLevelCapOf('cover')).toBe('cover')
    expect(sensorLevelCapOf('doorbell')).toBeUndefined()
  })
})

describe('sensorDwellOffered', () => {
  it('needs at least one kind and every kind must have a level', () => {
    expect(NC_SENSOR_LEVEL_KINDS).toContain('cover')
    expect(NC_SENSOR_LEVEL_KINDS).toContain('lock')
    expect(sensorDwellOffered(['contact', 'cover'])).toBe(true)
    expect(sensorDwellOffered(['contact', 'doorbell'])).toBe(false)
    expect(sensorDwellOffered([])).toBe(false)
    expect(sensorDwellOffered(undefined)).toBe(false)
  })
})

describe('the sensorDwell condition on the cap', () => {
  it('parses the documented shape and refuses out-of-range values', () => {
    const ok = NcConditionsSchema.parse({
      sensorDwell: {
        state: 'raised',
        afterSec: 600,
        repeatEverySec: 60,
        maxRepeats: 3,
        notifyOnEnd: true,
      },
    })
    expect(ok.sensorDwell?.afterSec).toBe(600)
    expect(NcConditionsSchema.parse({}).sensorDwell).toBeUndefined()
    const bad = (sensorDwell: unknown): boolean =>
      NcConditionsSchema.safeParse({ sensorDwell }).success
    expect(bad({ state: 'raised', afterSec: 0 })).toBe(false)
    expect(bad({ state: 'raised', afterSec: 86401 })).toBe(false)
    expect(bad({ state: 'raised', afterSec: 1.5 })).toBe(false)
    expect(bad({ state: 'raised', afterSec: 10, repeatEverySec: 59 })).toBe(false)
    expect(bad({ state: 'raised', afterSec: 10, maxRepeats: 0 })).toBe(false)
    expect(bad({ state: 'both', afterSec: 10 })).toBe(false)
    expect(bad({ state: 'cleared', afterSec: 1 })).toBe(true)
  })
})
