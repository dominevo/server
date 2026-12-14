/**
 * The lock-operations ledger (planning#1234): what a lock says about who operated it, kept for
 * EVERY provider. Matter writes `lastOperation` on the slice with a principal; Home Assistant and
 * Homematic write it too, and neither has event fires - so the slice's `lastOperation.at`
 * advancing is the one signal all of them share.
 *
 * Written from `DeviceStateChanged` of `lock-control`, which is telemetry and may be dropped
 * (D8): a missed operation is a row history lacks, never a wrong answer. Nothing here decides a
 * device's state. A row is idempotent on `${deviceId}:${at}`, so a restart that re-reads the same
 * operation rewrites its row and adds none.
 */
import {
  type DeviceLockOperation,
  type DevicePrincipal,
  type IScopedLogger,
  type LockPrincipalSummary,
  LockOperationSchema,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import {
  DEVICE_LOCK_OPERATIONS_KIND,
  deviceLockOperationsRecordKinds,
} from './device-lock-operations-record-kinds.js'
import { sweepKindBefore } from './sweep-kind.js'

export const LOCK_CAP_NAME = 'lock-control'

/** Rows read for one picker answer; older rows are left unread and `complete` says so. */
export const LOCK_PRINCIPALS_SCAN_MAX = 1_000
const SCAN_PAGE = 200

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export interface LockOperationsLedgerDeps {
  readonly records: RecordsAccess
  readonly logger: IScopedLogger
  readonly yieldNow?: () => Promise<void>
}

export interface LockPrincipalsAnswer {
  readonly principals: readonly LockPrincipalSummary[]
  readonly complete: boolean
}

/** One user is one slot when the lock names it, else one name. */
function identityOf(principal: DevicePrincipal): string | null {
  if (principal.userRef !== null) return `ref:${principal.userRef}`
  if (principal.name !== null) return `name:${principal.name.trim().toLowerCase()}`
  return null
}

export class LockOperationsLedger {
  private handle: RecordKindHandle<DeviceLockOperation> | null = null
  private tail: Promise<void> = Promise.resolve()
  private readonly newest = new Map<number, number>()
  private readonly removing = new Set<number>()

  constructor(private readonly deps: LockOperationsLedgerDeps) {}

  async open(): Promise<void> {
    await this.deps.records.declare(deviceLockOperationsRecordKinds)
    this.handle = this.deps.records.kind(
      deviceLockOperationsRecordKinds[DEVICE_LOCK_OPERATIONS_KIND],
    )
  }

  private kind(): RecordKindHandle<DeviceLockOperation> {
    if (this.handle === null) throw new Error('the lock-operations ledger is not open yet')
    return this.handle
  }

  /**
   * Take one confirmed slice of a device. Only `lock-control` is read, and only when its
   * `lastOperation.at` is newer than the last one seen for the device. Never throws.
   */
  handleState(deviceId: number, capName: string, slice: unknown): void {
    if (capName !== LOCK_CAP_NAME) return
    const operation = parseLastOperation(slice)
    if (operation === null) return
    if (this.removing.has(deviceId)) {
      this.deps.logger.debug(
        'lock-operations: an operation is not recorded, the device is being removed',
        {
          tags: { deviceId },
          meta: { at: operation.at },
        },
      )
      return
    }
    const seen = this.newest.get(deviceId)
    if (seen !== undefined && operation.at <= seen) return
    this.newest.set(deviceId, operation.at)
    const row: DeviceLockOperation = {
      id: `${deviceId}:${operation.at}`,
      deviceId,
      at: operation.at,
      operation: operation.operation,
      principal: operation.principal,
    }
    this.tail = this.tail.then(() => this.write(row))
  }

  private async write(row: DeviceLockOperation): Promise<void> {
    try {
      await this.kind().put({
        id: row.id,
        deviceId: row.deviceId,
        at: row.at,
        data: row,
      })
    } catch (err: unknown) {
      // The row is not kept: let the next report of it try again.
      if (this.newest.get(row.deviceId) === row.at) this.newest.delete(row.deviceId)
      this.deps.logger.warn('lock-operations: a lock operation could not be recorded', {
        tags: { deviceId: row.deviceId },
        meta: {
          at: row.at,
          error: err instanceof Error ? err.message : String(err),
        },
      })
    }
  }

  /** Waits for the writes queued so far (a spec, and a clean stop). */
  async settled(): Promise<void> {
    await this.tail
  }

  /** The device's operations in `[from, to]`, newest first. */
  async window(
    deviceId: number,
    from: number,
    to: number,
  ): Promise<readonly DeviceLockOperation[]> {
    const out: DeviceLockOperation[] = []
    let cursor: string | undefined
    for (;;) {
      const page = await this.kind().query({
        deviceId,
        atFrom: from,
        atTo: to + 1,
        desc: true,
        limit: SCAN_PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      out.push(...page.records.map((r) => r.data))
      if (page.nextCursor === null) return out
      cursor = page.nextCursor
    }
  }

  /**
   * The distinct users the lock has named, newest first. A user with neither a name nor a slot
   * is not a candidate. `complete` is false when the scan stopped at its bound.
   */
  async principals(deviceId: number): Promise<LockPrincipalsAnswer> {
    const seen = new Map<string, LockPrincipalSummary>()
    let read = 0
    let cursor: string | undefined
    let complete = true
    while (true) {
      const page = await this.kind().query({
        deviceId,
        desc: true,
        limit: SCAN_PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const record of page.records) {
        read += 1
        const principal = record.data.principal
        if (principal === null) continue
        const key = identityOf(principal)
        if (key === null || seen.has(key)) continue
        seen.set(key, {
          name: principal.name,
          userRef: principal.userRef,
          method: principal.method,
          lastAt: record.data.at,
        })
      }
      if (page.nextCursor === null) break
      if (read >= LOCK_PRINCIPALS_SCAN_MAX) {
        complete = false
        break
      }
      cursor = page.nextCursor
    }
    return { principals: [...seen.values()], complete }
  }

  sweep(cutoff: number): Promise<number> {
    return sweepKindBefore(this.kind(), cutoff, this.deps.yieldNow ?? yieldToEventLoop)
  }

  /** The D865 hook body: how many rows the removal deleted. */
  async removeDevice(deviceId: number): Promise<number> {
    this.removing.add(deviceId)
    try {
      this.newest.delete(deviceId)
      await this.tail
      const counts = await this.deps.records.deleteDevice(deviceId, {
        kinds: [DEVICE_LOCK_OPERATIONS_KIND],
      })
      return counts[DEVICE_LOCK_OPERATIONS_KIND] ?? 0
    } finally {
      this.removing.delete(deviceId)
    }
  }

  async countByDevice(): Promise<readonly { deviceId: number; count: number }[]> {
    const handle = this.handle
    if (handle === null) return []
    const rows = await handle.aggregate({ op: 'count', groupBy: 'deviceId' })
    const out: { deviceId: number; count: number }[] = []
    for (const row of rows) {
      if (typeof row.group === 'number' && row.value !== null) {
        out.push({ deviceId: row.group, count: row.value })
      }
    }
    return out
  }

  async stop(): Promise<void> {
    await this.tail
  }
}

function parseLastOperation(slice: unknown) {
  if (typeof slice !== 'object' || slice === null) return null
  const raw = Object.entries(slice).find(([key]) => key === 'lastOperation')?.[1]
  const parsed = LockOperationSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}
