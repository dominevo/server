import {
  LockCredentialKindSchema,
  type LockCredential,
  type LockCredentialKind,
  type LockCredentialsChangeResult,
  type LockCredentialsRefreshResult,
  type LockCredentialsRefusal,
  type LockCredentialsStatus,
  type LockUser,
} from '@dominevo/types'
import { lockUserHolder, type LockUserHolder } from './matter-lock-user-holder.js'

/**
 * The users of a Matter lock and the credentials each holds (planning#1234, D1182).
 *
 * The lock is the authority (D62): every change is a DoorLock command, and the slice only
 * mirrors what the lock accepted. The table is walked ONLY by `refreshUsers` - a battery lock
 * is woken by every read (planning#793), so nothing here polls. The operator asks for it, and
 * `matter-lock-auto-read.ts` does on the two occasions it names (planning#1683). A PIN passes through `setCredential` to the command and is not kept: it is not
 * returned, logged, stored or put in the slice.
 */

/** DoorLock attribute ids this module reads off the node's attribute cache. */
export const DoorLockUserAttribute = {
  FeatureMap: 0xfffc,
  NumberOfTotalUsersSupported: 0x0011,
  NumberOfPINUsersSupported: 0x0012,
} as const

/** DoorLock FeatureMap bit 8: the lock keeps a user table (USR). */
const USER_FEATURE = 0x100

/** DoorLock FeatureMap bit 0: PIN credentials (PIN). */
const PIN_FEATURE = 0x1

/** Matter IM status "UNSUPPORTED_ACCESS": the fabric lacks the privilege for that change. */
const STATUS_UNSUPPORTED_ACCESS = 0x7e

/** DoorLock.DataOperationTypeEnum. */
const OP_ADD = 0
const OP_MODIFY = 2

/** DoorLock.UserStatusEnum. */
const USER_ENABLED = 1
const USER_DISABLED = 3

/** DoorLock.CredentialTypeEnum (0 = ProgrammingPIN is not a user's credential). */
const CREDENTIAL_TYPE: Readonly<Record<LockCredentialKind, number>> = {
  pin: 1,
  rfid: 2,
  fingerprint: 3,
  fingervein: 4,
  face: 5,
}

const KIND_OF_TYPE: ReadonlyMap<number, LockCredentialKind> = new Map(
  LockCredentialKindSchema.options.map((kind) => [CREDENTIAL_TYPE[kind], kind]),
)

/** SetCredential answered `status` 0 = Success; anything else is the lock saying no. */
const CREDENTIAL_SUCCESS = 0
/** SetCredential status 3: the credential slot is occupied. (2 = Duplicate is a PIN another user holds.) */
const CREDENTIAL_OCCUPIED = 3

/** A walk that cannot end by `nextUserIndex` stops here (a misbehaving lock must not loop us). */
const MAX_WALK = 1024

export const COLD_LOCK_CREDENTIALS: LockCredentialsStatus = {
  supported: null,
  users: [],
  maxUsers: null,
  refreshedAt: null,
}

export interface LockCredentialsDeps {
  /** One DoorLock command on this endpoint; throws when the node cannot be reached. */
  readonly invoke: (commandName: string, args: Record<string, unknown>) => Promise<unknown>
  /** A DoorLock attribute as the gateway cached it; `undefined` = never reported. */
  readonly attribute: (attributeId: number) => unknown
  readonly read: () => LockCredentialsStatus
  readonly write: (status: LockCredentialsStatus) => void
  /** A user changed: drop the cached name of the slot. */
  readonly invalidateName: (userIndex: number) => void
  /** A complete walk: the users the lock holds now, and who holds each slot. */
  readonly onWalked: (
    users: readonly LockUser[],
    holders: ReadonlyMap<number, LockUserHolder>,
  ) => void
  /** Dominevo set or cleared a credential of this user: the same person, other credentials. */
  readonly onCredentials: (userIndex: number, credentials: readonly LockCredential[]) => void
  /** The slot was emptied or filled anew: whatever was known of its holder is void. */
  readonly onHolderChanged: (userIndex: number) => void
  readonly now?: () => number
  /** A lock refusal, for the log. Never carries a credential. */
  readonly onRefused: (what: string, reason: LockCredentialsRefusal, code: number | null) => void
  /** A transport fault (no lock status): the operation and the error CLASS, never a message. */
  readonly onFault: (what: string, errorClass: string) => void
}

