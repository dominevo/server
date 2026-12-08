import { describe, expect, it, vi } from 'vitest'
import { readErrorI18n } from '@dominevo/types'
import type { IScopedLogger } from '@dominevo/types'
import { type HarnessUser, sessionHarness } from '../../../auth/__tests__/session-test-harness.js'
import { HandoffCodeService } from '../../../core/auth/handoff-code.service.js'
import { createAuthLimiters } from '../auth-limits.js'
import { createAuthRouter } from '../auth.router.js'

/**
 * The public first-administrator flow (D1141): `onboardingStatus` answers while no admin
 * exists, `createFirstAdmin` makes the admin and signs them in, and both close the moment
 * an administrator exists. The atomicity itself is pinned on the manager
 * (`user-manager-first-admin.spec.ts`); this spec pins the procedures around it.
 */

function setup(users: HarnessUser[] = []) {
  const h = sessionHarness(users)
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    withTags: () => logger,
    child: () => logger,
  }
  const router = createAuthRouter(
    h.auth,
    // Type boundary: the harness registry implements the slice the router reads.
    h.registry as never,
    null,
    new HandoffCodeService(),
    undefined,
    null,
    {
      sessions: h.backing,
      limiters: createAuthLimiters(),
      // Type boundary: the scoped logger's full surface is not exercised here.
      logger: logger as unknown as IScopedLogger,
    },
  )
  return { ...h, logger, anon: router.createCaller({ user: null }) }
}

async function refusalOf(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => null,
    (err: unknown) => err,
  )
}

describe('first administrator', () => {
  it('a hub with no user needs an admin; with one, it does not', async () => {
    expect(await setup().anon.onboardingStatus()).toEqual({ needsAdmin: true })
    const withAdmin = setup([{ id: 'u1', username: 'ann', isAdmin: true, password: 'secret-pw1' }])
    expect(await withAdmin.anon.onboardingStatus()).toEqual({ needsAdmin: false })
  })

  it('createFirstAdmin signs the new admin in, like a login, and logs without the password', async () => {
    const { anon, auth, logger } = setup()
    const session = await anon.createFirstAdmin({
      username: 'boss',
      password: 'a-real-password',
      refreshable: true,
    })
    expect(session.user).toMatchObject({ username: 'boss', isAdmin: true })
    expect(auth.verifyToken(session.token).isAdmin).toBe(true)
    expect(session.sessionId).toEqual(expect.any(String))
    expect(session.refreshToken).toEqual(expect.any(String))
    expect(await anon.onboardingStatus()).toEqual({ needsAdmin: false })
    await expect(
      anon.login({ username: 'boss', password: 'a-real-password' }),
    ).resolves.toMatchObject({ user: { username: 'boss' } })

    const logged = JSON.stringify(logger.info.mock.calls)
    expect(logged).toContain('First administrator created')
    expect(logged).toContain('boss')
    for (const level of [logger.debug, logger.info, logger.warn, logger.error]) {
      expect(JSON.stringify(level.mock.calls)).not.toContain('a-real-password')
    }
  })

  it('a second call is refused with a typed reason, and the refusal is logged', async () => {
    const { anon, logger } = setup()
    await anon.createFirstAdmin({ username: 'boss', password: 'a-real-password' })
    const refusal = await refusalOf(
      anon.createFirstAdmin({ username: 'intruder', password: 'another-pass' }),
    )
    expect(readErrorI18n(refusal)?.code).toBe('auth.onboarding-closed')
    expect(JSON.stringify(logger.warn.mock.calls)).toContain('admin-exists')
  })

  it('a hub that already has an admin refuses', async () => {
    const { anon } = setup([
      { id: 'u-admin', username: 'admin', isAdmin: true, password: 'changeme' },
    ])
    const refusal = await refusalOf(
      anon.createFirstAdmin({ username: 'boss', password: 'a-real-password' }),
    )
    expect(readErrorI18n(refusal)?.code).toBe('auth.onboarding-closed')
  })

  it('a name held by a non-admin refuses with its own typed reason, and creates nothing', async () => {
    const { anon, logger } = setup([
      { id: 'u-guest', username: 'guest', isAdmin: false, password: 'guest-secret' },
    ])
    expect(await anon.onboardingStatus()).toEqual({ needsAdmin: true })
    const refusal = await refusalOf(
      anon.createFirstAdmin({ username: 'guest', password: 'a-real-password' }),
    )
    expect(readErrorI18n(refusal)?.code).toBe('auth.username-taken')
    expect(JSON.stringify(logger.warn.mock.calls)).toContain('username-taken')
    expect(await anon.onboardingStatus()).toEqual({ needsAdmin: true })
  })

  it('validates the name and the password before anything is created', async () => {
    const { anon } = setup()
    await expect(
      anon.createFirstAdmin({ username: '   ', password: 'a-real-password' }),
    ).rejects.toThrow()
    await expect(anon.createFirstAdmin({ username: 'boss', password: 'short' })).rejects.toThrow()
    expect(await anon.onboardingStatus()).toEqual({ needsAdmin: true })
  })

  it('a seeded-default-password hub keeps today flow: seed login signs in, no onboarding', async () => {
    const { anon } = setup([
      { id: 'u-admin', username: 'admin', isAdmin: true, password: 'changeme' },
    ])
    expect(await anon.onboardingStatus()).toEqual({ needsAdmin: false })
    await expect(anon.login({ username: 'admin', password: 'changeme' })).resolves.toMatchObject({
      user: { username: 'admin', isAdmin: true },
    })
  })
})
