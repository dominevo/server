/**
 * A person's grant items (planning#857 P2, D1130): how a method's label is
 * resolved, which devices a list covers (children follow their parent, unknown
 * parentage fails closed, `all-devices` also covers a device added later) and
 * which feature items open a method.
 */
import { describe, expect, it } from 'vitest'
import {
  type GrantAncestorLookup,
  type GrantItem,
  GrantItemSchema,
  grantsCoverDevice,
  grantsHoldRole,
  resolveMethodRole,
  scopesOfAccess,
  UserAccessSchema,
} from '../user-access.js'

const CAMERA = 10
const SIREN = 11 // child of CAMERA
const LIGHT_ON_SIREN = 12 // grandchild
const OTHER = 20
const UNKNOWN = 99

const PARENTS: ReadonlyMap<number, readonly number[]> = new Map([
  [CAMERA, []],
  [SIREN, [CAMERA]],
  [LIGHT_ON_SIREN, [SIREN, CAMERA]],
  [OTHER, []],
])
const lookup: GrantAncestorLookup = (id) => PARENTS.get(id) ?? null

const device = (deviceId: number): GrantItem => ({ kind: 'device', deviceId })
const ALL: GrantItem = { kind: 'all-devices' }
const feat = (featureId: string): GrantItem => ({
  kind: 'feature',
  featureId,
  effect: 'grant',
})

describe('resolveMethodRole', () => {
  const base = { capRole: undefined, methodRole: undefined } as const

  it('derives: admin stays admin, public stays public', () => {
    expect(resolveMethodRole({ ...base, capScope: 'device', auth: 'admin' }).role).toBe('admin')
    expect(resolveMethodRole({ ...base, capScope: 'system', auth: 'public' }).role).toBe('public')
  })

  it('derives: protected DEVICE method is device, protected SYSTEM method is admin', () => {
    expect(resolveMethodRole({ ...base, capScope: 'device', auth: 'protected' }).role).toBe(
      'device',
    )
    expect(resolveMethodRole({ ...base, capScope: 'system', auth: 'protected' }).role).toBe('admin')
  })

  it('an explicit method label wins over the cap label, which wins over derivation', () => {
    expect(
      resolveMethodRole({
        capScope: 'system',
        auth: 'admin',
        capRole: { feature: 'analytics.faces' },
        methodRole: undefined,
      }),
    ).toEqual({ role: 'feature', featureId: 'analytics.faces' })
    expect(
      resolveMethodRole({
        capScope: 'system',
        auth: 'protected',
        capRole: { feature: 'analytics.faces' },
        methodRole: 'admin',
      }),
    ).toEqual({ role: 'admin' })
  })
})

describe('grantsCoverDevice', () => {
  it('a device item covers the device and its children, not a sibling', () => {
    const items = [device(CAMERA)]
    expect(grantsCoverDevice(items, CAMERA, lookup)).toBe(true)
    expect(grantsCoverDevice(items, SIREN, lookup)).toBe(true)
    expect(grantsCoverDevice(items, LIGHT_ON_SIREN, lookup)).toBe(true)
    expect(grantsCoverDevice(items, OTHER, lookup)).toBe(false)
  })

  it('a child item does not reach its parent', () => {
    expect(grantsCoverDevice([device(SIREN)], CAMERA, lookup)).toBe(false)
  })

  it('unknown parentage fails closed, but an item naming the device itself still covers it', () => {
    expect(grantsCoverDevice([device(CAMERA)], UNKNOWN, lookup)).toBe(false)
    expect(grantsCoverDevice([device(UNKNOWN)], UNKNOWN, lookup)).toBe(true)
    expect(grantsCoverDevice([device(CAMERA)], SIREN, undefined)).toBe(false)
  })

  it('all-devices covers every device, including one the mirror has not seen', () => {
    expect(grantsCoverDevice([ALL], OTHER, lookup)).toBe(true)
    expect(grantsCoverDevice([ALL], UNKNOWN, lookup)).toBe(true)
  })

  it('a feature item covers no device', () => {
    expect(grantsCoverDevice([feat('media.library')], CAMERA, lookup)).toBe(false)
  })
})

describe('roles', () => {
  it('a feature role needs the feature in the effective set', () => {
    const held = new Set(['analytics.faces'])
    expect(grantsHoldRole('feature', 'analytics.faces', held)).toBe(true)
    expect(grantsHoldRole('feature', 'analytics.plates', held)).toBe(false)
    expect(grantsHoldRole('feature', null, held)).toBe(false)
    expect(grantsHoldRole('feature', 'analytics.faces', new Set())).toBe(false)
  })

  it('baseline, device and public are held by anyone; admin by no one', () => {
    const none = new Set<string>()
    expect(grantsHoldRole('baseline', null, none)).toBe(true)
    expect(grantsHoldRole('device', null, none)).toBe(true)
    expect(grantsHoldRole('public', null, none)).toBe(true)
    expect(grantsHoldRole('admin', null, new Set(['a.b']))).toBe(false)
  })
})

describe('schemas', () => {
  it('parses the three items and both accesses, and refuses the retired viewer shape', () => {
    expect(GrantItemSchema.safeParse({ kind: 'device', deviceId: 7 }).success).toBe(true)
    expect(UserAccessSchema.safeParse({ kind: 'admin' }).success).toBe(true)
    expect(UserAccessSchema.safeParse({ kind: 'grants', items: [ALL, feat('x.y')] }).success).toBe(
      true,
    )
    expect(
      UserAccessSchema.safeParse({
        type: 'viewer',
        allow: '*',
        block: [],
        features: [],
      }).success,
    ).toBe(false)
  })

  it('an access travels as one grants row; an admin has none', () => {
    expect(scopesOfAccess({ kind: 'admin' })).toEqual([])
    expect(scopesOfAccess({ kind: 'grants', items: [ALL] })).toEqual([
      { type: 'grants', items: [ALL] },
    ])
  })
})
