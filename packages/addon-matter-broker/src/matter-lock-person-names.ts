/**
 * The names DOMINEVO gives a lock's users (planning#1683, D1303).
 *
 * Many locks store no name for a user, and one that does holds ten characters. So the addon
 * that owns the lock keeps its own name per user SLOT, in its per-device store: free text, or a
 * household account whose display name is read live, so renaming the account renames the user.
 *
 * ONE authority and ONE resolution point: a name is resolved here, once, when the lock reports
 * an operation. It is frozen on the principal, and everything that shows a principal (rule text,
 * "Operated by", Interactions, automation variables) reads it from there. Naming writes nothing
 * to the lock. The account id never leaves this file except to the admin who picks it.
 *
 * A slot that is emptied or filled anew forgets its name: the next person in that slot is somebody
 * else. The lock says so with an event, which may arrive days late or be replayed, so each name
 * remembers when it was given: only a LATER change takes it away. A change nobody heard of is
 * found by a read of the table, as far as `matter-lock-user-holder.ts` can tell.
 */
import { z } from 'zod'
import {
  LockUserAssignmentSchema,
  type IScopedLogger,
  type LockUserAssignment,
  type LockUserNaming,
} from '@dominevo/types'
import type { MatterLockPortSet } from './matter-lock-ports.js'
import {
  holderChanged,
  holderKnown,
  type LockUserHolder,
  LockUserHolderSchema,
} from './matter-lock-user-holder.js'

/** The key in the addon's per-device store. */
export const LOCK_USER_NAMES_KEY = 'lockUserNames'

/** The longest an operation waits for a name; past it the last known one is used. */
export const NAME_BOUND_MS = 1_000

/** A moment of the lock: the hub's clock, and the node's last event number (`null` = not known). */
const LockMomentSchema = z.object({ at: z.number(), event: z.number().nullable() })

const StoredNameSchema = z.object({
  assignment: LockUserAssignmentSchema,
  given: LockMomentSchema,
  /** Who held the slot when it was named, brought up to date by every read that finds them. */
  holder: LockUserHolderSchema.nullable(),
})
type StoredName = z.infer<typeof StoredNameSchema>
const StoredNamesSchema = z.record(z.string(), StoredNameSchema)

/** When a change of the lock's table happened, as its event says; `null` = it does not say. */
export interface LockChangeMoment {
  readonly at: number | null
  readonly event: number | null
}

/** The change was already past when the name was given. Untold is not past. */
function isPast(change: LockChangeMoment, given: StoredName['given']): boolean {
  if (change.event !== null && given.event !== null) return change.event <= given.event
  return change.at !== null && change.at < given.at
}

/** A name that can be told now, or one that needs a read first. */
export type NameNow =
  | { readonly ready: true; readonly name: string | null }
  | { readonly ready: false }

export interface LockPersonNamesDeps {
  readonly deviceId: number
  readonly ports: () => MatterLockPortSet | null
  readonly logger: IScopedLogger
  readonly boundMs?: number
  /** The number of the last event this node sent; `null` = none heard yet. */
  readonly lastEvent: () => number | null
  /** Who holds a slot, as last read; `null` = not known. */
  readonly holderOf: (userIndex: number) => LockUserHolder | null
}

export class LockPersonNames {
  private assigned: ReadonlyMap<number, StoredName> | null = null
  /** The last display names read, for when the accounts cannot be read right now. */
  private accounts: ReadonlyMap<string, string> = new Map()
  /** Writes one after the other: two quick changes must not drop each other. */
  private tail: Promise<void> = Promise.resolve()

  constructor(private readonly deps: LockPersonNamesDeps) {}

  /** The name without a read, when it can be told: loaded, and not an account's. */
  nameNow(userIndex: number): NameNow {
    if (this.deps.ports() === null) return { ready: true, name: null }
    if (this.assigned === null) return { ready: false }
    const assignment = this.assigned.get(userIndex)?.assignment
    if (assignment === undefined) return { ready: true, name: null }
    return assignment.kind === 'name' ? { ready: true, name: assignment.name } : { ready: false }
  }

