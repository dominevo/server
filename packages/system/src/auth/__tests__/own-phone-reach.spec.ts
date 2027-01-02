/**
 * Reach of a person's own phone (D1338). On the methods of `personal-device-self` and
 * `personal-device-app`, a call whose named devices are all the caller's own needs no grant for
 * them. Every other device the input names still needs its grant.
 *
 * Disarm: make `ownPhoneReachOf` return null and the allowed rows fail; drop its owner
 * comparison and the foreign, unowned and unknown rows pass (wrongly); drop the `otherDevices`
 * coverage loop and the camera rows pass (wrongly).
 */
import {
  type CredentialScope,
  type GrantItem,
  METHOD_ACCESS_MAP,
  METHOD_DEVICE_SELECTORS,
  personalDeviceAppCapability,
  personalDeviceSelfCapability,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { type AuthPrincipal, authorize } from '../authorize.js'
import { OTHER_DEVICE_FIELDS, WALKIE_METHODS } from '../own-phone-reach.js'
import { type DeviceScopeLookup } from '../scope-access.js'
import { installPolicy, removePolicy } from './__fixtures__/feature-policy-fixture.js'

beforeEach(async () => {
  await installPolicy()
})
afterEach(removePolicy)

const CAMERA = 5
const OTHER_CAMERA = 6
const OWN_PHONE = 100
const FOREIGN_PHONE = 101
const UNOWNED_PHONE = 102
const UNKNOWN_PHONE = 103

const OWNERS: Readonly<Record<number, string | null>> = {
  [CAMERA]: null,
  [OTHER_CAMERA]: null,
  [OWN_PHONE]: 'me',
  [FOREIGN_PHONE]: 'other',
  [UNOWNED_PHONE]: null,
}

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
  getOwner: (id) => OWNERS[id],
  getGrantees: () => [],
}

const CAMERA_ONLY: readonly GrantItem[] = [{ kind: 'device', deviceId: CAMERA }]

function person(
  subjectId = 'me',
  scopes: readonly CredentialScope[] = [{ type: 'grants', items: [...CAMERA_ONLY] }],
): AuthPrincipal {
  return { subjectId, scopes, isAdmin: false, interactive: true }
}

function ask(
  path: string,
  input: unknown,
  user: AuthPrincipal = person(),
  withLookup: DeviceScopeLookup | null = lookup,
) {
  return authorize(user, {
    kind: 'procedure',
    path,
    input,
    ...(withLookup !== null ? { lookup: withLookup } : {}),
  })
}

const CAPS = ['personal-device-self', 'personal-device-app']
const NAMING_METHODS = Object.entries(METHOD_ACCESS_MAP)
  .filter(([path, meta]) => CAPS.includes(meta.capName) && path in METHOD_DEVICE_SELECTORS)
  .map(([path]) => path)
const OWNER_METHODS = NAMING_METHODS.filter((path) => !WALKIE_METHODS.has(path))
const PHONE_METHODS = OWNER_METHODS.filter((path) => METHOD_ACCESS_MAP[path]?.role !== 'admin')
const OPERATOR_METHODS = OWNER_METHODS.filter((path) => METHOD_ACCESS_MAP[path]?.role === 'admin')

describe('a camera-only person on their own phone', () => {
  it('covers the call, push and registration methods', () => {
    expect(PHONE_METHODS).toEqual(
      expect.arrayContaining([
        'personalDeviceSelf.answerCall',
        'personalDeviceSelf.declineCall',
        'personalDeviceApp.registerPush',
        'personalDeviceApp.updatePush',
        'personalDeviceApp.report',
        'personalDeviceApp.adopt',
        'personalDeviceApp.unregister',
        'personalDeviceApp.unregisterPush',
        'personalDeviceApp.sendSelfTestPush',
        'personalDeviceApp.sendSelfTestCall',
      ]),
    )
  })

  it('leaves the operator methods to an administrator, own phone or not', () => {
    expect(OPERATOR_METHODS).toEqual(
      expect.arrayContaining([
        'personalDeviceApp.getLiveProtocol',
        'personalDeviceApp.sendTestPush',
      ]),
    )
    for (const path of OPERATOR_METHODS) {
      expect(ask(path, { deviceId: OWN_PHONE }).ok, path).toBe(false)
    }
  })

  it.each(PHONE_METHODS)('%s is allowed on the own phone', (path) => {
    expect(ask(path, { deviceId: OWN_PHONE })).toMatchObject({ ok: true })
  })

  it.each(PHONE_METHODS)('%s is refused on every phone that is not provably own', (path) => {
    for (const deviceId of [FOREIGN_PHONE, UNOWNED_PHONE, UNKNOWN_PHONE]) {
      expect(ask(path, { deviceId }), String(deviceId)).toMatchObject({
        ok: false,
        reason: `Device ${deviceId} is not shared with this user`,
      })
    }
  })

  it('leaves every walkie-talkie method to the grant rules', () => {
    const walkie = NAMING_METHODS.filter((path) => /walkie/i.test(path))
    expect(walkie.toSorted()).toEqual([...WALKIE_METHODS].toSorted())
    const everything = person('me', [{ type: 'grants', items: [{ kind: 'all-devices' }] }])
    for (const path of walkie) {
      expect(ask(path, { deviceId: OWN_PHONE }).ok, path).toBe(false)
      expect(ask(path, { deviceId: OWN_PHONE }, everything).ok, path).toBe(true)
    }
  })

  it('is refused without an ownership lookup, or without a subject id', () => {
    const path = 'personalDeviceSelf.answerCall'
    const input = { deviceId: OWN_PHONE }
    const { getOwner: _getOwner, ...ownerless } = lookup
    expect(ask(path, input, person(), null).ok).toBe(false)
    expect(ask(path, input, person(), ownerless).ok).toBe(false)
    expect(ask(path, input, person(''), { ...lookup, getOwner: () => '' }).ok).toBe(false)
  })

  it('reaches no other capability on the own phone', () => {
    expect(ask('snapshot.getSnapshot', { deviceId: OWN_PHONE }).ok).toBe(false)
  })

  it('a share-link view reaches none of it', () => {
    const shared = person('me', [
      { type: 'share-view', grant: { kind: 'grid-view', deviceIds: [CAMERA] } },
      { type: 'grants', items: [...CAMERA_ONLY] },
    ])
    expect(ask('personalDeviceSelf.answerCall', { deviceId: OWN_PHONE }, shared).ok).toBe(false)
  })
})