const refuse = (
  reason: LockCredentialsRefusal,
  code: number | null = null,
): {
  readonly ok: false
  readonly reason: LockCredentialsRefusal
  readonly code: number | null
} => ({
  ok: false,
  reason,
  code,
})

/**
 * What a command error says when it is the lock answering (matter.js `StatusResponseError`):
 * `code` is the Interaction Model status (0x7e = UnsupportedAccess), `clusterCode` the
 * DoorLock-specific one when the lock gave one. `null` = not the lock answering, a transport
 * fault. The reported `code` is the cluster status when there is one, else the IM status.
 */
function lockStatus(err: unknown): { readonly im: number; readonly code: number } | null {
  if (typeof err !== 'object' || err === null) return null
  const im: unknown = Reflect.get(err, 'code')
  if (typeof im !== 'number') return null
  const cluster: unknown = Reflect.get(err, 'clusterCode')
  return { im, code: typeof cluster === 'number' ? cluster : im }
}

/** The error's class, never its message: a lower layer may echo the command's arguments. */
function errorClass(err: unknown): string {
  return err instanceof Error ? err.name : typeof err
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? Object.fromEntries(Object.entries(value))
    : null
}

function credentialsOf(raw: unknown): LockCredential[] {
  if (!Array.isArray(raw)) return []
  const out: LockCredential[] = []
  for (const entry of raw) {
    const row = asRecord(entry)
    const kind = KIND_OF_TYPE.get(Number(row?.['credentialType']))
    const index = row?.['credentialIndex']
    if (kind !== undefined && typeof index === 'number') out.push({ kind, index })
  }
  return out
}

/** What a `GetUser` answer says about one slot; `null` when the slot is free. */
function userOfResponse(userIndex: number, raw: unknown): LockUser | null {
  const row = asRecord(raw)
  const status = row?.['userStatus']
  if (row === null || typeof status !== 'number' || status === 0) return null
  const name = row['userName']
  return {
    userIndex,
    name: typeof name === 'string' && name.trim().length > 0 ? name.trim() : null,
    enabled: status === USER_ENABLED,
    credentials: credentialsOf(row['credentials']),
    readOnly: null,
  }
}

/** Who the answer says holds the slot, in the lock's own identifiers. */
function holderOfResponse(raw: unknown): LockUserHolder {
  const row = asRecord(raw)
  const uniqueId = row?.['userUniqueId']
  const credentials = row?.['credentials']
  return lockUserHolder(
    typeof uniqueId === 'number' ? uniqueId : null,
    Array.isArray(credentials) ? credentialsOf(credentials) : null,
  )
}

function nextIndexOf(raw: unknown): number | null {
  const next = asRecord(raw)?.['nextUserIndex']
  return typeof next === 'number' ? next : null
}

export class LockCredentialsService {
  constructor(private readonly deps: LockCredentialsDeps) {}

  /** The lock's User feature, from the cached FeatureMap; `null` = not reported yet (D393). */
  supported(): boolean | null {
    return this.feature(USER_FEATURE)
  }

  private feature(bit: number): boolean | null {
    const map = this.deps.attribute(DoorLockUserAttribute.FeatureMap)
    if (typeof map === 'number') return (map & bit) !== 0
    if (typeof map === 'bigint') return (map & BigInt(bit)) !== 0n
    return null
  }

  private maxUsers(): number | null {
    const max = this.deps.attribute(DoorLockUserAttribute.NumberOfTotalUsersSupported)
    return typeof max === 'number' && max > 0 ? max : null
  }

  /**
   * Walk the table. The slice is replaced only by a COMPLETE walk: a refusal or a fault
   * half way keeps the previous slice (a partial table would read as users that vanished).
   */
  async refreshUsers(): Promise<LockCredentialsRefreshResult> {
    if (this.supported() === false) {
      this.deps.onRefused('refreshUsers', 'unsupported', null)
      return refuse('unsupported')
    }
    const users: LockUser[] = []
    const holders = new Map<number, LockUserHolder>()
    let index = 1
    try {
      for (let step = 0; step < MAX_WALK; step += 1) {
        const answer = await this.deps.invoke('getUser', { userIndex: index })
        const user = userOfResponse(index, answer)
        if (user !== null) {
          users.push(user)
          holders.set(index, holderOfResponse(answer))
        }
        const next = nextIndexOf(answer)
        if (next === null || next <= index) break
        index = next
      }
    } catch (err: unknown) {
      return this.failed('refreshUsers', err)
    }
    const status: LockCredentialsStatus = {
      supported: this.supported(),
      users,
      maxUsers: this.maxUsers(),
      refreshedAt: (this.deps.now ?? Date.now)(),
    }
    this.deps.write(status)
    this.deps.onWalked(users, holders)
    return { ok: true, status }
  }

