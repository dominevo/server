import { describe, expect, it, vi } from 'vitest'
import { sessionHarness } from '../../../auth/__tests__/session-test-harness.js'
import type { AuthenticatedAgent, TrpcContext } from '../../trpc/trpc.context.js'
import { createAuthLimiters } from '../auth-limits.js'
import { createAuthRouter } from '../auth.router.js'

/** `auth.me` tells a user who did not sign in with a passkey which of theirs are bound to an old domain. */

const OLD = {
  credentialId: 'c-old',
  label: 'MacBook',
  createdAt: 1,
  lastUsedAt: null,
  transports: [],
  rpId: 'old.example.com',
  status: 'orphaned' as const,
}
const FINE = {
  ...OLD,
  credentialId: 'c-ok',
  label: 'Phone',
  rpId: 'hub.example.com',
  status: 'current' as const,
}
const UNKNOWN = {
  ...OLD,
  credentialId: 'c-unk',
  label: 'Key',
  rpId: null,
  status: 'unknown' as const,
}

async function setup(method: 'password' | 'passkey', listPasskeys: () => Promise<unknown[]>) {
  const h = sessionHarness([{ id: 'u-alice', username: 'alice', isAdmin: false, password: 'pw' }])
  const registry = {
    ...h.registry,
    getCollection: (name: string) => (name === 'user-passkeys' ? [{ listPasskeys }] : []),
  }
  const { session } = await h.sessions.create({
    userId: 'u-alice',
    lifetimeMs: 60_000,
    refreshable: false,
    method,
  })
  const warn = vi.fn()
  const router = createAuthRouter(h.auth, registry as never, null, undefined, undefined, null, {
    sessions: h.backing,
    limiters: createAuthLimiters(),
    logger: { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
  })
  const user: AuthenticatedAgent = {
    id: 'u-alice',
    username: 'alice',
    isAdmin: false,
    permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
    isApiKey: false,
    interactive: true,
    userDelegated: true,
    sessionId: session.id,
  }
  const ctx: TrpcContext = { user }
  return { me: router.createCaller(ctx), warn }
}

describe('auth.me orphanedPasskeys', () => {
  it('lists the orphaned passkeys after a non-passkey sign-in, and only those', async () => {
    const { me } = await setup('password', async () => [OLD, FINE, UNKNOWN])
    expect((await me.me())?.orphanedPasskeys).toEqual([
      { credentialId: 'c-old', label: 'MacBook', rpId: 'old.example.com' },
    ])
  })

  it('is absent when nothing is orphaned', async () => {
    const { me } = await setup('password', async () => [FINE, UNKNOWN])
    expect((await me.me())?.orphanedPasskeys).toBeUndefined()
  })

  it('is absent after a passkey sign-in', async () => {
    const { me } = await setup('passkey', async () => [OLD])
    expect((await me.me())?.orphanedPasskeys).toBeUndefined()
  })

  it('never fails me when the lookup throws: absent, with a warn that names no credential', async () => {
    const { me, warn } = await setup('password', async () => {
      throw new Error('provider down')
    })
    expect((await me.me())?.orphanedPasskeys).toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('provider down'), {
      tags: { userId: 'u-alice' },
    })
  })
})
