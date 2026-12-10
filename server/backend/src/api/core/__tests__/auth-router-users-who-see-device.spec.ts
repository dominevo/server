/**
 * `auth.usersWhoSeeDevice` — the one answer the notification centre asks ("which of these
 * users may see device D"), decided by the SAME matcher the API enforces (`deviceAccessOf`,
 * D921/D1130) over each stored user's grant scopes (planning#1067).
 *
 * Disarm: answer from anything but `deviceAccessOf(...).view` (for instance read the retired
 * `allowedDevices`) and the "outside the grant" case fails.
 */
import { CapabilityRegistry, staticJwtSigningKey } from '@dominevo/server/system'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { userManagementCapability } from '@dominevo/types'
import type { IScopedLogger, UserScope } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { AuthService } from '../../../core/auth/auth.service.js'
import type { AuthenticatedAgent, TrpcContext } from '../../trpc/trpc.context.js'
import { createAuthLimiters } from '../auth-limits.js'
import { createAuthRouter } from '../auth.router.js'

const INSIDE = 5
const OUTSIDE = 9

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
}

function stored(id: string, isAdmin: boolean, scopes: readonly UserScope[]) {
  return { id, username: id, isAdmin, scopes, disabled: false }
}

const USERS = [
  stored('ann', false, [{ type: 'grants', items: [{ kind: 'device', deviceId: INSIDE }] }]),
  stored('bob', false, [{ type: 'grants', items: [{ kind: 'all-devices' }] }]),
  stored('none', false, [{ type: 'grants', items: [] }]),
  stored('root', true, []),
]

function noopLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

function caller(admin = true) {
  const registry = new CapabilityRegistry(noopLogger())
  registry.ready()
  registry.declareCapability(userManagementCapability)
  registry.registerProvider('user-management', 'local-auth', { listUsers: async () => USERS })
  const router = createAuthRouter(
    new AuthService({ get: () => undefined }, undefined, staticJwtSigningKey('unit-test-secret')),
    registry,
    null,
    undefined,
    undefined,
    null,
    { limiters: createAuthLimiters() },
  )
  const user: AuthenticatedAgent = {
    id: 'mesh',
    username: 'mesh',
    isAdmin: admin,
    permissions: { isAdmin: admin, allowedProviders: '*', allowedDevices: {} },
    isApiKey: false,
    interactive: false,
    scopes: admin ? ['*'] : [],
  }
  const ctx: TrpcContext = { user, deviceScopeLookup: lookup }
  return router.createCaller(ctx)
}

describe('auth.usersWhoSeeDevice', () => {
  const ids = ['ann', 'bob', 'none', 'root', 'ghost']

  it('allows a device inside the grant and refuses one outside it', async () => {
    const inside = await caller().usersWhoSeeDevice({
      deviceId: INSIDE,
      userIds: ids,
    })
    expect([...inside.userIds].sort()).toEqual(['ann', 'bob', 'root'])
    const outside = await caller().usersWhoSeeDevice({
      deviceId: OUTSIDE,
      userIds: ids,
    })
    expect([...outside.userIds].sort()).toEqual(['bob', 'root'])
  })

  it('is admin-only', async () => {
    await expect(
      caller(false).usersWhoSeeDevice({ deviceId: INSIDE, userIds: ids }),
    ).rejects.toThrow()
  })
})