describe('the other devices an own-phone call names', () => {
  const NAMING: readonly (readonly [string, (id: number) => object])[] = [
    ['personalDeviceApp.sendSelfTestCall', (id) => ({ cameraId: id })],
    ['personalDeviceApp.sendSelfTestPush', (id) => ({ cameraDeviceId: id })],
    ['personalDeviceApp.sendSelfTestPush', (id) => ({ notification: { deviceId: id } })],
    [
      'personalDeviceApp.sendSelfTestPush',
      (id) => ({
        notification: {
          blocks: {
            blocks: [
              { kind: 'text', text: 'Two devices' },
              {
                kind: 'list',
                sections: [{ rows: [{ title: 'No device' }, { title: 'A device', deviceId: id }] }],
              },
            ],
          },
        },
      }),
    ],
  ]

  it.each(NAMING)('%s keeps needing the grant for %o', (path, naming) => {
    const call = (id: number) => ask(path, { deviceId: OWN_PHONE, ...naming(id) })
    expect(call(CAMERA)).toMatchObject({ ok: true })
    for (const id of [OTHER_CAMERA, FOREIGN_PHONE]) {
      expect(call(id), String(id)).toMatchObject({
        ok: false,
        reason: `Device ${id} is not shared with this user`,
      })
    }
  })

  it('a named camera owned by somebody else is refused, grant or not', () => {
    const owned = { ...lookup, getOwner: (id: number) => (id === CAMERA ? 'other' : OWNERS[id]) }
    const input = { deviceId: OWN_PHONE, cameraDeviceId: CAMERA }
    expect(ask('personalDeviceApp.sendSelfTestPush', input, person(), owned).ok).toBe(false)
  })

  it('device 0, how the centre says "no device", names nothing', () => {
    const input = { deviceId: OWN_PHONE, notification: { deviceId: 0 } }
    expect(ask('personalDeviceApp.sendSelfTestPush', input).ok).toBe(true)
  })

  /** A device id is a number; a relay's own id, a string, is not one. */
  function isNumeric(schema: unknown): boolean {
    return !JSON.stringify(schema).includes('"type":"string"')
  }

  /**
   * A new input field that names a device has to be decided here: judged as a grant
   * (`OTHER_DEVICE_FIELDS`), or listed as the walkie-talkie target, which is outside this rule.
   */
  it('every device-naming input field of the two capabilities is known', () => {
    const found = new Set<string>()
    const walk = (node: unknown, path: string): void => {
      if (node === null || typeof node !== 'object') return
      for (const [key, value] of Object.entries(node)) {
        if (key === 'properties' && value !== null && typeof value === 'object') {
          for (const [name, child] of Object.entries(value)) {
            const at = path === '' ? name : `${path}.${name}`
            if (/(deviceIds?|cameraIds?)$/i.test(name) && isNumeric(child)) found.add(at)
            walk(child, at)
          }
        } else {
          walk(value, path)
        }
      }
    }
    for (const cap of [personalDeviceSelfCapability, personalDeviceAppCapability]) {
      for (const declared of Object.values(cap.methods)) {
        if ('internal' in declared && declared.internal === true) continue
        walk(z.toJSONSchema(declared.input, { io: 'input', unrepresentable: 'any' }), '')
      }
    }
    const judged = OTHER_DEVICE_FIELDS.map((field) => field.join('.'))
    const known = ['deviceId', 'target.deviceId', ...judged]
    expect([...found].filter((field) => !known.includes(field))).toEqual([])
  })
})
