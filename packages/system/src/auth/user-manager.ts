import { userError } from '@dominevo/types'
import * as crypto from 'node:crypto'
import type {
  IScopedLogger,
  Locale,
  RecordKindHandle,
  SettingsStoreClient,
  UserRecord,
  UserScope,
} from '@dominevo/types'
import { GrantItemSchema, UserRecordSchema, UsernameSchema } from '@dominevo/types'
import type { AuthManager } from './auth-manager.js'
import { parseRecord } from './parse-record.js'
import { bumpUserDirectoryEpoch } from './user-directory-epoch.js'
import { readAllRows } from '../records/read-all-rows.js'
import type { UserBody } from '../builtins/local-auth/record-kinds.js'
import { localAuthRecordKinds } from '../builtins/local-auth/record-kinds.js'

export type { UserRecord }

interface CreateUserInput {
  username: string
  /** Absent only with `forIdpLinking`: the record has no password and password login refuses it. */
  password?: string
  forIdpLinking?: boolean
  email?: string | null
  displayName?: string | null
  /** Set by the first-boot seed only; no cap method sets it. */
  breakGlass?: boolean
  isAdmin?: boolean
  allowedProviders?: string[] | '*'
  allowedDevices?: Record<string, string[] | '*'>
  scopes?: UserScope[]
}

type UpdatableUserFields = Partial<
  Pick<UserRecord, 'isAdmin' | 'allowedProviders' | 'allowedDevices' | 'scopes'>
>

const USERS_COLLECTION = 'users'

/**
 * The account a fresh hub seeds on its first boot (D797). Not configurable —
 * no env variable, no config.yaml key: the first sign-in with this password
 * forces a change (admin-ui `mustChangePassword`), and an existing user is
 * never overwritten (D728).
 */
export const FIRST_BOOT_ADMIN_USERNAME = 'admin'
export const FIRST_BOOT_ADMIN_PASSWORD = 'changeme'

export interface EnsureAdminOptions {
  /** The operator's explicit, one-shot recovery request. Never a default. */
  readonly resetPassword?: boolean
}

/** What `ensureAdminExists` did — every branch is named so the caller can log it. */
export type AdminSeedOutcome =
  | { readonly kind: 'seeded'; readonly username: string }
  | { readonly kind: 'exists'; readonly username: string }
  | { readonly kind: 'other-admin-exists'; readonly username: string }
  | { readonly kind: 'reset'; readonly username: string }

export interface UserStorageAccess {
  getStore(): SettingsStoreClient
}

export interface UserRecordsDeps {
  readonly usersKind: RecordKindHandle<UserBody>
  /** Optional legacy store for tests that assert no declareCollection. */
  readonly legacyStore?: SettingsStoreClient
}

/** The one log method the manager needs. */
export type UserManagerLog = Pick<IScopedLogger, 'warn'> & Partial<Pick<IScopedLogger, 'info'>>

/**
 * A stored grants row may still hold an item kind the model retired (the
 * per-addon `app` item, planning#921). Only those items are dropped (fail
 * closed: they grant nothing); every valid item, the device grants included,
 * is kept so a re-save of the user cannot wipe them. What was dropped is
 * logged with the user id, so an operator sees which one to re-grant.
 */
function failClosedStaleGrants(data: Record<string, unknown>, log: UserManagerLog | null): unknown {
  const scopes: unknown = data['scopes']
  if (!Array.isArray(scopes)) return data
  const dropped: string[] = []
  const next = scopes.map((scope: unknown) => {
    if (scope === null || typeof scope !== 'object') return scope
    if (!('type' in scope) || scope.type !== 'grants' || !('items' in scope)) return scope
    if (!Array.isArray(scope.items)) return scope
    const kept: unknown[] = []
    const items: unknown[] = scope.items
    for (const item of items) {
      if (GrantItemSchema.safeParse(item).success) kept.push(item)
      else dropped.push(JSON.stringify(item))
    }
    return kept.length === scope.items.length ? scope : { ...scope, items: kept }
  })
  if (dropped.length === 0) return data
  log?.warn(
    `user ${String(data['id'])} holds retired grant items, dropped until re-granted: ${dropped.join(', ')}`,
  )
  return { ...data, scopes: next }
}

