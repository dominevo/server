/**
 * A disabled user gets no session from ANY mint leg, and an existing session is neither continued
 * nor refreshed (planning#857 P3): `mintForRecord`, `continueSession` and `refresh` share one check.
 *
 * Disarm: drop `assertEnabled` from `continueSession` -> the continue case resolves; drop the
 * `user-disabled` checks from `refresh` -> the refresh case resolves and spends the token.
 */
import { readErrorI18n } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  createSessionMinter,
  SessionRefreshRefusedError,
  type OpenedSession,
  type SessionBacking,
  type SessionUserRecord,
} from '../session-mint.js'

const SESSION: OpenedSession = {
  id: 's1',
  userId: 'u1',
  expiresAt: Date.now() + 3_600_000,
}

function harness(initial: SessionUserRecord) {
  let record = initial
  let rotations = 0
  const backing: SessionBacking = {
    open: async () => ({ session: SESSION, refreshToken: 'r1' }),
    peek: () => SESSION,
    revoke: async () => true,
    extend: async () => SESSION,
    rotate: async () => {
      rotations += 1
      return { ok: true, session: SESSION, refreshToken: 'r2' }
    },
    accessSec: () => 600,
  }
  const minter = createSessionMinter({
    signer: { signToken: () => 'signed' },
    directory: () => ({ listUsers: async () => [record] }),
    sessions: () => backing,
  })
  return {
    minter,
    rotations: () => rotations,
    set: (next: Partial<SessionUserRecord>) => {
      record = { ...record, ...next }
    },
  }
}

const USER: SessionUserRecord = { id: 'u1', username: 'ann', isAdmin: false }

async function failure(p: Promise<unknown>): Promise<unknown> {
  try {
    await p
    return null
  } catch (error: unknown) {
    return error
  }
}

describe('a disabled user and the session mint', () => {
  it('mints for an enabled user, refuses the disabled one with a typed reason', async () => {
    const h = harness(USER)
    await expect(h.minter.mintForUserId('u1', { method: 'password' })).resolves.toBeDefined()
    h.set({ disabled: true })
    const error = await failure(h.minter.mintForUserId('u1', { method: 'password' }))
    expect(readErrorI18n(error)?.code).toBe('system.user-disabled')
  })

  it('does not continue a live session of a disabled user', async () => {
    const h = harness(USER)
    await expect(h.minter.continueSession('u1', 's1')).resolves.toBeDefined()
    h.set({ disabled: true })
    const error = await failure(h.minter.continueSession('u1', 's1'))
    expect(readErrorI18n(error)?.code).toBe('system.user-disabled')
  })

  it('refuses to refresh for a disabled user and leaves the refresh token unspent', async () => {
    const h = harness(USER)
    await expect(h.minter.refresh('r1')).resolves.toBeDefined()
    expect(h.rotations()).toBe(1)
    h.set({ disabled: true })
    const error = await failure(h.minter.refresh('r1'))
    expect(error).toBeInstanceOf(SessionRefreshRefusedError)
    expect(error instanceof SessionRefreshRefusedError && error.reason).toBe('user-disabled')
    expect(h.rotations()).toBe(1)
    h.set({ disabled: false })
    await expect(h.minter.refresh('r1')).resolves.toBeDefined()
  })
})
