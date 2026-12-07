/**
 * planning#1014: the first-boot admin keeps the break-glass flag forever and cannot be renamed.
 *
 *   - `transferBreakGlass` moves the role to an enabled admin with a password, re-authenticated
 *     with the CALLER's own password, and ends with exactly one holder; the old holder can then
 *     be demoted, disabled and deleted;
 *   - `rename` keeps the id, refuses a taken or invalid name, and a renamed first-boot admin is
 *     never reseeded at the next boot.
 *
 * Disarm (each run): drop the guard calls in `transferBreakGlass` -> the lock-out case resolves;
 * drop the serialisation -> the concurrent case ends with two holders; drop the fresh re-read of
 * the target -> the disabled-in-between case flags a disabled account; drop the password check in `transferBreakGlass` -> the wrong-password case
 * resolves; drop the clearing loop -> two holders remain; drop the clash check in `rename` ->
 * the taken-name case resolves; make `seedAdmin` ignore other admins -> the reboot case seeds a
 * second `admin`.
 */
import { makeInMemoryRecords, readErrorI18n } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAccountFailureGuard } from '../account-failure-guard.js'
import { localAuthRecordKinds } from '../../builtins/local-auth/record-kinds.js'
import { AuthManager } from '../auth-manager.js'
import { staticJwtSigningKey } from '../jwt-signing-key.js'
import { FIRST_BOOT_ADMIN_USERNAME, UserManager } from '../user-manager.js'

async function world() {
  const memory = makeInMemoryRecords('local-auth')
  await memory.records.declare(localAuthRecordKinds)
  const auth = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('secret'))
  const info = vi.fn()
  const warn = vi.fn()
  const users = new UserManager(
    { usersKind: memory.records.kind(localAuthRecordKinds.users) },
    auth,
    { warn, info },
  )
  const kind = memory.records.kind(localAuthRecordKinds.users)
  return { users, info, kind, auth, warn }
}

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (error: unknown) {
    return readErrorI18n(error)?.code ?? 'untyped'
  }
}

async function twoAdmins() {
  const w = await world()
  await w.users.ensureAdminExists()
  const seeded = await w.users.findByUsername(FIRST_BOOT_ADMIN_USERNAME)
  if (seeded === null) throw new Error('seed missing')
  const ann = await w.users.create({ username: 'ann', password: 'secret1', isAdmin: true })
  return { ...w, seeded, ann }
}

async function holders(users: UserManager): Promise<string[]> {
  return (await users.listAll()).filter((u) => u.breakGlass).map((u) => u.id)
}

describe('transferBreakGlass', () => {
  it('moves the role to ONE holder and frees the old holder', async () => {
    const { users, seeded, ann, info } = await twoAdmins()
    expect(await holders(users)).toEqual([seeded.id])
    await users.transferBreakGlass(ann.id, seeded.id, 'changeme')
    expect(await holders(users)).toEqual([ann.id])
    expect(info).toHaveBeenCalledWith(
      'break-glass role moved',
      expect.objectContaining({
        meta: { toUserId: ann.id, fromUserIds: [seeded.id], actorId: seeded.id },
      }),
    )
    // The old holder can now be disabled and deleted.
    await users.setDisabled(seeded.id, true, ann.id)
    await users.delete(seeded.id)
    expect(await users.findById(seeded.id)).toBeNull()
  })

  it('refuses a wrong caller password and logs nothing secret', async () => {
    const { users, seeded, ann, info } = await twoAdmins()
    expect(await codeOf(users.transferBreakGlass(ann.id, seeded.id, 'nope-nope'))).toBe(
      'auth.password-incorrect',
    )
    expect(await holders(users)).toEqual([seeded.id])
    expect(JSON.stringify(info.mock.calls)).not.toContain('nope-nope')
  })

  it('refuses a target that is disabled, not an admin or without a password', async () => {
    const { users, seeded } = await twoAdmins()
    const off = await users.create({ username: 'off', password: 'secret1', isAdmin: true })
    await users.setDisabled(off.id, true, seeded.id)
    const plain = await users.create({ username: 'plain', password: 'secret1' })
    const idp = await users.create({ username: 'idp', forIdpLinking: true })
    for (const id of [off.id, plain.id, idp.id]) {
      expect(await codeOf(users.transferBreakGlass(id, seeded.id, 'changeme'))).toBe(
        'system.user-break-glass-target-ineligible',
      )
    }
    expect(await holders(users)).toEqual([seeded.id])
  })
})

beforeEach(() => setAccountFailureGuard({ assertNotLocked: () => {}, recordFailure: () => {} }))
afterEach(() => setAccountFailureGuard(null))

