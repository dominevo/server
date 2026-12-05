/**
 * Lockout protection that does not depend on the break-glass flag (planning#857 P3 review):
 *
 *   - the last enabled admin that can sign in with a password cannot be disabled, deleted or
 *     demoted, even on a hub where the migration marked nobody;
 *   - `ensureAdminExists` (boot) repairs the invariant "an enabled break-glass admin exists
 *     whenever an enabled password admin does" by promoting the oldest one;
 *   - `isAdmin: true` is refused for a record with no password hash on update too.
 *
 * Disarm: drop `assertNotLastPasswordAdmin` from `setDisabled` / `delete` / `update` -> the
 * refusals resolve; drop `repairBreakGlass` from `ensureAdminExists` -> nobody is promoted; drop
 * the `data.isAdmin === true && passwordHash === null` check -> the passwordless admin is saved.
 */
import { makeInMemoryRecords, readErrorI18n } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { localAuthRecordKinds } from '../../builtins/local-auth/record-kinds.js'
import { AuthManager } from '../auth-manager.js'
import { staticJwtSigningKey } from '../jwt-signing-key.js'
import { UserManager } from '../user-manager.js'

async function world() {
  const memory = makeInMemoryRecords('local-auth')
  await memory.records.declare(localAuthRecordKinds)
  const auth = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('secret'))
  return new UserManager({ usersKind: memory.records.kind(localAuthRecordKinds.users) }, auth)
}

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (error: unknown) {
    return readErrorI18n(error)?.code ?? 'untyped'
  }
}

describe('the last enabled admin with a password, whatever its break-glass flag', () => {
  // A hub whose migration marked nobody: one admin, no flag.
  async function unflagged() {
    const users = await world()
    const sole = await users.create({
      username: 'sole',
      password: 'secret1',
      isAdmin: true,
    })
    const viewer = await users.create({
      username: 'viewer',
      password: 'secret1',
    })
    return { users, sole, viewer }
  }

  it('cannot be disabled, deleted or demoted', async () => {
    const { users, sole, viewer } = await unflagged()
    expect(await codeOf(users.setDisabled(sole.id, true, viewer.id))).toBe('system.user-last-admin')
    expect(await codeOf(users.delete(sole.id))).toBe('system.user-last-admin')
    expect(await codeOf(users.update(sole.id, { isAdmin: false }))).toBe('system.user-last-admin')
    expect(await users.findById(sole.id)).toMatchObject({
      isAdmin: true,
      disabled: false,
    })
  })

  it('is released once another enabled admin with a password exists, and passes the duty on', async () => {
    const { users, sole, viewer } = await unflagged()
    const other = await users.create({
      username: 'other',
      password: 'secret1',
      isAdmin: true,
    })
    await users.setDisabled(sole.id, true, viewer.id)
    expect(await codeOf(users.delete(other.id))).toBe('system.user-last-admin')
  })

  it('an account without a password is no way back in', async () => {
    const { users, sole, viewer } = await unflagged()
    await users.create({ username: 'idp', forIdpLinking: true })
    expect(await codeOf(users.setDisabled(sole.id, true, viewer.id))).toBe('system.user-last-admin')
  })
})

describe('the break-glass repair at boot', () => {
  it('promotes the oldest enabled admin with a password when nobody is flagged', async () => {
    const users = await world()
    const first = await users.create({
      username: 'first',
      password: 'secret1',
      isAdmin: true,
    })
    await users.create({
      username: 'second',
      password: 'secret1',
      isAdmin: true,
    })
    await users.ensureAdminExists()
    expect((await users.findById(first.id))?.breakGlass).toBe(true)
    expect((await users.listAll()).filter((u) => u.breakGlass)).toHaveLength(1)
  })

  it('leaves a hub that already has an enabled break-glass admin alone', async () => {
    const users = await world()
    await users.create({
      username: 'first',
      password: 'secret1',
      isAdmin: true,
    })
    const flagged = await users.create({
      username: 'flagged',
      password: 'secret1',
      isAdmin: true,
      breakGlass: true,
    })
    await users.ensureAdminExists()
    const marked = (await users.listAll()).filter((u) => u.breakGlass).map((u) => u.id)
    expect(marked).toEqual([flagged.id])
  })

  it('marks nobody on a hub with no admin that can sign in', async () => {
    const users = await world()
    await users.create({ username: 'idp', forIdpLinking: true })
    expect(await users.repairBreakGlass()).toBeNull()
  })
})

describe('an administrator needs a password, on update too', () => {
  it('refuses isAdmin on a record with no hash, and still edits its other fields', async () => {
    const users = await world()
    const idp = await users.create({ username: 'idp', forIdpLinking: true })
    expect(await codeOf(users.update(idp.id, { isAdmin: true }))).toBe(
      'system.user-passwordless-admin',
    )
    expect((await users.findById(idp.id))?.isAdmin).toBe(false)
    await users.update(idp.id, { scopes: [] })
  })
})
