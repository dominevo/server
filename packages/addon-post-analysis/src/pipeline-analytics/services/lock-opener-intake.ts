/**
 * The door between the bus and "who opened the lock" (planning#1683): it hears the settled
 * commands and the lock's own edges, and answers for one opening. The answer is a promise beside
 * the edge: the edge itself is handed over without it. The judgement is
 * `lock-command-memory.ts`, the wait `lock-command-cause.ts`, the names `lock-command-names.ts`.
 */
import {
  type AddonApi,
  DeviceCommandSettledEventSchema,
  errMsg,
  EventCategory,
  type IScopedLogger,
  sensorRaisedOf,
  type SystemEvent,
} from '@dominevo/types'
import type { SensorStateChangedData } from '../runtime/wire-subscriptions.js'
import type { NcLockCommandBy } from '../../notification-center/lock-opener.js'
import { sensorSliceRecord } from './event-kinds.js'
import { lockCommandCause } from './lock-command-cause.js'
import { LockCommandMemory } from './lock-command-memory.js'
import { lockCommandBy, type LockCommandNamePorts } from './lock-command-names.js'

const LOCK_CAP = 'lock-control'

export interface LockOpenerIntakePorts {
  readonly names: LockCommandNamePorts
  readonly logger: IScopedLogger
}

/** One lock change as the handler holds it, after the lock's own operation was waited for. */
export interface LockChange {
  readonly data: SensorStateChangedData
  readonly eventTs: number
  readonly startedAt: number
}

export class LockOpenerIntake {
  private readonly commands = new LockCommandMemory()

  constructor(private readonly ports: () => LockOpenerIntakePorts) {}

  onSystemEvent(event: SystemEvent): void {
    if (event.category !== EventCategory.DeviceCommandSettled) return
    const parsed = DeviceCommandSettledEventSchema.safeParse(event.data)
    if (parsed.success) this.commands.record(parsed.data)
  }

  /** Every lock edge, the moment it is seen: one that locks uses up the commands before it. */
  onEdge(data: SensorStateChangedData, eventTs: number): void {
    if (data.capName !== LOCK_CAP) return
    if (sensorRaisedOf('lock', sensorSliceRecord(data.slice)) === false) {
      this.commands.locked(data.deviceId, eventTs)
    }
  }

  /**
   * The search for who opened the lock, started now: `undefined` when this change is not an
   * opening. It is bounded, and a failure of any kind is a missing name, said once.
   */
  whoOpened(change: LockChange): Promise<NcLockCommandBy | null> | undefined {
    const { deviceId, capName, slice } = change.data
    if (capName !== LOCK_CAP) return undefined
    if (sensorRaisedOf('lock', sensorSliceRecord(slice)) !== true) return undefined
    const { logger } = this.ports()
    return Promise.resolve()
      .then(() => this.commandBy(change))
      .catch((err: unknown) => {
        logger.warn('who opened the lock could not be looked up - told without a name', {
          tags: { deviceId },
          meta: { error: errMsg(err) },
        })
        return null
      })
  }

  /** The command behind this change, or `null`: not a lock's opening, or nothing certain. */
  async commandBy(change: LockChange): Promise<NcLockCommandBy | null> {
    const { deviceId, capName, slice } = change.data
    const { eventTs, startedAt } = change
    const value = sensorSliceRecord(slice)
    if (capName !== LOCK_CAP || value === null) return null
    const { names, logger } = this.ports()
    return lockCommandCause(
      {
        causeOf: () => this.commands.causeOf(deviceId, eventTs),
        nameOf: (actor) => lockCommandBy(actor, names),
        sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
        now: () => Date.now(),
        logger,
      },
      { deviceId, value, eventTs, startedAt },
    )
  }
}

function byId(
  rows: readonly { readonly id: string; readonly name: string }[],
): ReadonlyMap<string, string> {
  return new Map(rows.map((row) => [row.id, row.name]))
}

/** The name reads, each from the capability that owns it. */
export function lockCommandNamePorts(api: AddonApi): LockCommandNamePorts {
  return {
    accountNames: async () =>
      byId(
        (await api.userManagement.listUsers.query()).map((u) => ({
          id: u.id,
          name: u.displayName?.trim() || u.username,
        })),
      ),
    addonNames: async () =>
      byId(
        (await api.addons.list.query({})).map(({ manifest }) => ({
          id: manifest.id,
          name: manifest.name ?? '',
        })),
      ),
    actionNames: async () => byId(await api.actions.list.query({})),
    blockNames: async () => byId((await api.coreBlocks.list.query({})).blocks),
  }
}
