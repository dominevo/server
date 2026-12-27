/**
 * WHEN the lock's user table is read without anybody asking (planning#1683).
 *
 * A walk wakes a battery lock, so there are exactly two reasons:
 *
 *  - the table was never read: nobody would ever see who the slots are;
 *  - the lock named a slot the table does not hold: it changed since it was read. One read answers
 *    for every such slot, so a table read less than an hour ago is not read again for the next
 *    new user (their name is asked for alone); the first of them to come back after that hour is.
 *
 * Never on a timer. And an attempt that did not help - the lock did not answer, refused, or
 * answered a table that still lacks the slot - is not repeated for a day: the time of it is
 * kept in the device store, so a restart does not start the day again. One line says that the
 * table was read, or that it was not and why. The operator's own "read" is not bound by this.
 */
import type {
  IScopedLogger,
  LockCredentialsRefreshResult,
  LockCredentialsStatus,
} from '@dominevo/types'
import type { MatterLockPortSet } from './matter-lock-ports.js'

/** After an automatic read that did not help, no other one for this long. */
export const AUTO_READ_RETRY_MS = 24 * 60 * 60_000

/** A table read this recently is not read again because one more new user showed up. */
export const AUTO_READ_QUIET_MS = 60 * 60_000

/** The key in the addon's per-device store: when the last automatic read that did not help began. */
export const AUTO_READ_FAILED_KEY = 'lockUserTableFailedAt'

export interface LockTableAutoReadDeps {
  readonly deviceId: number
  readonly ports: () => MatterLockPortSet | null
  /** The lock keeps a user table: `null` = not known, and then nothing is read. */
  readonly supported: () => boolean | null
  readonly table: () => LockCredentialsStatus
  /** Walk the table. A transport fault throws. */
  readonly walk: () => Promise<LockCredentialsRefreshResult>
  readonly logger: IScopedLogger
  readonly now?: () => number
}

type AutoReadReason = 'never-read' | 'unknown-user'

export class LockTableAutoRead {
  private running: Promise<void> | null = null
  private failedAt: number | null | undefined
  private refusalSaid = false
  /** The slots the lock named and the table does not hold: the next walk has to find them all. */
  private wanted: readonly number[] = []

  constructor(private readonly deps: LockTableAutoReadDeps) {}

  /**
   * Read the table if there is a reason to; `slot` is the user the lock just named (`null` =
   * none). Returns at once: `true` = a read is running or starting. Never throws.
   */
  consider(slot: number | null): boolean {
    if (slot !== null && !this.holds(slot)) this.wanted = [...new Set([...this.wanted, slot])]
    if (this.running !== null) return true
    if (this.deps.supported() !== true) return false
    const reason = this.reasonFor(slot)
    if (reason === null || this.resting()) return false
    this.running = this.run(reason).finally(() => {
      this.running = null
    })
    return true
  }

  /** The read in progress has ended. */
  async settled(): Promise<void> {
    await this.running
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private holds(slot: number): boolean {
    return this.deps.table().users.some((u) => u.userIndex === slot)
  }

  private reasonFor(slot: number | null): AutoReadReason | null {
    const table = this.deps.table()
    if (table.refreshedAt === null) return 'never-read'
    if (slot === null || this.holds(slot)) return null
    const age = this.now() - table.refreshedAt
    return age >= 0 && age < AUTO_READ_QUIET_MS ? null : 'unknown-user'
  }

  /** A read that did not help is less than a day old. Said once, then silent until one runs. */
  private resting(): boolean {
    const failedAt = this.failedAt
    if (failedAt === undefined || failedAt === null) return false
    const age = this.now() - failedAt
    if (age < 0 || age >= AUTO_READ_RETRY_MS) return false
    if (!this.refusalSaid) {
      this.refusalSaid = true
      this.deps.logger.info('Matter lock user table not read: the last automatic read failed', {
        tags: { deviceId: this.deps.deviceId },
        meta: { failedAt, retryAfterMs: AUTO_READ_RETRY_MS - age },
      })
    }
    return true
  }

  private async run(reason: AutoReadReason): Promise<void> {
    const tags = { deviceId: this.deps.deviceId }
    try {
      if (this.failedAt === undefined) this.failedAt = await this.loadFailedAt()
      if (this.resting()) return
      // Written BEFORE the walk: a process that dies in it must not walk again at every start.
      await this.remember(this.now())
      const result = await this.deps.walk()
      const held = new Set(result.ok ? result.status.users.map((u) => u.userIndex) : [])
      const helped = result.ok && this.wanted.every((slot) => held.has(slot))
      this.wanted = []
      if (helped) await this.remember(null)
      this.refusalSaid = false
      this.deps.logger.info('Matter lock user table read automatically', {
        tags,
        meta: {
          reason,
          helped,
          ...(result.ok ? { users: result.status.users.length } : { refused: result.reason }),
        },
      })
    } catch (err: unknown) {
      this.refusalSaid = false
      this.deps.logger.warn('Matter lock user table could not be read automatically', {
        tags,
        meta: {
          reason,
          errorClass: err instanceof Error ? err.name : typeof err,
          retryAfterMs: AUTO_READ_RETRY_MS,
        },
      })
    }
  }

  private async loadFailedAt(): Promise<number | null> {
    const store = await this.deps.ports()?.readStore(this.deps.deviceId)
    const raw = store?.[AUTO_READ_FAILED_KEY]
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
  }

  private async remember(failedAt: number | null): Promise<void> {
    this.failedAt = failedAt
    await this.deps.ports()?.writeStore(this.deps.deviceId, { [AUTO_READ_FAILED_KEY]: failedAt })
  }
}
