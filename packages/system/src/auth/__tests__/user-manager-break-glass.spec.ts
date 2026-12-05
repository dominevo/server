/**
 * The user record of planning#857 P3, through the real `UserManager` over real record kinds:
 *
 *   - a record with no password hash is refused by password login with a typed reason, and
 *     bcrypt is never asked to compare against it;
 *   - a disabled user is refused at password login;
 *   - the last break-glass admin can be neither disabled nor deleted, nobody disables themselves,
 *     and a break-glass admin cannot be demoted to a non-admin;
 *   - creating without a password is allowed only for IdP linking and never for an admin;
 *   - every write moves the user-directory epoch the verifier's memo reads.
 *
 * Disarm (each run): drop the `passwordHash === null` branch of `validateCredentials` -> the
 * null-hash case reaches `comparePassword`; drop `assertNotLastBreakGlass` from `delete` or
 * `setDisabled` -> the last-break-glass cases resolve; drop `bumpUserDirectoryEpoch` from
 * `persist` -> the epoch case fails.
 */
import { makeInMemoryRecords, readErrorI18n } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { localAuthRecordKinds } from '../../builtins/local-auth/record-kinds.js'
import { AuthManager } from '../auth-manager.js'
import { staticJwtSigningKey } from '../jwt-signing-key.js'
import { userDirectoryEpoch } from '../user-directory-epoch.js'
import { UserManager } from '../user-manager.js'

async function world() {
  const memory = makeInMemoryRecords('local-auth')
  await memory.records.declare(localAuthRecordKinds)
  const auth = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('secret'))
  const compare = vi.spyOn(auth, 'comparePassword')
  const users = new UserManager(
    { usersKind: memory.records.kind(localAuthRecordKinds.users) },
    auth,
  )
  return { users, compare }
}

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (error: unknown) {
    return readErrorI18n(error)?.code ?? 'untyped'
  }
}

describe('password login and a record without a password', () => {
  it('refuses a null hash with a typed reason and never calls bcrypt on it', async () => {
    const { users, compare } = await world()
    await users.create({ username: 'idp-ann', forIdpLinking: true })
    expect(await codeOf(users.validateCredentials('idp-ann', 'anything'))).toBe(
      'system.user-no-password',
    )
    expect(compare).not.toHaveBeenCalled()
  })

  it('the other password checks answer false for a null hash, bcrypt untouched', async () => {
    const { users, compare } = await world()
    await users.create({ username: 'idp-ann', forIdpLinking: true })
    expect(await users.hasPassword('idp-ann', 'changeme')).toBe(false)
    expect((await users.adminBootstrapStatus()).defaultPasswordInUse).toBe(false)
    expect(compare).not.toHaveBeenCalled()
  })

  it('refuses a disabled user at password login, after the password proved right', async () => {
    const { users } = await world()
    const bob = await users.create({ username: 'bob', password: 'secret1' })
    await users.setDisabled(bob.id, true, 'someone-else')
    expect(await codeOf(users.validateCredentials('bob', 'secret1'))).toBe('system.user-disabled')
    expect(await users.validateCredentials('bob', 'wrong-one')).toBeNull()
    await users.setDisabled(bob.id, false, 'someone-else')
    expect((await users.validateCredentials('bob', 'secret1'))?.username).toBe('bob')
  })
})

