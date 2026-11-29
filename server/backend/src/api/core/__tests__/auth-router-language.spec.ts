import {
  attachUserManagementInternal,
  getUserManagementInternal,
  type UserManagementInternal,
} from '@dominevo/server/system'
import { describe, expect, it, vi } from 'vitest'
import { sessionHarness } from '../../../auth/__tests__/session-test-harness.js'
import type { AuthenticatedAgent, TrpcContext } from '../../trpc/trpc.context.js'
import { createAuthLimiters } from '../auth-limits.js'
import { createAuthRouter } from '../auth.router.js'

/**
 * The profile language (i18n 2.5): the signed-in user reads it on `auth.me`
 * and changes it with `auth.setOwnLanguage` - their own, never another's.
 */
function setup() {
  const users = [
    {
      id: 'u-alice',
      username: 'alice',
      isAdmin: false,
      password: 'pw-alice-1',
    },
    { id: 'u-bob', username: 'bob', isAdmin: false, password: 'pw-bob-1' },
  ]
  const h = sessionHarness(users)
  const router = createAuthRouter(h.auth, h.registry as never, null, undefined, undefined, null, {
    sessions: h.backing,
    limiters: createAuthLimiters(),
  })
  const as = (id: string, username: string) => {
    const user: AuthenticatedAgent = {
      id,
      username,
      isAdmin: false,
      permissions: {
        isAdmin: false,
        allowedProviders: '*',
        allowedDevices: {},
      },
      isApiKey: false,
      interactive: true,
      userDelegated: true,
    }
    const ctx: TrpcContext = { user }
    return router.createCaller(ctx)
  }
  return { alice: as('u-alice', 'alice'), bob: as('u-bob', 'bob') }
}

describe('auth profile language', () => {
  it('is absent on me until chosen', async () => {
    const { alice } = setup()
    expect((await alice.me())?.language).toBeUndefined()
  })

  it('setOwnLanguage stores it for the caller only and me reads it back', async () => {
    const { alice, bob } = setup()
    expect(await alice.setOwnLanguage({ language: 'it' })).toEqual({
      language: 'it',
    })
    expect((await alice.me())?.language).toBe('it')
    expect((await bob.me())?.language).toBeUndefined()
  })

  it('null clears the choice', async () => {
    const { alice } = setup()
    await alice.setOwnLanguage({ language: 'it' })
    expect(await alice.setOwnLanguage({ language: null })).toEqual({
      language: null,
    })
    expect((await alice.me())?.language).toBeUndefined()
  })

  it('refuses a language outside the registry', async () => {
    const { alice } = setup()
    await expect(alice.setOwnLanguage({ language: 'xx' as never })).rejects.toThrow()
  })

  it('me never throws when the language lookup fails: not chosen, and a warn is logged', async () => {
    const users = [{ id: 'u-alice', username: 'alice', isAdmin: false, password: 'pw-alice-1' }]
    const h = sessionHarness(users)
    const real = getUserManagementInternal(h.userManagement)
    if (real === null) throw new Error('harness has no internal')
    const failing: UserManagementInternal = {
      ...real,
      language: {
        get: async () => {
          throw new Error('store down')
        },
        set: async () => undefined,
      },
    }
    const provider = attachUserManagementInternal({ listUsers: async () => users }, failing)
    const registry = { ...h.registry, getSingleton: () => provider }
    const warn = vi.fn()
    const logger = { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }
    const router = createAuthRouter(h.auth, registry as never, null, undefined, undefined, null, {
      sessions: h.backing,
      limiters: createAuthLimiters(),
      logger: { ...logger, withTags: () => logger, child: () => logger } as never,
    })
    const user: AuthenticatedAgent = {
      id: 'u-alice',
      username: 'alice',
      isAdmin: false,
      permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
      isApiKey: false,
      interactive: true,
      userDelegated: true,
    }
    const me = await router.createCaller({ user }).me()
    expect(me?.username).toBe('alice')
    expect(me?.language).toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('store down'), {
      tags: { userId: 'u-alice' },
    })
  })
})
