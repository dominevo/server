/**
 * `resolveUserTargets` driven for real with an ownership read that THROWS
 * (planning#946): the unreadable answer fails closed — admins only — and says
 * so, tagged with the device. A healthy read keeps the owner's own targets.
 *
 * Disarm: remove the `catch` around `getDeviceAccess` — the throwing row
 * rejects instead of answering admins only.
 */
import type { IScopedLogger, NcRule } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type NcUserGrant, resolveUserTargets, type UserTargetsHost } from '../build-entries.js'
import type { NcDeviceAccess } from '../device-access.js'
import type { NcTargetRef } from '../dispatcher.js'

const GRANTS: readonly NcUserGrant[] = [
  { id: 'owner', isAdmin: false },
  { id: 'root', isAdmin: true },
]

function target(id: string, ownerUserId: string): NcTargetRef {
  return { id, addonId: 'notifier', name: id, kind: 'push', enabled: true, ownerUserId }
}

interface Logged {
  readonly message: string
  readonly tags: unknown
}

function host(
  getDeviceAccess: (deviceId: number) => Promise<NcDeviceAccess | null>,
  usersWhoSeeDevice: (
    deviceId: number,
    userIds: readonly string[],
  ) => Promise<readonly string[]> = async () => ['owner'],
): {
  readonly host: UserTargetsHost
  readonly warns: Logged[]
} {
  const warns: Logged[] = []
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: (message, context) => warns.push({ message, tags: context?.tags }),
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return {
    warns,
    host: {
      logger,
      now: () => 1_000,
      ownedTargetsAt: Number.NEGATIVE_INFINITY,
      ownedTargetsCache: null,
      userFanoutUnavailableLogged: false,
      userGrantsAt: Number.NEGATIVE_INFINITY,
      userGrantsCache: null,
      deps: {
        listUsers: async () => GRANTS,
        usersWhoSeeDevice,
        getDeviceAccess,
        dispatcher: {
          listTargets: async () => [target('t-owner', 'owner'), target('t-root', 'root')],
        },
      },
    },
  }
}

const RULE: NcRule = {
  id: 'r1',
  name: 'rule',
  enabled: true,
  delivery: 'immediate',
  conditions: {},
  targets: [],
  targetUsers: ['owner', 'root'],
  media: { attach: 'best' },
  throttle: { cooldownSec: 60, scope: 'rule-device' },
  priority: 3,
  createdBy: 'test',
  createdAt: 0,
  updatedAt: 0,
  disabledTargetIds: [],
}

describe('resolveUserTargets with an ownership read', () => {
  it('an ownership that cannot be read notifies admins only, and logs it for the device', async () => {
    const h = host(async () => {
      throw new Error('registry unreachable')
    })
    const targets = await resolveUserTargets(h.host, RULE, 42)
    expect(targets.map((t) => t.targetId)).toEqual(['t-root'])
    expect(h.warns.length).toBe(1)
    expect(h.warns[0]?.tags).toEqual({ deviceId: 42 })
  })

  it('a readable unowned device is decided by the access model', async () => {
    const h = host(async () => null)
    const targets = await resolveUserTargets(h.host, RULE, 42)
    expect(targets.map((t) => t.targetId)).toEqual(['t-owner', 't-root'])
    expect(h.warns).toEqual([])
  })

  it('a user the access model does not list is not notified, an admin still is', async () => {
    const h = host(
      async () => null,
      async () => [],
    )
    const targets = await resolveUserTargets(h.host, RULE, 42)
    expect(targets.map((t) => t.targetId)).toEqual(['t-root'])
  })

  it('an access answer that cannot be read notifies admins only, and logs it for the device', async () => {
    const h = host(
      async () => null,
      async () => {
        throw new Error('hub unreachable')
      },
    )
    const targets = await resolveUserTargets(h.host, RULE, 42)
    expect(targets.map((t) => t.targetId)).toEqual(['t-root'])
    expect(h.warns.length).toBe(1)
    expect(h.warns[0]?.tags).toEqual({ deviceId: 42 })
  })
})