function parseUser(data: Record<string, unknown>, log: UserManagerLog | null): UserRecord {
  return parseRecord('user', UserRecordSchema, failClosedStaleGrants(data, log))
}

function userToBody(user: UserRecord): UserBody {
  const { id: _id, ...body } = user
  return body
}

function rowToUser(id: string, body: UserBody, log: UserManagerLog | null): UserRecord {
  return parseUser({ id, ...body }, log)
}

export class UserManager {
  private readonly usersKind: RecordKindHandle<UserBody> | null
  private readonly legacyStore: SettingsStoreClient | null

  constructor(
    private readonly storageAccess: UserStorageAccess | UserRecordsDeps,
    private readonly auth: AuthManager,
    private readonly log: UserManagerLog | null = null,
  ) {
    if ('getStore' in storageAccess) {
      this.usersKind = null
      this.legacyStore = storageAccess.getStore()
    } else {
      this.usersKind = storageAccess.usersKind
      this.legacyStore = storageAccess.legacyStore ?? null
    }
  }

  private get store(): SettingsStoreClient {
    if ('getStore' in this.storageAccess) return this.storageAccess.getStore()
    if (this.legacyStore === null) {
      throw new Error('UserManager: legacy store unavailable on records-only path')
    }
    return this.legacyStore
  }

  async create(input: CreateUserInput): Promise<UserRecord> {
    const existing = await this.findByUsername(input.username)
    if (existing)
      throw userError(
        'system.user-exists',
        { username: String(input.username) },
        `User with username "${input.username}" already exists`,
      )

    const passwordHash = await this.passwordHashFor(input)
    const now = Date.now()
    const record: UserRecord = {
      id: crypto.randomUUID(),
      username: input.username,
      passwordHash,
      email: input.email ?? null,
      displayName: input.displayName ?? null,
      disabled: false,
      breakGlass: input.breakGlass ?? false,
      isAdmin: input.isAdmin ?? false,
      allowedProviders: input.allowedProviders ?? '*',
      allowedDevices: input.allowedDevices ?? {},
      scopes: input.scopes ?? [],
      createdAt: now,
      updatedAt: now,
    }

    const kind = this.usersKind
    if (kind !== null) {
      const body = userToBody(record)
      const parsed = localAuthRecordKinds.users.schema.safeParse(body)
      if (!parsed.success) throw new Error(parsed.error.message)
      await kind.put({ id: record.id, data: parsed.data })
      bumpUserDirectoryEpoch()
      return record
    }

    await this.store.insert.mutate({
      collection: USERS_COLLECTION,
      record: { id: record.id, data: { ...record } },
    })
    bumpUserDirectoryEpoch()
    return record
  }

  /** A record without a password exists only to be linked to an identity provider, and is never an admin. */
  private async passwordHashFor(input: CreateUserInput): Promise<string | null> {
    if (input.password !== undefined) return this.auth.hashPassword(input.password)
    if (input.forIdpLinking !== true) {
      throw userError(
        'system.user-password-required',
        undefined,
        'A password is required unless the account is created for identity-provider linking',
      )
    }
    if (input.isAdmin === true) {
      throw userError(
        'system.user-passwordless-admin',
        undefined,
        'An account without a password cannot be an administrator',
      )
    }
    return null
  }

  async findByUsername(username: string): Promise<UserRecord | null> {
    const kind = this.usersKind
    if (kind !== null) {
      const page = await kind.query({ where: { username }, limit: 1 })
      const row = page.records[0]
      if (row === undefined) return null
      return rowToUser(row.id, row.data, this.log)
    }
    const results = await this.store.query.query({
      collection: USERS_COLLECTION,
      filter: { where: { username } },
    })
    if (results.length === 0) return null
    return parseUser(results[0]!.data, this.log)
  }

  async findById(id: string): Promise<UserRecord | null> {
    const kind = this.usersKind
    if (kind !== null) {
      const row = await kind.get(id)
      return row === null ? null : rowToUser(row.id, row.data, this.log)
    }
    const results = await this.store.query.query({
      collection: USERS_COLLECTION,
      filter: { where: { id } },
    })
    if (results.length === 0) return null
    return parseUser(results[0]!.data, this.log)
  }

