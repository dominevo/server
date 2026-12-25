/**
 * media-library, the age limit of a person (planning#1518): only an administrator reads everybody's or
 * sets one; a person reads their own and nobody else's.
 */
import { describe, expect, it, vi } from 'vitest'
import { buildCapRouterForTest, invokeProcedure, makeCtx, type TestRole } from './harness.js'

async function call(
  role: TestRole,
  method: string,
  input: Record<string, unknown>,
  answer: unknown,
) {
  const spy = vi.fn(async (_input: Record<string, unknown>) => answer)
  const provider = new Proxy({}, { get: () => spy })
  const router = buildCapRouterForTest('media-library', () => provider)
  const outcome = await invokeProcedure(router, method, makeCtx(role), input)
  return { ok: outcome.ok, seen: spy.mock.calls[0]?.[0] }
}

const PERSON = {
  userId: 'kid',
  username: 'Kid',
  maxAge: 12,
  showUnrated: false,
  unreadable: false,
  sees: null,
}
const LIMITS = { people: [PERSON], unrated: { movies: 0, series: 0 } }

describe('media-library age limit: who may read and set it', () => {
  it('a person cannot set a limit, their own included, nor read the list', async () => {
    for (const [method, input] of [
      ['setAgeLimit', { userId: 'kid', maxAge: null }],
      ['listAgeLimits', {}],
    ] as const) {
      const refused = await call('user', method, input, PERSON)
      expect(refused, method).toEqual({ ok: false, seen: undefined })
    }
  })

  it('an administrator can, and the provider is told who it was', async () => {
    const set = await call('admin', 'setAgeLimit', { userId: 'kid', maxAge: 12 }, PERSON)
    expect(set.ok).toBe(true)
    expect(set.seen).toMatchObject({ userId: 'kid', maxAge: 12, caller: { isAdmin: true } })
    expect((await call('admin', 'listAgeLimits', {}, LIMITS)).ok).toBe(true)
  })

  it('an age that is not one of the steps is refused before the provider', async () => {
    for (const maxAge of [13, -1, 99, '12']) {
      const refused = await call('admin', 'setAgeLimit', { userId: 'kid', maxAge }, PERSON)
      expect(refused, String(maxAge)).toEqual({ ok: false, seen: undefined })
    }
  })

  it('one field alone reaches the provider alone; neither, or a switch that is no boolean, is refused', async () => {
    const one = await call('admin', 'setAgeLimit', { userId: 'kid', showUnrated: true }, PERSON)
    expect(one.seen).toMatchObject({ userId: 'kid', showUnrated: true })
    expect(one.seen).not.toHaveProperty('maxAge')
    for (const input of [{}, { showUnrated: 'yes' }]) {
      const refused = await call('admin', 'setAgeLimit', { userId: 'kid', ...input }, PERSON)
      expect(refused, JSON.stringify(input)).toEqual({ ok: false, seen: undefined })
    }
  })

  it('getAgeLimit is asked for the person of the session, whatever the input says', async () => {
    const honest = await call('user', 'getAgeLimit', {}, { maxAge: 12, showUnrated: false })
    const spoofed = await call(
      'user',
      'getAgeLimit',
      { userId: 'root', caller: { userId: 'root', isAdmin: true } },
      { maxAge: 12, showUnrated: false },
    )
    expect(honest.ok).toBe(true)
    expect(honest.seen?.['caller']).toMatchObject({ isAdmin: false })
    expect(spoofed.seen?.['caller']).toEqual(honest.seen?.['caller'])
  })
})
