/**
 * An owned device is INVISIBLE in the surfaces a scope cannot gate by id
 * (planning#946): the `deviceManager.listAll` enumeration and the event
 * firehose are cut to its owner, admins and grantees, even for an all-devices
 * viewer. An unowned fleet is answered exactly as before.
 *
 * Disarm: drop `dropHiddenOwnedRows` in `projectListAllForPrincipal` or the
 * `ownedHidden` test in `scopedEventVisibility` — the matching rows flip.
 */
import type { DeviceMetaLike, UserScope } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { describe, expect, it } from 'vitest'
import { projectListAllForPrincipal, scopedEventVisibility } from '../principal-visibility.js'

const ALL_DEVICES: readonly UserScope[] = [{ type: 'grants', items: [{ kind: 'all-devices' }] }]

const lookup: DeviceScopeLookup = {
  getAncestors: (id) => (id === 8 ? [7] : []),
  getType: () => 'camera',
  getLocation: () => null,
  getOwner: (id) => (id === 7 ? 'owner' : null),
  getGrantees: (id) => (id === 7 ? ['grantee'] : []),
}

const rows = [{ id: 7 }, { id: 8 }, { id: 9 }]
const fleet: readonly DeviceMetaLike[] = []

function idsFor(userId: string): unknown {
  const out = projectListAllForPrincipal(rows, false, ALL_DEVICES, fleet, { userId, lookup })
  return Array.isArray(out) ? out.map((r: { id: number }) => r.id) : out
}

describe('owned device enumeration', () => {
  it('owned device hidden from an all-devices viewer, with its accessory', () => {
    expect(idsFor('stranger')).toEqual([9])
  })
  it('owner and grantee still enumerate it', () => {
    expect(idsFor('owner')).toEqual([7, 8, 9])
    expect(idsFor('grantee')).toEqual([7, 8, 9])
  })
  it('without an ownership view the answer is untouched', () => {
    expect(projectListAllForPrincipal(rows, false, ALL_DEVICES, fleet)).toEqual(rows)
  })
})

describe('a device whose ownership is not known yet', () => {
  const unwarmed: DeviceScopeLookup = { ...lookup, getOwner: () => undefined }
  const asUser = (userId: string, isAdmin: boolean) =>
    projectListAllForPrincipal(rows, isAdmin, ALL_DEVICES, fleet, { userId, lookup: unwarmed })
  it('is hidden from a scoped user and kept for an admin', () => {
    expect(asUser('stranger', false)).toEqual([])
    expect(asUser('root', true)).toEqual(rows)
    const keep = scopedEventVisibility(
      { id: 'stranger', isAdmin: false, interactive: true, scopes: ALL_DEVICES },
      unwarmed,
    )
    expect(keep?.({ source: { id: 9 }, data: {} })).toBe(false)
  })
})

describe('owned device events', () => {
  const event = (deviceId: number) => ({ source: { id: deviceId }, data: {} })
  const user = (id: string) => ({
    id,
    isAdmin: false,
    interactive: true,
    scopes: ALL_DEVICES,
  })

  it('a broad viewer is not shown events of a device owned by someone else', () => {
    const keep = scopedEventVisibility(user('stranger'), lookup)
    expect(keep?.(event(7))).toBe(false)
    expect(keep?.(event(8))).toBe(false)
    expect(keep?.(event(9))).toBe(true)
  })
  it('the owner and a grantee see them', () => {
    expect(scopedEventVisibility(user('owner'), lookup)?.(event(7))).toBe(true)
    expect(scopedEventVisibility(user('grantee'), lookup)?.(event(8))).toBe(true)
  })
})