  async validateCredentials(username: string, password: string): Promise<UserRecord | null> {
    const user = await this.findByUsername(username)
    if (!user) return null
    if (user.passwordHash === null) {
      throw userError(
        'system.user-no-password',
        { username: String(username) },
        `User "${username}" has no password: sign in through the identity provider`,
      )
    }
    const valid = await this.auth.comparePassword(password, user.passwordHash)
    if (!valid) return null
    if (user.disabled) {
      throw userError(
        'system.user-disabled',
        { username: String(username) },
        `User "${username}" is disabled`,
      )
    }
    return user
  }

  async listAll(): Promise<(Omit<UserRecord, 'passwordHash'> & { hasPassword: boolean })[]> {
    const kind = this.usersKind
    if (kind !== null) {
      const rows = await readAllRows(kind)
      return rows.map((row) => {
        const parsed = rowToUser(row.id, row.data, this.log)
        const { passwordHash, ...rest } = parsed
        return { ...rest, hasPassword: passwordHash !== null }
      })
    }
    const results = await this.store.query.query({
      collection: USERS_COLLECTION,
    })
    return results.map((r) => {
      const parsed = parseUser(r.data, this.log)
      const { passwordHash, ...rest } = parsed
      return { ...rest, hasPassword: passwordHash !== null }
    })
  }

  async update(id: string, data: UpdatableUserFields): Promise<void> {
    const existing = await this.requireUser(id)
    const next: UserRecord = { ...existing, ...data, updatedAt: Date.now() }
    if (data.isAdmin === true && next.passwordHash === null) {
      throw userError(
        'system.user-passwordless-admin',
        undefined,
        'An account without a password cannot be an administrator',
      )
    }
    if (existing.isAdmin && !next.isAdmin) {
      await this.assertNotLastPasswordAdmin(existing, 'demote')
    }
    if (next.breakGlass && !next.isAdmin) {
      throw userError(
        'system.user-break-glass-not-admin',
        { username: existing.username },
        `User "${existing.username}" holds the break-glass role and must stay an administrator`,
      )
    }
    await this.persist(next)
  }

  /**
   * Renames an account. The id stays, so sessions, tokens, links and grants are untouched; only
   * the name changes. Same exact-match uniqueness as `findByUsername`.
   */
  async rename(id: string, rawUsername: string, actorId: string | null): Promise<void> {
    const parsed = UsernameSchema.safeParse(rawUsername)
    if (!parsed.success) {
      throw userError(
        'system.user-username-invalid',
        undefined,
        'A username must be 1-128 characters with no control characters',
      )
    }
    const username = parsed.data
    const existing = await this.requireUser(id)
    if (existing.username === username) return
    const clash = await this.findByUsername(username)
    if (clash !== null && clash.id !== id) {
      throw userError(
        'system.user-exists',
        { username },
        `User with username "${username}" already exists`,
      )
    }
    await this.persist({ ...existing, username, updatedAt: Date.now() })
    this.log?.info?.('user renamed', { meta: { userId: id, actorId } })
  }

  /**
   * Moves the break-glass role to `toUserId` (enabled admin with a password). The target is
   * flagged first and every other holder cleared after, so a crash in between leaves two holders,
   * never none.
   */
  async transferBreakGlass(toUserId: string, actorId: string, password: string): Promise<void> {
    const actor = await this.requireUser(actorId)
    const proven =
      actor.isAdmin &&
      !actor.disabled &&
      actor.passwordHash !== null &&
      (await this.auth.comparePassword(password, actor.passwordHash))
    if (!proven) {
      throw userError('auth.password-incorrect', undefined, 'Password is incorrect')
    }
    const target = await this.requireUser(toUserId)
    if (target.disabled || !target.isAdmin || target.passwordHash === null) {
      throw userError(
        'system.user-break-glass-target-ineligible',
        { username: target.username },
        `"${target.username}" must be an enabled administrator with a password to hold the break-glass role`,
      )
    }
    const holders = (await this.listWithHashes()).filter((u) => u.breakGlass && u.id !== toUserId)
    if (!target.breakGlass)
      await this.persist({ ...target, breakGlass: true, updatedAt: Date.now() })
    for (const holder of holders) {
      await this.persist({ ...holder, breakGlass: false, updatedAt: Date.now() })
    }
    this.log?.info?.('break-glass role moved', {
      meta: { toUserId, fromUserIds: holders.map((h) => h.id), actorId },
    })
  }