  createUser(input: { name: string; enabled: boolean }): Promise<LockCredentialsChangeResult> {
    return this.change('createUser', async (status) => {
      if (status.refreshedAt === null) return refuse('refresh-first')
      const taken = new Set(status.users.map((u) => u.userIndex))
      const limit = status.maxUsers ?? Math.max(0, ...taken) + 1
      let userIndex = 1
      while (userIndex <= limit && taken.has(userIndex)) userIndex += 1
      if (userIndex > limit) return refuse('no-free-slot')
      try {
        await this.deps.invoke('setUser', {
          operationType: OP_ADD,
          userIndex,
          userName: input.name,
          userUniqueId: null,
          userStatus: input.enabled ? USER_ENABLED : USER_DISABLED,
          userType: 0,
          credentialRule: 0,
        })
      } catch (err: unknown) {
        // The slot was free in our table: a lock that refuses the Add says the table is stale
        // (access refusals stay `read-only`, handled by `change`).
        const answered = lockStatus(err)
        if (answered === null || answered.im === STATUS_UNSUPPORTED_ACCESS) throw err
        return refuse('stale-table', answered.code)
      }
      const user: LockUser = {
        userIndex,
        name: input.name,
        enabled: input.enabled,
        credentials: [],
        readOnly: null,
      }
      this.store(status, [...status.users, user])
      this.deps.onHolderChanged(userIndex)
      return { ok: true, userIndex }
    })
  }

  renameUser(userIndex: number, name: string): Promise<LockCredentialsChangeResult> {
    return this.modifyUser('renameUser', userIndex, { userName: name, userStatus: null }, (u) => ({
      ...u,
      name,
    }))
  }

  setUserEnabled(userIndex: number, enabled: boolean): Promise<LockCredentialsChangeResult> {
    return this.modifyUser(
      'setUserEnabled',
      userIndex,
      { userName: null, userStatus: enabled ? USER_ENABLED : USER_DISABLED },
      (u) => ({ ...u, enabled }),
    )
  }

  deleteUser(userIndex: number): Promise<LockCredentialsChangeResult> {
    return this.change('deleteUser', async (status) => {
      if (!status.users.some((u) => u.userIndex === userIndex)) return refuse('not-found')
      await this.deps.invoke('clearUser', { userIndex })
      this.store(
        status,
        status.users.filter((u) => u.userIndex !== userIndex),
      )
      this.deps.invalidateName(userIndex)
      this.deps.onHolderChanged(userIndex)
      return { ok: true, userIndex }
    })
  }

  /** The PIN is read here, written into the command, and dropped. */
  setCredential(userIndex: number, pin: string): Promise<LockCredentialsChangeResult> {
    return this.change('setCredential', async (status) => {
      if (this.feature(PIN_FEATURE) === false) return refuse('unsupported')
      const user = status.users.find((u) => u.userIndex === userIndex)
      if (user === undefined) return refuse('not-found')
      const held = user.credentials.find((c) => c.kind === 'pin')
      const credentialIndex = held?.index ?? this.freePinSlot(status)
      if (credentialIndex === null) return refuse('no-free-slot')
      const answer = asRecord(
        await this.deps.invoke('setCredential', {
          operationType: held === undefined ? OP_ADD : OP_MODIFY,
          credential: { credentialType: CREDENTIAL_TYPE.pin, credentialIndex },
          credentialData: new TextEncoder().encode(pin),
          userIndex,
          userStatus: null,
          userType: null,
        }),
      )
      const code = answer?.['status']
      if (typeof code === 'number' && code !== CREDENTIAL_SUCCESS) {
        // Occupied on an Add: the slot we picked is taken, so our table is stale.
        return refuse(
          held === undefined && code === CREDENTIAL_OCCUPIED ? 'stale-table' : 'rejected',
          code,
        )
      }
      if (held === undefined) {
        const credentials: readonly LockCredential[] = [
          ...user.credentials,
          { kind: 'pin', index: credentialIndex },
        ]
        this.store(
          status,
          status.users.map((u) =>
            u.userIndex === userIndex ? { ...u, credentials: [...credentials] } : u,
          ),
        )
        this.deps.onCredentials(userIndex, credentials)
      }
      return { ok: true, userIndex }
    })
  }

