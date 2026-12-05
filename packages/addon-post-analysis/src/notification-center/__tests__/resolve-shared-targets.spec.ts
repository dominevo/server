/**
 * Shared notification targets in the rule fan-out (planning#946): a user's personal rule reaches
 * the targets they own AND the ones shared with them; a revoked share stops it at once (the share
 * is read fresh for every fire); the rule is never touched. The admin rule keeps delivering to the
 * target the migration assigned to the break-glass admin.
 *
 * Disarm: drop `shared` from `targetIdsOf` in device-access.ts — the shared-target rows fail.
 */
import type { IScopedLogger, NcRule } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type NcUserGrant, resolveUserTargets, type UserTargetsHost } from '../build-entries.js'
import type { NcTargetRef } from '../dispatcher.js'

const GRANTS: readonly NcUserGrant[] = [
  { id: 'bob', isAdmin: false, allowedDevices: { cams: '*' } },
  { id: 'blind', isAdmin: false, allowedDevices: {} },
  { id: 'root', isAdmin: true, allowedDevices: {} },
]

function target(id: string, ownerUserId: string, enabled = true): NcTargetRef {
  return {
    id,
    addonId: 'notifier',
    name: id,
    kind: 'push',
    enabled,
    ownerUserId,
  }
}

const logger: IScopedLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
  withTags: () => logger,
}

/** Who each user has had shared with them, changeable between two fires. */
function world(shares: Record<string, string[]>): {
  readonly host: UserTargetsHost
  readonly shares: Record<string, string[]>
} {
  return {
    shares,
    host: {
      deviceRouteCache: new Map(),
      logger,
      now: () => 1_000,
      ownedTargetsAt: Number.NEGATIVE_INFINITY,
      ownedTargetsCache: null,
      userFanoutUnavailableLogged: false,
      userGrantsAt: Number.NEGATIVE_INFINITY,
      userGrantsCache: null,
      deps: {
        listUsers: async () => GRANTS,
        getDeviceRoute: async () => ({ addonId: 'cams', stableId: 'cam-1' }),
        getDeviceAccess: async () => null,
        getSharedTargetIds: async (userId) => shares[userId] ?? [],
        dispatcher: {
          listTargets: async () => [
            target('t-bob', 'bob'),
            // The household channel: a legacy global target the migration gave to the admin.
            target('t-house', 'root'),
            target('t-off', 'root', false),
          ],
        },
      },
    },
  }
}

function ruleFor(...targetUsers: string[]): NcRule {
  return {
    id: 'r1',
    name: 'rule',
    enabled: true,
    delivery: 'immediate',
    conditions: {},
    targets: [],
    targetUsers,
    media: { attach: 'best' },
    throttle: { cooldownSec: 60, scope: 'rule-device' },
    priority: 3,
    createdBy: 'test',
    createdAt: 0,
    updatedAt: 0,
    disabledTargetIds: [],
  }
}

const idsOf = async (w: ReturnType<typeof world>, rule: NcRule): Promise<string[]> =>
  (await resolveUserTargets(w.host, rule, 42)).map((t) => t.targetId).sort()

describe('resolveUserTargets with shared targets', () => {
  it('personal rule fans out to a target shared with the user, besides their own', async () => {
    const w = world({ bob: ['t-house'] })
    expect(await idsOf(w, ruleFor('bob'))).toEqual(['t-bob', 't-house'])
  })

  it('revoked target share stops the fan-out at once, the rule intact', async () => {
    const w = world({ bob: ['t-house'] })
    const rule = ruleFor('bob')
    expect(await idsOf(w, rule)).toEqual(['t-bob', 't-house'])
    w.shares['bob'] = []
    expect(await idsOf(w, rule)).toEqual(['t-bob'])
    expect(rule.targetUsers).toEqual(['bob'])
  })

  it('a shared target that is disabled or gone is not reached', async () => {
    const w = world({ bob: ['t-off', 't-deleted'] })
    expect(await idsOf(w, ruleFor('bob'))).toEqual(['t-bob'])
  })

  it('a shared target is still not delivered to a user who may not be told about the device', async () => {
    const w = world({ blind: ['t-house'] })
    expect(await idsOf(w, ruleFor('blind'))).toEqual([])
  })

  it('the admin rule still delivers to the migrated target, once', async () => {
    const w = world({ root: ['t-house'] })
    expect(await idsOf(w, ruleFor('root'))).toEqual(['t-house'])
  })
})
