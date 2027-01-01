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
import {
  accessOfUser,
  GrantItemSchema,
  grantsOnlyGrantedFeatures,
  UserRecordSchema,
  UsernameSchema,
} from '@dominevo/types'
import { requireAccountFailureGuard } from './account-failure-guard.js'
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
  scopes?: UserScope[]
}

type UpdatableUserFields = Partial<Pick<UserRecord, 'isAdmin' | 'scopes'>>

/** How an update may change a person's access. */
export interface UpdateUserOptions {
  /** The caller chose to remove the "only what is granted by name" limit of this person. */
  readonly limitRemoved?: boolean
}

interface PersistOptions {
  /** The write carries a new access for the person, so the stored grants row is replaced. */
  readonly replacesScopes?: boolean
}

/**
 * Does a stored scope list carry the "only what is granted by name" limit? Read
 * from the row itself, whatever the admin flag says: an administrator ignores
 * the row, and it takes effect again the moment the flag is cleared.
 */
function holdsOnlyGrantedLimit(scopes: readonly UserScope[]): boolean {
  const access = accessOfUser({ isAdmin: false, scopes })
  return access.kind === 'grants' && grantsOnlyGrantedFeatures(access.items)
}

/**
 * Does a stored scope list, as it is on disk, name the limit? Judged before the
 * reading rules above: an item this reader cannot read beside it changes nothing.
 */
function rowNamesOnlyGrantedLimit(scopes: unknown): boolean {
  if (!Array.isArray(scopes)) return false
  const list: readonly unknown[] = scopes
  return list.some((scope) =>
    storedGrantItems(scope)?.some((item) => {
      const parsed = GrantItemSchema.safeParse(item)
      return parsed.success && parsed.data.kind === 'only-granted-features'
    }),
  )
}

/**
 * The fields of `next` that differ from the stored row, its access left out, as
 * a merge patch: `null` removes a field the row has and `next` no longer does.
 * Only the fields this reader knows are compared, so a field another server
 * version stored is never named.
 */
function changedFields(
  stored: Readonly<Record<string, unknown>>,
  next: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const changed = Object.keys(UserRecordSchema.shape).filter(
    (name) => name !== 'id' && name !== 'scopes' && stored[name] !== next[name],
  )
  return Object.fromEntries(changed.map((name) => [name, next[name] ?? null]))
}

const USERS_COLLECTION = 'users'

/**
 * The name and password a hub that was SEEDED before the first-admin screen
 * still carries (D728, D797, superseded by D1141): such a hub keeps its forced
 * first-sign-in password change. Nothing seeds this account any more — a fresh
 * hub creates its first admin through `createFirstAdmin`.
 */
export const FIRST_BOOT_ADMIN_USERNAME = 'admin'
export const FIRST_BOOT_ADMIN_PASSWORD = 'changeme'

export interface EnsureAdminOptions {
  /** The operator's explicit, one-shot recovery request. Never a default. */
  readonly resetPassword?: boolean
}

/** What the boot step did to the `admin` account — every branch is named so the caller can log it. */
export type AdminBootOutcome =
  | { readonly kind: 'none' }
  | { readonly kind: 'exists'; readonly username: string }
  | { readonly kind: 'reset'; readonly username: string }

/** What `createFirstAdmin` is given: the fields user creation validates. */
export interface CreateFirstAdminInput {
  readonly username: string
  readonly password: string
}

/** The first-admin creation either made the user, or was refused because an administrator exists. */
export type FirstAdminOutcome =
  | { readonly kind: 'created'; readonly user: UserRecord }
  | { readonly kind: 'refused'; readonly reason: 'admin-exists' }

export interface UserStorageAccess {
  getStore(): SettingsStoreClient
}

export interface UserRecordsDeps {
  readonly usersKind: RecordKindHandle<UserBody>
  /** Optional legacy store for tests that assert no declareCollection. */
  readonly legacyStore?: SettingsStoreClient
}

/** The one log method the manager needs. */
export type UserManagerLog = Pick<IScopedLogger, 'warn' | 'info'>

/** The item kind the first access model stored (planning#921). It only ever granted, so dropping it cannot widen a person. */
const RETIRED_GRANT_KIND = 'app'

function isRetiredGrantItem(item: unknown): boolean {
  return (
    item !== null && typeof item === 'object' && 'kind' in item && item.kind === RETIRED_GRANT_KIND
  )
}

/** The items of a stored grants row, or `null` when the scope is not one. */
function storedGrantItems(scope: unknown): readonly unknown[] | null {
  if (scope === null || typeof scope !== 'object') return null
  if (!('type' in scope) || scope.type !== 'grants' || !('items' in scope)) return null
  const items: unknown = scope.items
  return Array.isArray(items) ? items : null
}

function isUnknownGrantItem(item: unknown): boolean {
  return !isRetiredGrantItem(item) && !GrantItemSchema.safeParse(item).success
}

