/**
 * A person's grant items (planning#857 P2, D1130): how a method's label is
 * resolved, which devices a list covers (children follow their parent, unknown
 * parentage fails closed, `all-devices` also covers a device added later) and
 * which `app` items open a method.
 */
import { describe, expect, it } from 'vitest'
import {
  type GrantAncestorLookup,
  type GrantItem,
  GrantItemSchema,
  grantsCoverDevice,
  grantsHoldApp,
  grantsHoldRole,
  appsOfGrants,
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
const app = (addonId: string): GrantItem => ({ kind: 'app', addonId })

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
        capRole: { app: 'pipeline-analytics' },
        methodRole: undefined,
      }),
    ).toEqual({ role: 'app', appAddonId: 'pipeline-analytics' })
    expect(
      resolveMethodRole({
        capScope: 'system',
        auth: 'protected',
        capRole: { app: 'pipeline-analytics' },
        methodRole: 'admin',
      }),
    ).toEqual({ role: 'admin', appAddonId: null })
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

  it('an app item covers no device', () => {
    expect(grantsCoverDevice([app('media-library')], CAMERA, lookup)).toBe(false)
  })
})

describe('app items and roles', () => {
  it('an app role needs the app item of its addon', () => {
    const items = [app('pipeline-analytics')]
    expect(grantsHoldApp(items, 'pipeline-analytics')).toBe(true)
    expect(grantsHoldApp(items, 'media-library')).toBe(false)
    expect(grantsHoldRole(items, 'app', 'pipeline-analytics')).toBe(true)
    expect(grantsHoldRole(items, 'app', 'media-library')).toBe(false)
    expect(grantsHoldRole(items, 'app', null)).toBe(false)
  })

  it('baseline, device and public are held by anyone; admin by no grant list', () => {
    expect(grantsHoldRole([], 'baseline', null)).toBe(true)
    expect(grantsHoldRole([], 'device', null)).toBe(true)
    expect(grantsHoldRole([], 'public', null)).toBe(true)
    expect(grantsHoldRole([ALL, app('x')], 'admin', null)).toBe(false)
  })

  it('appsOfGrants lists each addon once', () => {
    expect(appsOfGrants([app('a'), ALL, app('b'), app('a')])).toEqual(['a', 'b'])
  })
})

describe('schemas', () => {
  it('parses the three items and both accesses, and refuses the retired viewer shape', () => {
    expect(GrantItemSchema.safeParse({ kind: 'device', deviceId: 7 }).success).toBe(true)
    expect(UserAccessSchema.safeParse({ kind: 'admin' }).success).toBe(true)
    expect(UserAccessSchema.safeParse({ kind: 'grants', items: [ALL, app('x')] }).success).toBe(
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
