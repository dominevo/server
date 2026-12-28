/**
 * The cameras a PERSON stopped the notifications of, for themselves (planning#1504).
 *
 * Not a snooze (no end, no digest) and not the house-wide mute (`device-mute-store.ts`, which an
 * administrator sets and which also takes the camera out of the alarm): one row per
 * (person, camera), judged per recipient by `my-device-stop-verdict.ts`.
 *
 * The rows are mirrored in RAM and re-read on every drain tick, like the snooze windows, so a stop
 * set on the hub reaches the evaluating node within one tick. A failed read keeps the last answer.
 */
import type { IScopedLogger, RecordKindHandle } from '@dominevo/types'
import { DurableLedger, type DurableLedgerSpec } from '../durable/durable-ledger.js'
import type { DurableLedgerBody } from '../durable/durable-record-body.js'
import type { DurableKindDeps } from '../durable/durable-wiring.js'
import { ncDurableRecordKinds } from './nc-durable-record-kinds.js'

/**
 * @durable class=ledger owner=notification-center
 *   write="a person stops or restarts the notifications of one camera for themselves; write-through"
 *   retention="kept until the person restarts it or the device is removed (device-removal-hook)"
 */
const NC_MY_DEVICE_STOPS_COLLECTION = 'notification-center:my-device-stops'

export interface NcMyDeviceStop {
  readonly userId: string
  readonly deviceId: number
  readonly stoppedAt: number
}

function stopKey(userId: string, deviceId: number): string {
  return `${userId}|${deviceId}`
}

const NC_MY_DEVICE_STOPS_SPEC: DurableLedgerSpec<NcMyDeviceStop> = {
  collection: NC_MY_DEVICE_STOPS_COLLECTION,
  columns: [
    { name: 'id', type: 'TEXT', primaryKey: true, notNull: true },
    { name: 'userId', type: 'TEXT', notNull: true },
    { name: 'deviceId', type: 'INTEGER', notNull: true },
    { name: 'stoppedAt', type: 'INTEGER', notNull: true },
  ],
  // A stop that lived only in RAM would end at the next restart, silently: the store goes first.
  writeMode: 'write-through',
  keyOf: ({ userId, deviceId }) => stopKey(userId, deviceId),
  toValue: ({ userId, deviceId, stoppedAt }) => ({ userId, deviceId, stoppedAt }),
  fromRecord: (_key, { userId, deviceId, stoppedAt }) =>
    typeof userId === 'string' &&
    userId.length > 0 &&
    typeof deviceId === 'number' &&
    Number.isInteger(deviceId) &&
    typeof stoppedAt === 'number'
      ? { userId, deviceId, stoppedAt }
      : null,
  deviceIdOf: ({ deviceId }) => deviceId,
}

export interface NcMyDeviceStopStoreDeps extends DurableKindDeps {
  readonly logger: IScopedLogger
  readonly now?: () => number
}

export class NcMyDeviceStopStore {
  private readonly stops: DurableLedger<NcMyDeviceStop>
  private readonly kind: RecordKindHandle<DurableLedgerBody>
  private readonly now: () => number
  /** Reads and writes in turn: a read begun before a write must not put the old answer back. */
  private turn: Promise<unknown> = Promise.resolve()

  constructor(deps: NcMyDeviceStopStoreDeps) {
    this.now = deps.now ?? ((): number => Date.now())
    this.kind = deps.records.kind(ncDurableRecordKinds['my-device-stops'])
    this.stops = new DurableLedger({
      spec: NC_MY_DEVICE_STOPS_SPEC,
      kind: this.kind,
      logger: deps.logger,
    })
  }

  private inTurn<T>(run: () => Promise<T>): Promise<T> {
    const next = this.turn.then(run)
    this.turn = next.catch(() => undefined)
    return next
  }

  /** (Re)read every stop: at boot and on the drain tick. Never throws; a failure is logged. */
  async load(): Promise<void> {
    await this.inTurn(() => this.stops.load())
  }

  isStopped(userId: string, deviceId: number): boolean {
    return this.stops.has(stopKey(userId, deviceId))
  }

  /** Has anybody stopped this camera? */
  isStoppedByAnyone(deviceId: number): boolean {
    return this.stops.snapshot().some((stop) => stop.deviceId === deviceId)
  }

  /** The cameras `userId` stopped. Throws while the stops were never read (D315). */
  async listFor(userId: string): Promise<readonly number[]> {
    if (!this.stops.hasAnswered()) await this.load()
    if (!this.stops.hasAnswered()) throw new Error('the stopped cameras could not be read')
    return this.stops
      .snapshot()
      .filter((stop) => stop.userId === userId)
      .map((stop) => stop.deviceId)
      .toSorted((a, b) => a - b)
  }

  /** Idempotent. Throws when the write did not land, and nothing changed then. */
  async set(userId: string, deviceId: number, stopped: boolean): Promise<void> {
    await this.inTurn(async () => {
      const key = stopKey(userId, deviceId)
      if (!stopped) {
        await this.kind.delete(key)
        this.stops.evict(key)
      } else if (!this.stops.has(key)) {
        await this.stops.put({ userId, deviceId, stoppedAt: this.now() })
      }
    })
  }

  /** The device is removed: its rows go with the removal hook's own delete. */
  evictDevice(deviceId: number): void {
    this.stops.evictDevice(deviceId)
  }
}