/** Does a stored scope list hold a grant item this reader cannot read? */
function holdsUnknownGrantItem(scopes: unknown): boolean {
  if (!Array.isArray(scopes)) return false
  const list: readonly unknown[] = scopes
  return list.some((scope) => storedGrantItems(scope)?.some(isUnknownGrantItem) === true)
}

/**
 * A stored grants row is read item by item, and an item this reader cannot
 * read never widens the person:
 *
 *  - the retired per-addon `app` item only ever granted, so it alone is
 *    dropped and every valid item (the device grants included) is kept;
 *  - any other unreadable item may be a LIMIT written by a newer server, so
 *    the whole row reads as the limit alone ("only what is granted by name",
 *    with nothing granted): the person holds no feature and no device until
 *    an administrator saves their access again. An empty list would not do
 *    that: it resolves to the viewer role's features. The stored row is left
 *    as it is (see `write`).
 *
 * Both are logged with the user id.
 */
function failClosedStaleGrants(data: Record<string, unknown>, log: UserManagerLog | null): unknown {
  const scopes: unknown = data['scopes']
  if (!Array.isArray(scopes)) return data
  const dropped: string[] = []
  const unknown: string[] = []
  const list: readonly unknown[] = scopes
  const next = list.map((scope: unknown) => {
    const items = storedGrantItems(scope)
    if (items === null || scope === null || typeof scope !== 'object') return scope
    const unreadable = items.filter(isUnknownGrantItem)
    if (unreadable.length > 0) {
      unknown.push(...unreadable.map((item) => JSON.stringify(item)))
      return { ...scope, items: [{ kind: 'only-granted-features' }] }
    }
    const kept = items.filter((item) => !isRetiredGrantItem(item))
    if (kept.length === items.length) return scope
    dropped.push(...items.filter(isRetiredGrantItem).map((item) => JSON.stringify(item)))
    return { ...scope, items: kept }
  })
  if (dropped.length === 0 && unknown.length === 0) return data
  if (unknown.length > 0) {
    log?.warn(
      `user ${String(data['id'])} holds grant items this server cannot read, so the person holds nothing until their access is saved again: ${unknown.join(', ')}`,
    )
  }
  if (dropped.length > 0) {
    log?.warn(
      `user ${String(data['id'])} holds retired grant items, dropped until re-granted: ${dropped.join(', ')}`,
    )
  }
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
  /** Tail of the transfer queue: break-glass moves run one at a time. */
  private transferTail: Promise<void> = Promise.resolve()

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

  async update(
    id: string,
    data: UpdatableUserFields,
    options: UpdateUserOptions = {},
  ): Promise<void> {
    const existing = await this.requireUser(id)
    const next: UserRecord = { ...existing, ...data, updatedAt: Date.now() }
    if (
      data.scopes !== undefined &&
      options.limitRemoved !== true &&
      !holdsOnlyGrantedLimit(data.scopes) &&
      rowNamesOnlyGrantedLimit(await this.storedScopes(id))
    ) {
      throw userError(
        'system.user-limit-would-be-removed',
        { username: existing.username },
        `"${existing.username}" is limited to the apps and functions granted by name. This save would remove that limit: remove it on purpose, or keep it in what is saved`,
      )
    }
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
    await this.persist(next, { replacesScopes: data.scopes !== undefined })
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
    this.log?.info('user renamed', { meta: { userId: id, actorId } })
  }

  /**
   * Moves the break-glass role to `toUserId` (enabled admin with a password), re-authenticated
   * with the caller's own password through the same per-account failure limiter as sign-in.
   * Transfers run one at a time, and every record is re-read right before it is written, so a
   * concurrent disable or edit is never overwritten by a stale copy. The target is flagged first
   * and every other holder cleared after, so a crash in between leaves two holders, never none.
   */
  transferBreakGlass(toUserId: string, actorId: string, password: string): Promise<void> {
    return this.serialized(() => this.moveBreakGlass(toUserId, actorId, password))
  }

  private serialized<T>(run: () => Promise<T>): Promise<T> {
    const next = this.transferTail.then(run, run)
    this.transferTail = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  private async moveBreakGlass(toUserId: string, actorId: string, password: string): Promise<void> {
    const actor = await this.requireUser(actorId)
    const guard = requireAccountFailureGuard(() =>
      this.log?.warn('break-glass move refused: the account-failure guard is not installed', {
        meta: { actorId },
      }),
    )
    guard.assertNotLocked(actor.username)
    const canProve = actor.isAdmin && !actor.disabled && actor.passwordHash !== null
    const proven =
      canProve &&
      actor.passwordHash !== null &&
      (await this.auth.comparePassword(password, actor.passwordHash))
    if (!proven) {
      if (canProve) guard.recordFailure(actor.username)
      throw userError('auth.password-incorrect', undefined, 'Password is incorrect')
    }
    await this.requireBreakGlassTarget(toUserId)
    const holders = (await this.listWithHashes()).filter((u) => u.breakGlass && u.id !== toUserId)
    const target = await this.requireBreakGlassTarget(toUserId)
    if (!target.breakGlass)
      await this.persist({ ...target, breakGlass: true, updatedAt: Date.now() })
    const cleared: string[] = []
    for (const held of holders) {
      const fresh = await this.findById(held.id)
      if (fresh === null || !fresh.breakGlass) continue
      await this.persist({ ...fresh, breakGlass: false, updatedAt: Date.now() })
      cleared.push(fresh.id)
    }
    this.log?.info('break-glass role moved', {
      meta: { toUserId, fromUserIds: cleared, actorId },
    })
  }

  /** The target, freshly read, still an enabled administrator with a password. */
  private async requireBreakGlassTarget(toUserId: string): Promise<UserRecord> {
    const target = await this.requireUser(toUserId)
    if (target.disabled || !target.isAdmin || target.passwordHash === null) {
      throw userError(
        'system.user-break-glass-target-ineligible',
        { username: target.username },
        `"${target.username}" must be an enabled administrator with a password to hold the break-glass role`,
      )
    }
    return target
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

  /** The scope list of a person as the row holds it, unread. */
  private async storedScopes(id: string): Promise<unknown> {
    const kind = this.usersKind
    if (kind !== null) return (await kind.get(id))?.data.scopes
    const results = await this.store.query.query({
      collection: USERS_COLLECTION,
      filter: { where: { id } },
    })
    return results[0]?.data['scopes']
  }

  private async persist(next: UserRecord, options: PersistOptions = {}): Promise<void> {
    await this.write(next, options)
    bumpUserDirectoryEpoch()
  }

  /**
   * Writes a user. A write that does not replace the person's access leaves the
   * stored grants row as it is when that row holds an item this reader cannot
   * read: the record in hand was read with that row replaced by the limit
   * alone, and writing it back would erase what another server version stored.
   * Such a row cannot be `put` either (a `put` validates the whole body), so
   * only the changed fields are patched, which is merged without validation.
   */
  private async write(next: UserRecord, options: PersistOptions): Promise<void> {
    const kind = this.usersKind
    if (kind !== null) {
      const parsed = localAuthRecordKinds.users.schema.safeParse(userToBody(next))
      if (!parsed.success) throw new Error(parsed.error.message)
      const stored = options.replacesScopes === true ? null : await kind.get(next.id)
      if (stored !== null && holdsUnknownGrantItem(stored.data.scopes)) {
        await kind.patch(next.id, changedFields(stored.data, parsed.data))
        return
      }
      await kind.put({ id: next.id, data: parsed.data })
      return
    }
    const stored = options.replacesScopes === true ? undefined : await this.storedScopes(next.id)
    await this.store.update.mutate({
      collection: USERS_COLLECTION,
      id: next.id,
      data: holdsUnknownGrantItem(stored) ? { ...next, scopes: stored } : { ...next },
    })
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
    await this.write(next, {})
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
   * Boot: the operator's one-shot password reset of a hub's `admin` account, then the
   * break-glass repair. Never creates an account — a fresh hub waits for `createFirstAdmin`.
   */
  async ensureAdminExists(options: EnsureAdminOptions = {}): Promise<AdminBootOutcome> {
    const outcome = await this.resetBootAdmin(options)
    await this.repairBreakGlass()
    return outcome
  }

  private async resetBootAdmin(options: EnsureAdminOptions): Promise<AdminBootOutcome> {
    if (options.resetPassword === true) {
      // The emergency account is the break-glass holder, whatever its name; a legacy hub
      // with no holder falls back to the account named `admin`.
      const holder = (await this.listWithHashes()).find(
        (u) => u.breakGlass && u.isAdmin && !u.disabled && u.passwordHash !== null,
      )
      const target = holder ?? (await this.findByUsername(FIRST_BOOT_ADMIN_USERNAME))
      if (!target) return { kind: 'none' }
      await this.resetPassword(target.id, FIRST_BOOT_ADMIN_PASSWORD)
      return { kind: 'reset', username: target.username }
    }
    const existing = await this.findByUsername(FIRST_BOOT_ADMIN_USERNAME)
    return existing ? { kind: 'exists', username: existing.username } : { kind: 'none' }
  }

  /** No administrator exists yet: the onboarding screen is open. */
  async needsAdmin(): Promise<boolean> {
    return !(await this.listAll()).some((u) => u.isAdmin)
  }

  private firstAdminQueue: Promise<unknown> = Promise.resolve()

  /**
   * Create the hub's first administrator — the break-glass holder — and ONLY while no
   * administrator exists. Calls run one after another, so of two concurrent calls the
   * second sees the first's admin and is refused: the check and the write are one step.
   */
  createFirstAdmin(input: CreateFirstAdminInput): Promise<FirstAdminOutcome> {
    const run = this.firstAdminQueue.then(async (): Promise<FirstAdminOutcome> => {
      if (!(await this.needsAdmin())) return { kind: 'refused', reason: 'admin-exists' }
      const user = await this.create({
        username: input.username,
        password: input.password,
        isAdmin: true,
        breakGlass: true,
      })
      return { kind: 'created', user }
    })
    this.firstAdminQueue = run.catch(() => undefined)
    return run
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
