/**
 * What a device credential may call on the personal-device caps (planning#1305).
 *
 * A credential is granted a capability WHOLE, so the seven calls a phone or watch makes about itself
 * (walkie, answer, decline, call pass) are their own cap, `personal-device-self`; `personal-device-app`
 * (register, adopt, unregister, push, pairing) is never granted. Cutting the call to the
 * credential's own device is the provider's gate (`personal-push-service.spec.ts`), and so is
 * serving `callPass` to a signed-in person only (`call-pass-method.spec.ts`).
 *
 * Disarm: remove `personal-device-self` from DEVICE_EXTENSION_GRANTS / WATCH_EXTENSION_GRANTS and the
 * allowed rows fail; add `personal-device-app` to either and the refused rows fail; remove it from
 * PERSON_MINTABLE_CAPABILITIES and the person-cut rows fail.
 */
import type { CredentialScope, UserScope } from '@dominevo/types'
import { DEVICE_EXTENSION_SCOPE } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { describe, expect, it } from 'vitest'
import { authorizeProcedureFor } from '../../api/trpc/device-access.js'
import type { AuthenticatedAgent } from '../../api/trpc/trpc.context.js'
import { DEVICE_EXTENSION_GRANTS, WATCH_EXTENSION_GRANTS } from '../device-credential.js'
import { deviceCredentialScopes } from '../device-credential.js'

const SELF_METHODS = [
  'personalDeviceSelf.walkieTargets',
  'personalDeviceSelf.walkieStart',
  'personalDeviceSelf.walkieRelease',
  'personalDeviceSelf.setWalkieDnd',
  'personalDeviceSelf.answerCall',
  'personalDeviceSelf.declineCall',
  'personalDeviceSelf.callPass',
] as const

const APP_METHODS = [
  'personalDeviceApp.register',
  'personalDeviceApp.adopt',
  'personalDeviceApp.unregister',
  'personalDeviceApp.unregisterPush',
  'personalDeviceApp.registerPush',
  'personalDeviceApp.createWatchPairing',
] as const

const CREDENTIALS = [
  ['phone', [DEVICE_EXTENSION_SCOPE, ...DEVICE_EXTENSION_GRANTS]],
  ['watch', [DEVICE_EXTENSION_SCOPE, ...WATCH_EXTENSION_GRANTS]],
] as const

const ALL_DEVICES: readonly UserScope[] = [{ type: 'grants', items: [{ kind: 'all-devices' }] }]

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'phone',
  getLocation: () => null,
  // 6610 is alice's own personal device; 7001 belongs to bob.
  getOwner: (id) => (id === 7001 ? 'bob' : 'alice'),
  getGrantees: () => [],
}

function credential(scopes: readonly CredentialScope[], deviceBinding: number): AuthenticatedAgent {
  return {
    id: 'alice',
    username: `token:device ${deviceBinding}`,
    isAdmin: false,
    permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
    isApiKey: true,
    scopes,
    interactive: false,
    userDelegated: false,
    deviceBinding,
    liveViewOwner: { isAdmin: false, scopes: ALL_DEVICES },
  }
}

function verdict(user: AuthenticatedAgent, path: string, deviceId: number) {
  return authorizeProcedureFor(user, path, { deviceId }, lookup)
}

describe.each(CREDENTIALS)('a %s device credential', (_kind, scopes) => {
  const user = credential(scopes, 6610)

  it.each(SELF_METHODS)('may call %s on its own device', (path) => {
    const v = verdict(user, path, 6610)
    expect(v.ok, JSON.stringify(v)).toBe(true)
  })

  it.each(SELF_METHODS)('is refused %s on a device its owner does not own', (path) => {
    expect(verdict(user, path, 7001).ok).toBe(false)
  })

  it.each(APP_METHODS)('is refused %s even on its own device', (path) => {
    expect(verdict(user, path, 6610).ok).toBe(false)
  })
})

describe('a user session is unaffected', () => {
  const session: AuthenticatedAgent = {
    id: 'alice',
    username: 'alice',
    isAdmin: false,
    permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
    isApiKey: false,
    scopes: ALL_DEVICES,
    interactive: true,
    userDelegated: false,
  }
  it("still reaches register and every self call on its own device, and not another person's", () => {
    for (const path of [...APP_METHODS, ...SELF_METHODS]) {
      expect(authorizeProcedureFor(session, path, { deviceId: 6610 }, lookup).ok, path).toBe(true)
      if (path === 'personalDeviceApp.register') continue // it names no device
      expect(authorizeProcedureFor(session, path, { deviceId: 7001 }, lookup).ok, path).toBe(false)
    }
  })
})

describe('the credential is cut to what the owner holds', () => {
  const owner = { isAdmin: false, scopes: [] as UserScope[] }
  it('a person with no grants row for the cap still gets the self cap (baseline methods)', () => {
    const cut = deviceCredentialScopes(
      {
        ...owner,
        scopes: [
          {
            type: 'capability',
            target: 'personal-device-self',
            access: ['view', 'create'],
          },
        ],
      },
      'phone',
    )
    expect(cut).toContainEqual({
      type: 'capability',
      target: 'personal-device-self',
      access: ['view', 'create'],
    })
  })

  it('an admin owner credential never carries the app cap', () => {
    for (const surface of ['phone', 'watch'] as const) {
      const cut = deviceCredentialScopes({ isAdmin: true, scopes: [] }, surface)
      expect(JSON.stringify(cut)).not.toContain('personal-device-app')
    }
  })
})
