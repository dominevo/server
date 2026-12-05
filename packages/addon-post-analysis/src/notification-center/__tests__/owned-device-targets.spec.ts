/**
 * Who a rule's `targetUsers` may notify about an OWNED device (planning#946):
 * its owner, admins and `sharing` grantees only, read fresh per fire — a revoked
 * grantee stops receiving at once, rules intact. An unowned device keeps the
 * `allowedDevices` rule exactly.
 *
 * Disarm: make `userMayBeToldAbout` skip the `access !== null` branch —
 * `revoked grantee gets no notification` and the owned-stranger row flip.
 */
import { describe, expect, it } from 'vitest'
import type { NcUserGrant } from '../build-entries.js'
import {
  type DeviceAccessReads,
  mayBeNotified,
  type NcDeviceAccess,
  pickUserTargets,
  readDeviceAccess,
} from '../device-access.js'

const ROUTE = { addonId: 'cams', stableId: 'cam-1' }
const GRANTS: readonly NcUserGrant[] = [
  { id: 'owner', isAdmin: false, allowedDevices: {} },
  { id: 'grantee', isAdmin: false, allowedDevices: {} },
  { id: 'stranger', isAdmin: false, allowedDevices: { cams: '*' } },
  { id: 'root', isAdmin: true, allowedDevices: {} },
  { id: 'legacy', isAdmin: false, allowedDevices: { cams: ['cam-1'] } },
]
const TARGETS = new Map<string, readonly string[]>(GRANTS.map((g) => [g.id, [`t-${g.id}`]]))

interface LoggedLine {
  readonly message: string
  readonly tags: unknown
}

function pick(access: NcDeviceAccess | null, users: readonly string[], unreadable = false) {
  const lines: LoggedLine[] = []
  const targets = pickUserTargets({
    deviceId: 42,
    users,
    grants: GRANTS,
    ownedTargets: TARGETS,
    route: ROUTE,
    access,
    accessUnreadable: unreadable,
    logger: { info: (message, context) => lines.push({ message, tags: context?.tags }) },
  })
  return { ids: targets.map((t) => t.targetId), lines }
}

const owned = (grantees: readonly string[]): NcDeviceAccess => ({
  ownedDeviceId: 42,
  ownerUserId: 'owner',
  grantees,
})

const EVERYONE = ['owner', 'grantee', 'stranger', 'root', 'legacy']

describe('owned device notification targets', () => {
  it('grantee with rule gets notification', () => {
    expect(pick(owned(['grantee']), EVERYONE).ids).toEqual(['t-owner', 't-grantee', 't-root'])
  })

  it('revoked grantee gets no notification', () => {
    const { ids, lines } = pick(owned([]), EVERYONE)
    expect(ids).toEqual(['t-owner', 't-root'])
    expect(ids).not.toContain('t-grantee')
    // the drop is logged against the device
    expect(lines.length).toBe(3)
    expect(lines.every((l) => (l.tags as { deviceId: number }).deviceId === 42)).toBe(true)
  })

  it('an all-devices user is not told about a device owned by someone else', () => {
    expect(pick(owned([]), ['stranger']).ids).toEqual([])
    expect(pick(owned([]), ['legacy']).ids).toEqual([])
  })

  it('unowned device keeps the allowedDevices rule exactly', () => {
    expect(pick(null, EVERYONE).ids).toEqual(['t-stranger', 't-root', 't-legacy'])
  })

  it('an unreadable ownership tells admins only', () => {
    expect(pick(null, EVERYONE, true).ids).toEqual(['t-root'])
  })

  it('mayBeNotified: owner, grantee, admin yes; stranger no', () => {
    const access = owned(['grantee'])
    expect(mayBeNotified(access, { id: 'owner', isAdmin: false })).toBe(true)
    expect(mayBeNotified(access, { id: 'grantee', isAdmin: false })).toBe(true)
    expect(mayBeNotified(access, { id: 'x', isAdmin: true })).toBe(true)
    expect(mayBeNotified(access, { id: 'stranger', isAdmin: false })).toBe(false)
    expect(mayBeNotified(null, { id: 'stranger', isAdmin: false })).toBe(true)
  })
})

describe('readDeviceAccess', () => {
  const reads = (
    rows: Record<number, { owner?: string; parent: number | null }>,
  ): DeviceAccessReads => ({
    getDevice: async (id) => {
      const row = rows[id]
      return row === undefined
        ? null
        : {
            ...(row.owner === undefined ? {} : { ownerUserId: row.owner }),
            parentDeviceId: row.parent,
          }
    },
    granteesOf: async (id) => (id === 7 ? ['grantee'] : []),
  })

  it('an accessory follows its owned parent', async () => {
    const access = await readDeviceAccess(
      reads({ 8: { parent: 7 }, 7: { owner: 'owner', parent: null } }),
      8,
    )
    expect(access).toEqual({ ownedDeviceId: 7, ownerUserId: 'owner', grantees: ['grantee'] })
  })

  it('an unowned chain reads null; a cycle ends', async () => {
    expect(await readDeviceAccess(reads({ 9: { parent: null } }), 9)).toBeNull()
    expect(await readDeviceAccess(reads({ 1: { parent: 2 }, 2: { parent: 1 } }), 1)).toBeNull()
  })
})
