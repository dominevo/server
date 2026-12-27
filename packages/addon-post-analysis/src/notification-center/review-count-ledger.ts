/**
 * What people said of the count of a zone (planning#1650): one row per person and notification.
 *
 * The review set that asked lives a day; this row stays. It is a report and nothing reads it back
 * into the zone, the rule or a detector. A report with no picture is only here, with the reason.
 *
 * @durable class=ledger owner=notification-center
 *   write="a person says on a notification whether the count of its zone was right; the same person answering the same notification again rewrites its row"
 *   retention="none — bounded by the answers people give by hand; deleted with the camera by the device-removal hook"
 */
import { RetrainCountVerdictSchema } from '@dominevo/types'
import type { RecordKindHandle } from '@dominevo/types'
import { z } from 'zod'
import type { DurableLedgerBody } from '../durable/durable-record-body.js'
import type { DurableKindDeps } from '../durable/durable-wiring.js'
import { ncDurableRecordKinds } from './nc-durable-record-kinds.js'
import { ReviewNoFrameSchema } from './review-count.js'

/** Why a report has no picture: the set had none, or its camera may hold no more training frames. */
const NcCountNoPhotoSchema = z.enum([...ReviewNoFrameSchema.options, 'budget-full'])
export type NcCountNoPhoto = z.infer<typeof NcCountNoPhotoSchema>

export const NcCountVerdictRecordSchema = RetrainCountVerdictSchema.extend({
  deviceId: z.number().int().positive(),
  /** The occupancy change that was notified. */
  recordId: z.string().min(1),
  /** Whose notification it was. */
  userId: z.string().min(1),
  /** The instant of the frame kept for it, or why none was. */
  frame: z.union([z.object({ at: z.number() }), z.object({ missing: NcCountNoPhotoSchema })]),
})
export type NcCountVerdictRecord = z.infer<typeof NcCountVerdictRecordSchema>

export class NcCountVerdictLedger {
  private readonly rows: RecordKindHandle<DurableLedgerBody>

  constructor(deps: DurableKindDeps) {
    this.rows = deps.records.kind(ncDurableRecordKinds['count-verdicts'])
  }

  /** Throws on a failed write, so the person is told it was not saved. */
  async record(record: NcCountVerdictRecord): Promise<void> {
    const row = NcCountVerdictRecordSchema.parse(record)
    await this.rows.put({ id: row.reportId, deviceId: row.deviceId, data: { at: row.at, row } })
  }
}