describe('creating without a password', () => {
  it('needs forIdpLinking, and is never an admin', async () => {
    const { users } = await world()
    expect(await codeOf(users.create({ username: 'x' }))).toBe('system.user-password-required')
    expect(await codeOf(users.create({ username: 'y', forIdpLinking: true, isAdmin: true }))).toBe(
      'system.user-passwordless-admin',
    )
    const ok = await users.create({
      username: 'z',
      forIdpLinking: true,
      email: 'z@example.com',
      displayName: 'Zed',
    })
    expect(ok.passwordHash).toBeNull()
    expect(ok.email).toBe('z@example.com')
    const listed = (await users.listAll()).find((u) => u.id === ok.id)
    expect(listed?.hasPassword).toBe(false)
    expect(listed).not.toHaveProperty('passwordHash')
  })

  it('sets and clears the email and the display name', async () => {
    const { users } = await world()
    const u = await users.create({ username: 'ann', password: 'secret1' })
    await users.setProfile(u.id, {
      email: 'a@example.com',
      displayName: 'Ann',
    })
    expect(await users.findById(u.id)).toMatchObject({
      email: 'a@example.com',
      displayName: 'Ann',
    })
    await users.setProfile(u.id, { email: null })
    expect(await users.findById(u.id)).toMatchObject({
      email: null,
      displayName: 'Ann',
    })
  })
})

describe('the last break-glass admin', () => {
  async function withBreakGlass() {
    const w = await world()
    const root = await w.users.create({
      username: 'root',
      password: 'secret1',
      isAdmin: true,
      breakGlass: true,
    })
    const second = await w.users.create({
      username: 'second',
      password: 'secret1',
      isAdmin: true,
    })
    return { ...w, root, second }
  }

  it('cannot be disabled, and the refusal leaves it enabled', async () => {
    const { users, root, second } = await withBreakGlass()
    expect(await codeOf(users.setDisabled(root.id, true, second.id))).toBe(
      'system.user-last-break-glass',
    )
    expect((await users.findById(root.id))?.disabled).toBe(false)
  })

  it('cannot be deleted, and the refusal leaves it in place', async () => {
    const { users, root } = await withBreakGlass()
    expect(await codeOf(users.delete(root.id))).toBe('system.user-last-break-glass')
    expect(await users.findById(root.id)).not.toBeNull()
  })

  it('cannot be demoted to a non-admin', async () => {
    const { users, root } = await withBreakGlass()
    expect(await codeOf(users.update(root.id, { isAdmin: false }))).toBe(
      'system.user-break-glass-not-admin',
    )
    expect((await users.findById(root.id))?.isAdmin).toBe(true)
  })

  it('can be disabled or deleted once ANOTHER enabled break-glass admin exists', async () => {
    const { users, root } = await withBreakGlass()
    const spare = await users.create({
      username: 'spare',
      password: 'secret1',
      isAdmin: true,
      breakGlass: true,
    })
    await users.setDisabled(root.id, true, spare.id)
    // `root` is disabled now: `spare` is the last ENABLED one and is protected in turn.
    expect(await codeOf(users.delete(spare.id))).toBe('system.user-last-break-glass')
    await users.delete(root.id)
    expect(await users.findById(root.id)).toBeNull()
  })

  it('an ordinary user can be disabled and deleted freely', async () => {
    const { users, second, root } = await withBreakGlass()
    await users.setDisabled(second.id, true, root.id)
    await users.delete(second.id)
    expect(await users.findById(second.id)).toBeNull()
  })
})

describe('disabling yourself', () => {
  it('is refused', async () => {
    const { users } = await world()
    const u = await users.create({
      username: 'ann',
      password: 'secret1',
      isAdmin: true,
    })
    expect(await codeOf(users.setDisabled(u.id, true, u.id))).toBe('system.user-disable-self')
    expect((await users.findById(u.id))?.disabled).toBe(false)
  })
})

describe('the user-directory epoch', () => {
  it('moves on every write the verifier memo must not outlive', async () => {
    const { users } = await world()
    const before = userDirectoryEpoch()
    const u = await users.create({ username: 'ann', password: 'secret1' })
    const afterCreate = userDirectoryEpoch()
    await users.setDisabled(u.id, true, 'x')
    const afterDisable = userDirectoryEpoch()
    await users.delete(u.id)
    expect(afterCreate).toBeGreaterThan(before)
    expect(afterDisable).toBeGreaterThan(afterCreate)
    expect(userDirectoryEpoch()).toBeGreaterThan(afterDisable)
  })
})
