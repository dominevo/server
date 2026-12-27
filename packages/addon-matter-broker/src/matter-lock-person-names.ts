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
 * A slot that is emptied forgets its name: the next person in that slot is somebody else.
 */
import { z } from 'zod'
import {
  LockUserAssignmentSchema,
  type IScopedLogger,
  type LockUserAssignment,
  type LockUserNaming,
} from '@dominevo/types'
import type { MatterLockPortSet } from './matter-lock-ports.js'

/** The key in the addon's per-device store. */
export const LOCK_USER_NAMES_KEY = 'lockUserNames'

/** The longest an operation waits for a name; past it the last known one is used. */
export const NAME_BOUND_MS = 1_000

const StoredNamesSchema = z.record(z.string(), LockUserAssignmentSchema)

/** A name that can be told now, or one that needs a read first. */
export type NameNow =
  | { readonly ready: true; readonly name: string | null }
  | { readonly ready: false }

export interface LockPersonNamesDeps {
  readonly deviceId: number
  readonly ports: () => MatterLockPortSet | null
  readonly logger: IScopedLogger
  readonly boundMs?: number
}

export class LockPersonNames {
  private assigned: ReadonlyMap<number, LockUserAssignment> | null = null
  /** The last display names read, for when the accounts cannot be read right now. */
  private accounts: ReadonlyMap<string, string> = new Map()
  /** Writes one after the other: two quick changes must not drop each other. */
  private tail: Promise<void> = Promise.resolve()

  constructor(private readonly deps: LockPersonNamesDeps) {}

  /** The name without a read, when it can be told: loaded, and not an account's. */
  nameNow(userIndex: number): NameNow {
    if (this.deps.ports() === null) return { ready: true, name: null }
    if (this.assigned === null) return { ready: false }
    const assignment = this.assigned.get(userIndex)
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
    return this.resolved(this.assigned?.get(userIndex))
  }

  /** Every name given, with what it reads as now. REJECTS when the store cannot be read. */
  async list(): Promise<readonly LockUserNaming[]> {
    const assigned = await this.load()
    if ([...assigned.values()].some((a) => a.kind === 'account')) {
      await this.readAccounts().catch((err: unknown) => this.readFailed(err))
    }
    return [...assigned]
      .map(([userIndex, assignment]) => ({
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
    await this.change((names) => {
      if (assignment === null) names.delete(userIndex)
      else names.set(userIndex, assignment)
    })
    return true
  }

  /** The slot was emptied (`null` = every slot): whoever comes next is somebody else. */
  forget(userIndex: number | null): void {
    void this.change((names) => {
      if (userIndex === null) names.clear()
      else names.delete(userIndex)
    }).catch((err: unknown) => this.readFailed(err))
  }

  /** After a complete walk: names of slots the lock no longer holds are forgotten. */
  keepOnly(slots: readonly number[]): void {
    void this.change((names) => {
      for (const slot of names.keys()) if (!slots.includes(slot)) names.delete(slot)
    }).catch((err: unknown) => this.readFailed(err))
  }

  private resolved(assignment: LockUserAssignment | undefined): string | null {
    if (assignment === undefined) return null
    if (assignment.kind === 'name') return assignment.name
    return this.accounts.get(assignment.accountId) ?? null
  }

  private async readAll(): Promise<void> {
    const assigned = await this.load()
    if ([...assigned.values()].some((a) => a.kind === 'account')) await this.readAccounts()
  }

  private async readAccounts(): Promise<void> {
    const ports = this.deps.ports()
    if (ports !== null) this.accounts = await ports.accountNames()
  }

  private async load(): Promise<ReadonlyMap<number, LockUserAssignment>> {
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

  private change(edit: (names: Map<number, LockUserAssignment>) => void): Promise<void> {
    const run = this.tail.then(async () => {
      const ports = this.deps.ports()
      if (ports === null) throw new Error('no device store is bound')
      const before = await this.load()
      const next = new Map(before)
      edit(next)
      if (next.size === before.size && [...next].every(([k, v]) => before.get(k) === v)) return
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
