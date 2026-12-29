/**
 * The durable half of the delivery index (planning#1384): one row per delivery, so a hub or
 * runner restart no longer makes every older push answer `unknown`.
 *
 * A row is the whole held entry (record, every owner, when it was first registered, when it
 * expires), Zod-validated on read: a row that no longer parses is skipped, never repaired. The
 * index decides what lives and what goes; this only remembers. Writes are write-behind (the
 * mirror in the index is the read surface, a lost write costs one `unknown` after a restart).
 */
import {
  CamProfileSchema,
  isDeliveryRef,
  NcLiveTransportSchema,
  type IScopedLogger,
} from '@dominevo/types'
import { z } from 'zod'
import { DurableLedger, type DurableLedgerSpec } from '../durable/durable-ledger.js'
import { type DurableKindDeps } from '../durable/durable-wiring.js'
import type { DeliveryRecord } from './delivery-index.js'
import { ncDurableRecordKinds } from './nc-durable-record-kinds.js'

/**
 * @durable class=ledger owner=notification-center
 *   write="one app delivery registered with the index (its owners, camera and media), upserted on every registration"
 *   retention="24 h after the last registration and the oldest past 2000 rows (never one whose content asks), dropped by the index; deleted with the camera by the device-removal hook"
 */
const NC_DELIVERY_INDEX_COLLECTION = 'notification-center:delivery-index'

const NC_DELIVERY_INDEX_COLUMNS = [
  { name: 'id', type: 'TEXT' as const, primaryKey: true, notNull: true },
  { name: 'expiresAt', type: 'INTEGER' as const, notNull: true },
  /** The FULL entry (Zod-validated on read). */
  { name: 'row', type: 'JSON' as const, notNull: true },
] as const

export const PersistedDeliverySchema = z.object({
  record: z.object({
    deliveryId: z.string().min(1),
    /** The opaque `dlv_` reference the phone names the delivery by; a row without one is skipped. */
    ref: z.string().refine(isDeliveryRef),
    ownerUserId: z.string().min(1),
    cameraDeviceId: z.number().int().optional(),
    /** Absent on a row stored before D1321: its one live view is `cameraDeviceId`. */
    liveCameras: z.record(z.string(), z.array(z.number().int()).min(1)).optional(),
    media: z.array(
      z.object({
        kind: z.enum(['still', 'gif', 'clip', 'audio']),
        artifactId: z.string().min(1),
      }),
    ),
    actionCodes: z.array(z.string()).optional(),
    liveTransport: NcLiveTransportSchema.optional(),
    liveProfile: CamProfileSchema.optional(),
    reviewSetId: z.string().min(1).optional(),
    contentId: z.string().min(1).optional(),
    asks: z.boolean().optional(),
  }),
  owners: z.array(z.string().min(1)).min(1),
  registeredAt: z.number(),
  expiresAt: z.number(),
})
/** The entry the index holds, as stored. The schema's output is assignable to it. */
export interface PersistedDelivery {
  readonly record: DeliveryRecord
  readonly owners: readonly string[]
  readonly registeredAt: number
  readonly expiresAt: number
}

const SPEC: DurableLedgerSpec<PersistedDelivery> = {
  collection: NC_DELIVERY_INDEX_COLLECTION,
  columns: [...NC_DELIVERY_INDEX_COLUMNS],
  writeMode: 'write-behind',
  keyOf: (row) => row.record.deliveryId,
  toValue: (row) => ({ expiresAt: row.expiresAt, row }),
  fromRecord: (_key, data) => {
    const parsed = PersistedDeliverySchema.safeParse(data['row'])
    return parsed.success ? parsed.data : null
  },
  deviceIdOf: (row) => row.record.cameraDeviceId,
  loadLimit: 10_000,
}

export interface NcDeliveryIndexStoreDeps extends DurableKindDeps {
  readonly logger: IScopedLogger
}

/** What the index asks of its durable half. */
export interface DeliveryIndexStore {
  /** Every stored entry; a failed read answers what is already held (the ledger contract). */
  load(): Promise<readonly PersistedDelivery[]>
  /**
   * Whether a {@link load} has been answered by the store. `load` swallows a failed read, so
   * before this is true an empty index is "not read yet", never "no such delivery".
   */
  hasAnswered(): boolean
  /** Resolves once every save and remove asked so far has run. Never rejects. */
  settled(): Promise<void>
  save(row: PersistedDelivery): void
  remove(deliveryId: string): void
}

export class NcDeliveryIndexStore implements DeliveryIndexStore {
  private readonly ledger: DurableLedger<PersistedDelivery>
  private tail: Promise<void> = Promise.resolve()

  constructor(deps: NcDeliveryIndexStoreDeps) {
    this.ledger = new DurableLedger({
      spec: SPEC,
      kind: deps.records.kind(ncDurableRecordKinds['delivery-index']),
      logger: deps.logger,
    })
  }

  load(): Promise<readonly PersistedDelivery[]> {
    return this.ledger.load()
  }

  hasAnswered(): boolean {
    return this.ledger.hasAnswered()
  }

  settled(): Promise<void> {
    return this.tail
  }

  save(row: PersistedDelivery): void {
    this.enqueue(() => this.ledger.put(row))
  }

  remove(deliveryId: string): void {
    this.enqueue(() => this.ledger.forget(deliveryId))
  }

  /**
   * Writes and deletes run in the order the index asked for them: a registration followed at
   * once by its own eviction must not leave the row behind because the delete overtook the put.
   * Both ledger calls log their own failure, so the chain never rejects.
   */
  private enqueue(op: () => Promise<void>): void {
    this.tail = this.tail.then(op)
  }
}

/**
 * Run `task` once and share its answer, but never cache a failure: a rejected first run is
 * reported to `onFailure` and the next call tries again. The delivery index is hydrated this way,
 * so a boot that failed to attach its store is retried by the next plane that serves.
 */
export function onceUnlessFailed(
  task: () => Promise<void>,
  onFailure: (err: unknown) => void,
): () => Promise<void> {
  let running: Promise<void> | null = null
  return () => {
    running ??= task().catch((err: unknown) => {
      running = null
      onFailure(err)
      throw err
    })
    return running
  }
}
