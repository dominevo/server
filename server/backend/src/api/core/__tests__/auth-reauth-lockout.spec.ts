/**
 * planning#1014 review: the two password RE-checks of a signed-in user — `changeOwnPassword`
 * and the break-glass move — spend and honour the SAME per-account failure bucket as sign-in.
 * Without it a stolen session could guess the password at the speed of the hash.
 *
 * Disarm: drop `assertAccountNotLocked` / `recordAccountFailure` from `changeOwnPassword` -> the
 * lock-out case resolves; drop the guard install in `createAuthRouter` or its use in
 * `transferBreakGlass` -> the transfer lock-out case never refuses. Allow `newUsername` outside
 * the seed password -> the rename case resolves.
 */
import {
  AuthManager,
  localAuthRecordKinds,
  setAccountFailureGuard,
  staticJwtSigningKey,
  UserManager,
} from '@dominevo/server/system'
import { makeInMemoryRecords, readErrorI18n } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { sessionHarness } from '../../../auth/__tests__/session-test-harness.js'
import { HandoffCodeService } from '../../../core/auth/handoff-code.service.js'
import type { AuthenticatedAgent, TrpcContext } from '../../trpc/trpc.context.js'
import { createAuthLimiters } from '../auth-limits.js'
import { createAuthRouter } from '../auth.router.js'

const LOCKOUT_AFTER = 20

function routerOver(users: Parameters<typeof sessionHarness>[0]) {
  const h = sessionHarness(users)
  const limiters = createAuthLimiters()
  const router = createAuthRouter(
    h.auth,
    h.registry as never,
    null,
    new HandoffCodeService(),
    undefined,
    null,
    { sessions: h.backing, limiters },
  )
  const anon = router.createCaller({ user: null })
  const as = (token: string) => {
    const payload = h.auth.verifyToken(token)
    const user: AuthenticatedAgent = {
      id: payload.userId ?? '',
      username: payload.username ?? '',
      isAdmin: payload.isAdmin,
      permissions: { isAdmin: payload.isAdmin, allowedProviders: '*', allowedDevices: {} },
      isApiKey: false,
      interactive: true,
      userDelegated: true,
      ...(payload.isAdmin ? { scopes: ['*'] } : {}),
      ...(payload.sid !== undefined ? { sessionId: payload.sid } : {}),
    }
    const ctx: TrpcContext = { user }
    return router.createCaller(ctx)
  }
  return { anon, as, limiters }
}

async function refusalOf(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => null,
    (err: unknown) => err,
  )
}

afterEach(() => setAccountFailureGuard(null))

describe('changeOwnPassword re-auth', () => {
  it('locks the caller out after repeated wrong passwords; a correct one is then refused', async () => {
    const { anon, as } = routerOver([
      { id: 'u-ann', username: 'ann', isAdmin: false, password: 'ann-secret-1' },
    ])
    const first = await anon.login({ username: 'ann', password: 'ann-secret-1' })
    const me = as(first.token)
    for (let i = 0; i < LOCKOUT_AFTER; i += 1) {
      const wrong = await refusalOf(
        me.changeOwnPassword({ currentPassword: `wrong-${i}`, newPassword: 'new-secret-9' }),
      )
      expect(readErrorI18n(wrong)?.code).toBe('auth.password-incorrect')
    }
    const locked = await refusalOf(
      me.changeOwnPassword({ currentPassword: 'ann-secret-1', newPassword: 'new-secret-9' }),
    )
    expect(locked).toMatchObject({ code: 'TOO_MANY_REQUESTS' })
    // Nothing moved: the old password still signs in once the window passes (checked on the user).
  })

  it('a non-admin signed-in user cannot rename itself through it', async () => {
    const { anon, as } = routerOver([
      { id: 'u-ann', username: 'ann', isAdmin: false, password: 'ann-secret-1' },
    ])
    const first = await anon.login({ username: 'ann', password: 'ann-secret-1' })
    const refusal = await refusalOf(
      as(first.token).changeOwnPassword({
        currentPassword: 'ann-secret-1',
        newPassword: 'new-secret-9',
        newUsername: 'annie',
      }),
    )
    expect(readErrorI18n(refusal)?.code).toBe('auth.rename-not-allowed')
    await expect(anon.login({ username: 'ann', password: 'ann-secret-1' })).resolves.toMatchObject({
      sessionId: expect.any(String),
    })
  })
})

describe('break-glass move re-auth', () => {
  it('shares the sign-in bucket: wrong passwords lock the actor out, a correct one is refused', async () => {
    routerOver([]) // constructing the router installs the guard over its limiters
    const memory = makeInMemoryRecords('local-auth')
    await memory.records.declare(localAuthRecordKinds)
    const auth = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('s'))
    const users = new UserManager(
      { usersKind: memory.records.kind(localAuthRecordKinds.users) },
      auth,
      { warn: () => {}, info: () => {} },
    )
    const boss = await users.create({
      username: 'boss',
      password: 'boss-secret-1',
      isAdmin: true,
      breakGlass: true,
    })
    const ann = await users.create({ username: 'ann', password: 'ann-secret-1', isAdmin: true })
    for (let i = 0; i < LOCKOUT_AFTER; i += 1) {
      const wrong = await refusalOf(users.transferBreakGlass(ann.id, boss.id, `wrong-${i}`))
      expect(readErrorI18n(wrong)?.code).toBe('auth.password-incorrect')
    }
    const locked = await refusalOf(users.transferBreakGlass(ann.id, boss.id, 'boss-secret-1'))
    expect(locked).toMatchObject({ code: 'TOO_MANY_REQUESTS' })
    expect((await users.findById(boss.id))?.breakGlass).toBe(true)
    expect((await users.findById(ann.id))?.breakGlass).toBe(false)
  })
})
