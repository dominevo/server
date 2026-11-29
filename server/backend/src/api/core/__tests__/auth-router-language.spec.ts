import { describe, expect, it } from 'vitest'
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
})