  /** The name, read live and bounded. Never throws: a failed read answers what is known. */
  async nameOf(userIndex: number): Promise<string | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const bound = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.deps.boundMs ?? NAME_BOUND_MS)
    })
    const read = this.readAll().catch((err: unknown) => this.readFailed(err))
    await Promise.race([read, bound])
    clearTimeout(timer)
    return this.resolved(this.assigned?.get(userIndex)?.assignment)
  }

  /** Every name given, with what it reads as now. REJECTS when the store cannot be read. */
  async list(): Promise<readonly LockUserNaming[]> {
    const assigned = await this.load()
    if ([...assigned.values()].some((n) => n.assignment.kind === 'account')) {
      await this.readAccounts().catch((err: unknown) => this.readFailed(err))
    }
    return [...assigned]
      .map(([userIndex, { assignment }]) => ({
        userIndex,
        assignment,
        name: this.resolved(assignment),
      }))
      .toSorted((a, b) => a.userIndex - b.userIndex)
  }

  /** Give a user a name, or take it away (`null`). `false` = the account does not exist. */
  async assign(userIndex: number, assignment: LockUserAssignment | null): Promise<boolean> {
    if (assignment?.kind === 'account') {
      await this.readAccounts()
      if (!this.accounts.has(assignment.accountId)) return false
    }
    const given = { at: Date.now(), event: this.deps.lastEvent() }
    await this.change((names) => {
      if (assignment === null) names.delete(userIndex)
      else names.set(userIndex, { assignment, given, holder: this.deps.holderOf(userIndex) })
    })
    return true
  }

  /**
   * The slot was emptied or given to somebody (`null` = every slot): the name was not theirs.
   * `change` = when, for a change the LOCK told of; one from before the name was given is a replay.
   */
  forget(userIndex: number | null, change: LockChangeMoment = { at: null, event: null }): void {
    void this.change((names) => {
      for (const [slot, { given }] of [...names]) {
        if ((userIndex === null || slot === userIndex) && !isPast(change, given)) names.delete(slot)
      }
    }).catch((err: unknown) => this.readFailed(err))
  }

  /** After a complete walk: a slot the lock no longer holds, or that somebody else holds now. */
  reconcile(holders: ReadonlyMap<number, LockUserHolder>): void {
    void this.change((names) => {
      for (const [slot, name] of [...names]) {
        const now = holders.get(slot)
        const gone = now === undefined || (name.holder !== null && holderChanged(name.holder, now))
        if (gone) names.delete(slot)
        else names.set(slot, { ...name, holder: holderKnown(name.holder, now) })
      }
    }).catch((err: unknown) => this.readFailed(err))
  }

  /** Dominevo itself changed this user's credentials: the same person, with other ones. */
  rebase(userIndex: number, holder: LockUserHolder): void {
    void this.change((names) => {
      const name = names.get(userIndex)
      if (name === undefined) return
      names.set(userIndex, { ...name, holder: holderKnown(name.holder, holder) })
    }).catch((err: unknown) => this.readFailed(err))
  }

  private resolved(assignment: LockUserAssignment | undefined): string | null {
    if (assignment === undefined) return null
    if (assignment.kind === 'name') return assignment.name
    return this.accounts.get(assignment.accountId) ?? null
  }

  private async readAll(): Promise<void> {
    const assigned = await this.load()
    if ([...assigned.values()].some((n) => n.assignment.kind === 'account'))
      await this.readAccounts()
  }

  private async readAccounts(): Promise<void> {
    const ports = this.deps.ports()
    if (ports !== null) this.accounts = await ports.accountNames()
  }

  private async load(): Promise<ReadonlyMap<number, StoredName>> {
    if (this.assigned !== null) return this.assigned
    const ports = this.deps.ports()
    if (ports === null) return new Map()
    const store = await ports.readStore(this.deps.deviceId)
    const parsed = StoredNamesSchema.safeParse(store[LOCK_USER_NAMES_KEY] ?? {})
    if (!parsed.success) {
      this.deps.logger.warn('Lock user names in the device store are unreadable; none is used', {
        tags: { deviceId: this.deps.deviceId },
      })
    }
    // A change that landed while this read was in flight is newer than it.
    this.assigned ??= new Map(
      Object.entries(parsed.success ? parsed.data : {}).map(([slot, a]) => [Number(slot), a]),
    )
    return this.assigned
  }

  private change(edit: (names: Map<number, StoredName>) => void): Promise<void> {
    const run = this.tail.then(async () => {
      const ports = this.deps.ports()
      if (ports === null) throw new Error('no device store is bound')
      const before = await this.load()
      const next = new Map(before)
      edit(next)
      if (JSON.stringify([...next]) === JSON.stringify([...before])) return
      await ports.writeStore(this.deps.deviceId, {
        [LOCK_USER_NAMES_KEY]: Object.fromEntries([...next].map(([k, v]) => [String(k), v])),
      })
      this.assigned = next
    })
    this.tail = run.catch(() => undefined)
    return run
  }

  private readFailed(err: unknown): void {
    this.deps.logger.warn('Lock user names could not be read or saved; the last known are used', {
      tags: { deviceId: this.deps.deviceId },
      meta: { errorClass: err instanceof Error ? err.name : typeof err },
    })
  }
}