describe('transferBreakGlass: no guard installed', () => {
  it('fails closed with a named code and warns once, even with the right password', async () => {
    setAccountFailureGuard(null)
    const { users, seeded, ann, warn } = await twoAdmins()
    expect(await codeOf(users.transferBreakGlass(ann.id, seeded.id, 'changeme'))).toBe(
      'auth.reauth-limiter-unavailable',
    )
    expect(warn).toHaveBeenCalledTimes(1)
    expect(await holders(users)).toEqual([seeded.id])
  })
})

describe('transferBreakGlass: re-authentication limiter', () => {
  it('N wrong passwords lock the caller out, and a correct one is then refused', async () => {
    const failures = new Map<string, number>()
    setAccountFailureGuard({
      assertNotLocked: (account) => {
        if ((failures.get(account) ?? 0) >= 3) throw new Error('locked')
      },
      recordFailure: (account) => failures.set(account, (failures.get(account) ?? 0) + 1),
    })
    const { users, seeded, ann } = await twoAdmins()
    for (let i = 0; i < 3; i += 1) {
      expect(await codeOf(users.transferBreakGlass(ann.id, seeded.id, `bad-${i}`))).toBe(
        'auth.password-incorrect',
      )
    }
    const refused = users.transferBreakGlass(ann.id, seeded.id, 'changeme')
    await expect(refused).rejects.toThrow('locked')
    expect(await holders(users)).toEqual([seeded.id])
  })
})

describe('transferBreakGlass: concurrency', () => {
  it('two concurrent transfers (A->B, A->C) end with exactly one holder', async () => {
    const { users, seeded, ann, auth, kind } = await twoAdmins()
    const cat = await users.create({ username: 'cat', password: 'secret1', isAdmin: true })
    // A real store takes a macrotask per write: both transfers' reads and writes interleave.
    const realPut = kind.put.bind(kind)
    vi.spyOn(kind, 'put').mockImplementation(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 2))
      return realPut(...args)
    })
    const realCompare = auth.comparePassword.bind(auth)
    vi.spyOn(auth, 'comparePassword').mockImplementation(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return realCompare(...args)
    })
    const results = await Promise.allSettled([
      users.transferBreakGlass(ann.id, seeded.id, 'changeme'),
      users.transferBreakGlass(cat.id, seeded.id, 'changeme'),
    ])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    const held = await holders(users)
    expect(held).toHaveLength(1)
    expect(held[0]).toBe(cat.id)
  })

  it('a target disabled between the check and the write is refused, and stays disabled', async () => {
    const { users, seeded, ann, kind } = await twoAdmins()
    const realQuery = kind.query.bind(kind)
    const realGet = kind.get.bind(kind)
    let listed = false
    let tripped = false
    vi.spyOn(kind, 'query').mockImplementation(async (...args) => {
      listed = true
      return realQuery(...args)
    })
    vi.spyOn(kind, 'get').mockImplementation(async (id) => {
      if (listed && !tripped && id === ann.id) {
        tripped = true
        await kind.patch(ann.id, { disabled: true })
      }
      return realGet(id)
    })
    expect(await codeOf(users.transferBreakGlass(ann.id, seeded.id, 'changeme'))).toBe(
      'system.user-break-glass-target-ineligible',
    )
    expect(tripped).toBe(true)
    expect((await users.findById(ann.id))?.disabled).toBe(true)
    expect(await holders(users)).toEqual([seeded.id])
  })
})

describe('rename', () => {
  it('keeps the id and the break-glass flag, and frees the old name', async () => {
    const { users, seeded } = await twoAdmins()
    await users.rename(seeded.id, '  boss  ', seeded.id)
    const after = await users.findById(seeded.id)
    expect(after?.username).toBe('boss')
    expect(after?.breakGlass).toBe(true)
    expect(await users.findByUsername(FIRST_BOOT_ADMIN_USERNAME)).toBeNull()
    expect((await users.validateCredentials('boss', 'changeme'))?.id).toBe(seeded.id)
  })

  it('refuses a taken name and an invalid one', async () => {
    const { users, seeded } = await twoAdmins()
    expect(await codeOf(users.rename(seeded.id, 'ann', seeded.id))).toBe('system.user-exists')
    expect(await codeOf(users.rename(seeded.id, '   ', seeded.id))).toBe(
      'system.user-username-invalid',
    )
    expect(await codeOf(users.rename(seeded.id, 'a\u0007b', seeded.id))).toBe(
      'system.user-username-invalid',
    )
    expect((await users.findById(seeded.id))?.username).toBe(FIRST_BOOT_ADMIN_USERNAME)
  })

  it('a renamed first-boot admin is not reseeded at the next boot', async () => {
    const { users, seeded } = await twoAdmins()
    await users.rename(seeded.id, 'boss', seeded.id)
    const outcome = await users.ensureAdminExists()
    expect(outcome.kind).toBe('other-admin-exists')
    expect(await users.findByUsername(FIRST_BOOT_ADMIN_USERNAME)).toBeNull()
    expect((await users.listAll()).filter((u) => u.isAdmin)).toHaveLength(2)
  })
})