  /**
   * Disables or re-enables a user. Refused for the acting admin themselves and for the last
   * enabled break-glass admin. The caller ends the user's sessions (the manager does not own them).
   */
  async setDisabled(id: string, disabled: boolean, actorId: string | null): Promise<void> {
    const existing = await this.requireUser(id)
    if (disabled) {
      if (actorId !== null && actorId === id) {
        throw userError(
          'system.user-disable-self',
          undefined,
          'You cannot disable your own account',
        )
      }
      await this.assertNotLastBreakGlass(existing, 'disable')
      await this.assertNotLastPasswordAdmin(existing, 'disable')
    }
    await this.persist({ ...existing, disabled, updatedAt: Date.now() })
  }

  /** Sets the display-only email and name; a field left out is kept, `null` clears it. */
  async setProfile(
    id: string,
    profile: {
      readonly email?: string | null
      readonly displayName?: string | null
    },
  ): Promise<void> {
    const existing = await this.requireUser(id)
    await this.persist({
      ...existing,
      ...(profile.email !== undefined ? { email: profile.email } : {}),
      ...(profile.displayName !== undefined ? { displayName: profile.displayName } : {}),
      updatedAt: Date.now(),
    })
  }

  private async requireUser(id: string): Promise<UserRecord> {
    const existing = await this.findById(id)
    if (!existing)
      throw userError('system.user-not-found', { id: String(id) }, `User with id "${id}" not found`)
    return existing
  }

  /** Whether `user` is the only enabled break-glass admin: removing it would leave none. */
  private async assertNotLastBreakGlass(user: UserRecord, action: 'disable' | 'delete') {
    if (!user.breakGlass) return
    const others = (await this.listAll()).filter(
      (u) => u.id !== user.id && u.breakGlass && u.isAdmin && !u.disabled,
    )
    if (others.length > 0) return
    throw userError(
      'system.user-last-break-glass',
      { username: user.username, action },
      `Cannot ${action} "${user.username}": it is the last break-glass administrator`,
    )
  }

  /**
   * Whether `user` is the only enabled admin that can sign in with a password: removing, disabling
   * or demoting it would lock the hub out, whatever its break-glass flag says (a hub whose
   * migration marked nobody is protected the same way).
   */
  private async assertNotLastPasswordAdmin(
    user: UserRecord,
    action: 'disable' | 'delete' | 'demote',
  ): Promise<void> {
    if (!user.isAdmin || user.disabled || user.passwordHash === null) return
    const others = (await this.listWithHashes()).filter(
      (u) => u.id !== user.id && u.isAdmin && !u.disabled && u.passwordHash !== null,
    )
    if (others.length > 0) return
    throw userError(
      'system.user-last-admin',
      { username: user.username, action },
      `Cannot ${action} "${user.username}": it is the last administrator that can sign in with a password`,
    )
  }

