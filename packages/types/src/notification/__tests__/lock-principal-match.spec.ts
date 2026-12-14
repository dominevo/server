import { describe, expect, it } from 'vitest'
import type { DevicePrincipal } from '../../audit/device-principal.js'
import {
  NC_CONDITION_CATALOG,
  NcConditionsSchema,
  NcLockUserMatchSchema,
} from '../../capabilities/notification-rules.cap.js'
import {
  lockMethodMatches,
  lockPrincipalOffered,
  lockUserMatches,
} from '../lock-principal-match.js'
import { ruleKindSpec } from '../rule-kinds.js'

const alice: DevicePrincipal = {
  kind: 'lock-user',
  userRef: '3',
  name: 'Alice',
  method: 'pin',
  source: 'credential:pin',
}

describe('lock principal conditions', () => {
  it('refuses a user match that names nobody', () => {
    expect(NcLockUserMatchSchema.safeParse({}).success).toBe(false)
    expect(NcLockUserMatchSchema.safeParse({ name: 'Alice' }).success).toBe(true)
    expect(NcLockUserMatchSchema.safeParse({ ref: { deviceId: 1, userRef: '3' } }).success).toBe(
      true,
    )
    expect(NcConditionsSchema.safeParse({ lockUsers: [{}] }).success).toBe(false)
  })

  it('rejects an unknown method on the rule', () => {
    expect(NcConditionsSchema.safeParse({ lockMethods: ['telepathy'] }).success).toBe(false)
    expect(NcConditionsSchema.safeParse({ lockMethods: ['pin', 'unknown'] }).success).toBe(true)
  })

  it('compares a name trimmed and case-insensitive, and fails closed on nobody', () => {
    expect(lockUserMatches(alice, 7, [{ name: '  aLICE ' }])).toBe(true)
    expect(lockUserMatches(alice, 7, [{ name: 'Bob' }])).toBe(false)
    expect(lockUserMatches(null, 7, [{ name: 'Alice' }])).toBe(false)
    expect(lockUserMatches({ ...alice, name: null }, 7, [{ name: 'Alice' }])).toBe(false)
  })

  it('matches a slot only on the device it was named for', () => {
    expect(lockUserMatches(alice, 7, [{ ref: { deviceId: 7, userRef: '3' } }])).toBe(true)
    expect(lockUserMatches(alice, 8, [{ ref: { deviceId: 7, userRef: '3' } }])).toBe(false)
    expect(
      lockUserMatches({ ...alice, userRef: null }, 7, [{ ref: { deviceId: 7, userRef: '3' } }]),
    ).toBe(false)
  })

  it('reads a missing principal as the unknown method', () => {
    expect(lockMethodMatches(null, ['unknown'])).toBe(true)
    expect(lockMethodMatches(null, ['pin'])).toBe(false)
    expect(lockMethodMatches(alice, ['pin', 'rfid'])).toBe(true)
    expect(lockMethodMatches(alice, ['rfid'])).toBe(false)
  })

  it('is offered only with the lock sensor kind', () => {
    expect(lockPrincipalOffered(['lock'])).toBe(true)
    expect(lockPrincipalOffered(['contact', 'lock'])).toBe(true)
    expect(lockPrincipalOffered(['contact'])).toBe(false)
    expect(lockPrincipalOffered(undefined)).toBe(false)
  })

  it('is in the catalogue, with the method choices served as options', () => {
    const users = NC_CONDITION_CATALOG.find((c) => c.id === 'lockUsers')
    const methods = NC_CONDITION_CATALOG.find((c) => c.id === 'lockMethods')
    expect(users?.valueType).toBe('lockUsers')
    expect(methods?.valueType).toBe('lockMethods')
    expect(methods?.options?.map((o) => o.value)).toContain('fingerprint')
  })

  it('is excluded from an occupancy rule', () => {
    const occupancy = ruleKindSpec('occupancy')
    expect(Object.keys(occupancy.excluded)).toEqual(
      expect.arrayContaining(['lockUsers', 'lockMethods']),
    )
  })
})
