/**
 * The ownership gate (planning#946): an owned device is visible only to its
 * owner, admins and `sharing` grantees, whatever the caller's scopes say; a
 * device without an owner keeps today's rules exactly.
 *
 * Disarm: drop the `isOwnedDeviceVisible` loop in `authorizeProcedure` —
 * `owned device hidden from all-devices viewer` flips.
 */
import type { CredentialScope } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type AuthPrincipal, authorize } from '../authorize.js'
import { type DeviceScopeLookup, isOwnedDeviceVisible } from '../scope-access.js'
import { installPolicy, removePolicy } from './__fixtures__/feature-policy-fixture.js'

beforeEach(async () => {
  await installPolicy()
})
afterEach(removePolicy)

const ALL_DEVICES: CredentialScope = { type: 'grants', items: [{ kind: 'all-devices' }] }
const ADMIN: CredentialScope = '*'

/** Device 7 is owned by `owner` and shared with `grantee`; 8 is its accessory; 9 is unowned. */
const lookup: DeviceScopeLookup = {
  getAncestors: (id) => (id === 8 ? [7] : []),
  getType: () => 'camera',
  getLocation: () => null,
  getOwner: (id) => (id === 7 ? 'owner' : null),
  getGrantees: (id) => (id === 7 ? ['grantee'] : []),
}

function person(userId: string, scopes: readonly CredentialScope[] = [ALL_DEVICES]): AuthPrincipal {
  return { subjectId: userId, scopes, isAdmin: scopes.includes(ADMIN), interactive: true }
}

function viewOf(
  user: AuthPrincipal,
  deviceId: number,
  withLookup: DeviceScopeLookup | undefined,
): boolean {
  return authorize(user, {
    kind: 'procedure',
    path: 'snapshot.getSnapshot',
    input: { deviceId },
    lookup: withLookup,
  }).ok
}

describe('owned device access', () => {
  it('owner sees owned device', () => {
    expect(viewOf(person('owner'), 7, lookup)).toBe(true)
  })

  it('admin sees owned device', () => {
    expect(viewOf(person('root', [ADMIN]), 7, lookup)).toBe(true)
  })

  it('grantee sees owned device', () => {
    expect(viewOf(person('grantee'), 7, lookup)).toBe(true)
  })

  it('owned device hidden from all-devices viewer', () => {
    expect(viewOf(person('stranger'), 7, lookup)).toBe(false)
  })

  it('an accessory follows its owned parent', () => {
    expect(viewOf(person('stranger'), 8, lookup)).toBe(false)
    expect(viewOf(person('owner'), 8, lookup)).toBe(true)
  })

  it('unowned device unchanged', () => {
    const without = viewOf(person('stranger'), 9, undefined)
    expect(without).toBe(true)
    expect(viewOf(person('stranger'), 9, lookup)).toBe(without)
    const narrow = person('stranger', [
      { type: 'grants', items: [{ kind: 'device', deviceId: 1 }] },
    ])
    expect(viewOf(narrow, 9, lookup)).toBe(viewOf(narrow, 9, undefined))
  })

  it('isOwnedDeviceVisible answers null for an unowned device', () => {
    expect(isOwnedDeviceVisible('stranger', false, 9, lookup)).toBeNull()
    expect(isOwnedDeviceVisible('stranger', false, 7, lookup)).toBe(false)
  })

  it('an ownership not known yet fails closed for a non-admin, open for an admin', () => {
    const unwarmed: DeviceScopeLookup = { ...lookup, getOwner: () => undefined }
    expect(viewOf(person('stranger'), 9, unwarmed)).toBe(false)
    expect(viewOf(person('root', [ADMIN]), 9, unwarmed)).toBe(true)
    expect(isOwnedDeviceVisible('stranger', false, 9, unwarmed)).toBe(false)
    expect(isOwnedDeviceVisible('root', true, 9, unwarmed)).toBe(true)
  })

  it('a share-view link is an explicit grant: it reaches an owned device it names', () => {
    const link: AuthPrincipal = {
      subjectId: 'share',
      scopes: [{ type: 'share-view', grant: { kind: 'grid-view', deviceIds: [7] } }],
      isAdmin: false,
      interactive: false,
    }
    expect(viewOf(link, 7, lookup)).toBe(true)
  })
})
