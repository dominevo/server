import { ruleKindOf } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import {
  NC_VIEWER_KIND_ORDER,
  creatableKinds,
  isKindLockedOut,
  parseKind,
  seedForKind,
} from '../rule-kind-nav.js'

describe('kind-first navigation', () => {
  it('only an admin may create a system rule', () => {
    expect(creatableKinds(false)).not.toContain('system')
    expect(creatableKinds(true)).toContain('system')
  })

  it('a sensor seed is a device-event rule with no discriminator', () => {
    expect(seedForKind('sensor')).toEqual({ delivery: 'device-event', conditions: {} })
  })

  it('a seed IS its kind', () => {
    for (const kind of [
      'detection',
      'sensor',
      'sound',
      'occupancy',
      'device-events',
      'system',
      'alarm',
    ] as const) {
      expect(ruleKindOf(seedForKind(kind))).toBe(kind)
    }
  })

  it('a mixed rule cannot be seeded — it is never offered for creation', () => {
    expect(() => seedForKind('mixed')).toThrow('a mixed rule cannot be created')
  })

  it('an editor never offers another kind’s discriminator', () => {
    expect(isKindLockedOut('detection', 'audio')).toBe(true)
    expect(isKindLockedOut('detection', 'occupancy')).toBe(true)
    expect(isKindLockedOut('sound', 'audio')).toBe(false)
    expect(isKindLockedOut('detection', 'classes')).toBe(false)
  })

  it('a discriminator SHARED by a kind group locks out no member of the group', () => {
    // `systemEvent` makes device-events, system, alarm AND mixed: a map from
    // discriminator to ONE kind would lock three of the four out of their own
    // condition.
    for (const kind of ['device-events', 'system', 'alarm', 'mixed'] as const) {
      expect(isKindLockedOut(kind, 'systemEvent')).toBe(false)
    }
    expect(isKindLockedOut('detection', 'systemEvent')).toBe(true)
  })

  it('never offers mixed for creation; families are admin-only', () => {
    expect(creatableKinds(true)).not.toContain('mixed')
    expect(creatableKinds(true)).toEqual(
      expect.arrayContaining(['device-events', 'system', 'alarm']),
    )
    expect(creatableKinds(false)).toEqual(['detection', 'sensor', 'sound', 'occupancy'])
  })

  it('the strip lists the kinds in the viewer order', () => {
    expect(NC_VIEWER_KIND_ORDER).toEqual([
      'detection',
      'sensor',
      'sound',
      'occupancy',
      'device-events',
      'system',
      'alarm',
      'mixed',
    ])
  })

  it('parseKind accepts only real kinds', () => {
    expect(parseKind('sound')).toBe('sound')
    expect(parseKind('audio')).toBeUndefined()
    expect(parseKind(undefined)).toBeUndefined()
  })
})