  clearCredential(
    userIndex: number,
    kind: LockCredentialKind,
    index: number | undefined,
  ): Promise<LockCredentialsChangeResult> {
    return this.change('clearCredential', async (status) => {
      const user = status.users.find((u) => u.userIndex === userIndex)
      if (user === undefined) return refuse('not-found')
      const targets = user.credentials.filter(
        (c) => c.kind === kind && (index === undefined || c.index === index),
      )
      if (targets.length === 0) return refuse('not-found')
      const cleared = new Set<number>()
      try {
        for (const target of targets) {
          await this.deps.invoke('clearCredential', {
            credential: {
              credentialType: CREDENTIAL_TYPE[kind],
              credentialIndex: target.index,
            },
          })
          cleared.add(target.index)
        }
      } finally {
        // Whatever the lock did clear before a refusal is gone: the slice follows the lock.
        if (cleared.size > 0) {
          const current = this.deps.read()
          this.store(
            current,
            current.users.map((u) =>
              u.userIndex === userIndex
                ? {
                    ...u,
                    credentials: u.credentials.filter(
                      (c) => c.kind !== kind || !cleared.has(c.index),
                    ),
                  }
                : u,
            ),
          )
          this.deps.onCredentials(
            userIndex,
            this.deps.read().users.find((u) => u.userIndex === userIndex)?.credentials ?? [],
          )
        }
      }
      return { ok: true, userIndex }
    })
  }

  private freePinSlot(status: LockCredentialsStatus): number | null {
    const used = new Set(
      status.users.flatMap((u) =>
        u.credentials.filter((c) => c.kind === 'pin').map((c) => c.index),
      ),
    )
    const supportedPins = this.deps.attribute(DoorLockUserAttribute.NumberOfPINUsersSupported)
    const limit =
      typeof supportedPins === 'number' && supportedPins > 0
        ? supportedPins
        : Math.max(0, ...used) + 1
    for (let slot = 1; slot <= limit; slot += 1) if (!used.has(slot)) return slot
    return null
  }

  private modifyUser(
    what: string,
    userIndex: number,
    fields: { userName: string | null; userStatus: number | null },
    apply: (user: LockUser) => LockUser,
  ): Promise<LockCredentialsChangeResult> {
    return this.change(what, async (status) => {
      if (!status.users.some((u) => u.userIndex === userIndex)) return refuse('not-found')
      await this.deps.invoke('setUser', {
        operationType: OP_MODIFY,
        userIndex,
        userName: fields.userName,
        userUniqueId: null,
        userStatus: fields.userStatus,
        userType: null,
        credentialRule: null,
      })
      this.store(
        status,
        status.users.map((u) => (u.userIndex === userIndex ? apply(u) : u)),
      )
      this.deps.invalidateName(userIndex)
      return { ok: true, userIndex }
    })
  }

  private store(status: LockCredentialsStatus, users: readonly LockUser[]): void {
    this.deps.write({
      ...status,
      users: [...users].toSorted((a, b) => a.userIndex - b.userIndex),
    })
  }

  /**
   * One change: refused up front on a lock without a user table; a command the lock answers
   * with a failure status becomes a typed refusal; a transport fault is logged and rethrown
   * as an error WE word (see {@link failed}).
   */
  private async change(
    what: string,
    run: (status: LockCredentialsStatus) => Promise<LockCredentialsChangeResult>,
  ): Promise<LockCredentialsChangeResult> {
    if (this.supported() === false) {
      this.deps.onRefused(what, 'unsupported', null)
      return refuse('unsupported')
    }
    try {
      const result = await run(this.deps.read())
      if (!result.ok) this.deps.onRefused(what, result.reason, result.code)
      return result
    } catch (err: unknown) {
      return this.failed(what, err)
    }
  }

  /**
   * A command that threw. The lock answering with a status is a typed refusal. Anything else
   * is logged (operation and error class only) and rethrown as an error built here: a lower
   * layer may echo the command's arguments, a PIN included, in its message.
   */
  private failed(
    what: string,
    err: unknown,
  ): { ok: false; reason: LockCredentialsRefusal; code: number | null } {
    const answered = lockStatus(err)
    if (answered === null) {
      const kind = errorClass(err)
      this.deps.onFault(what, kind)
      throw new Error(`matter lock ${what} failed: ${kind}`)
    }
    const reason = answered.im === STATUS_UNSUPPORTED_ACCESS ? 'read-only' : 'rejected'
    this.deps.onRefused(what, reason, answered.code)
    return refuse(reason, answered.code)
  }
}