  /**
   * The invariant "an enabled break-glass admin exists whenever an enabled password admin does":
   * when none is flagged, the oldest enabled admin with a password is promoted. Runs at boot.
   */
  async repairBreakGlass(): Promise<string | null> {
    const users = await this.listWithHashes()
    const eligible = (u: UserRecord) => u.isAdmin && !u.disabled && u.passwordHash !== null
    if (users.some((u) => u.breakGlass && eligible(u))) return null
    const oldest = users
      .filter(eligible)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0]
    if (oldest === undefined) return null
    await this.persist({ ...oldest, breakGlass: true, updatedAt: Date.now() })
    return oldest.id
  }

  private async persist(next: UserRecord): Promise<void> {
    const kind = this.usersKind
    if (kind !== null) {
      const parsed = localAuthRecordKinds.users.schema.safeParse(userToBody(next))
      if (!parsed.success) throw new Error(parsed.error.message)
      await kind.put({ id: next.id, data: parsed.data })
    } else {
      await this.store.update.mutate({
        collection: USERS_COLLECTION,
        id: next.id,
        data: { ...next },
      })
    }
    bumpUserDirectoryEpoch()
  }

  /** Sets the profile language, or clears it (`null` = not chosen). */
  async setLanguage(id: string, language: Locale | null): Promise<void> {
    const existing = await this.findById(id)
    if (!existing)
      throw userError('system.user-not-found', { id: String(id) }, `User with id "${id}" not found`)
    const { language: _previous, ...rest } = existing
    const next: UserRecord = {
      ...rest,
      ...(language !== null ? { language } : {}),
      updatedAt: Date.now(),
    }
    const kind = this.usersKind
    if (kind !== null) {
      const parsed = localAuthRecordKinds.users.schema.safeParse(userToBody(next))
      if (!parsed.success) throw new Error(parsed.error.message)
      await kind.put({ id, data: parsed.data })
      return
    }
    await this.store.update.mutate({
      collection: USERS_COLLECTION,
      id,
      data: { ...next },
    })
  }

  async delete(id: string): Promise<void> {
    const existing = await this.findById(id)
    if (existing !== null) {
      await this.assertNotLastBreakGlass(existing, 'delete')
      await this.assertNotLastPasswordAdmin(existing, 'delete')
    }
    const kind = this.usersKind
    if (kind !== null) {
      await kind.delete(id)
    } else {
      await this.store.delete.mutate({ collection: USERS_COLLECTION, key: id })
    }
    bumpUserDirectoryEpoch()
  }

  async resetPassword(id: string, newPassword: string): Promise<void> {
    const existing = await this.requireUser(id)
    const passwordHash = await this.auth.hashPassword(newPassword)
    await this.persist({ ...existing, passwordHash, updatedAt: Date.now() })
  }

  /**
   * Seed {@link FIRST_BOOT_ADMIN_USERNAME} / {@link FIRST_BOOT_ADMIN_PASSWORD}
   * — on FIRST boot only, i.e. when no admin account exists.
   */
  async ensureAdminExists(options: EnsureAdminOptions = {}): Promise<AdminSeedOutcome> {
    const outcome = await this.seedAdmin(options)
    await this.repairBreakGlass()
    return outcome
  }

  private async seedAdmin(options: EnsureAdminOptions): Promise<AdminSeedOutcome> {
    const username = FIRST_BOOT_ADMIN_USERNAME
    const existing = await this.findByUsername(username)
    if (existing) {
      if (options.resetPassword === true) {
        await this.resetPassword(existing.id, FIRST_BOOT_ADMIN_PASSWORD)
        return { kind: 'reset', username }
      }
      return { kind: 'exists', username }
    }
    const users = await this.listAll()
    if (users.some((u) => u.isAdmin)) {
      return { kind: 'other-admin-exists', username }
    }
    await this.create({
      username,
      password: FIRST_BOOT_ADMIN_PASSWORD,
      isAdmin: true,
      breakGlass: true,
      allowedProviders: '*',
      allowedDevices: {},
    })
    return { kind: 'seeded', username }
  }

  /**
   * Whether any admin account still hashes to {@link FIRST_BOOT_ADMIN_PASSWORD}.
   * Judged from the stored hashes; the answer is one boolean, so neither the
   * password nor a hash can leave through it.
   */
  async adminBootstrapStatus(): Promise<{
    readonly defaultPasswordInUse: boolean
  }> {
    const admins = (await this.listWithHashes()).filter((u) => u.isAdmin)
    const matches = await Promise.all(
      admins.map((u) =>
        u.passwordHash === null
          ? false
          : this.auth.comparePassword(FIRST_BOOT_ADMIN_PASSWORD, u.passwordHash),
      ),
    )
    return { defaultPasswordInUse: matches.some((m) => m) }
  }

  private async listWithHashes(): Promise<UserRecord[]> {
    const kind = this.usersKind
    if (kind !== null) {
      const rows = await readAllRows(kind)
      return rows.map((row) => rowToUser(row.id, row.data, this.log))
    }
    const results = await this.store.query.query({
      collection: USERS_COLLECTION,
    })
    return results.map((r) => parseUser(r.data, this.log))
  }

  async hasPassword(username: string, password: string): Promise<boolean> {
    const user = await this.findByUsername(username)
    if (!user || user.passwordHash === null) return false
    return this.auth.comparePassword(password, user.passwordHash)
  }
}
