/**
 * The records Net tools keeps for file transfers (D881): one row per transfer and one per item,
 * on the hub only. Written on state transitions, never per chunk; byte counters live in memory.
 * A row never holds a sign-in, a ticket or an offer: every item resolves its route again.
 */
import {
  defineRecordKinds,
  NetTransferItemSchema,
  NetTransferJobSchema,
  NetTransferResolutionSchema,
} from '@dominevo/types'
import { z } from 'zod'
import { TRANSFER_RETENTION_MS } from './limits.js'

/**
 * `rename`: a same-share move of an entry that has no namesake, one atomic rename.
 * `prune`: a move's last step for a folder, deleting it once everything under it moved.
 */
export const TransferItemModeSchema = z.enum(['copy', 'rename', 'prune'])
export type TransferItemMode = z.infer<typeof TransferItemModeSchema>

export const TransferJobBodySchema = NetTransferJobSchema.extend({
  owner: z.string().min(1),
  /** `false` until the walk of every source finished: such a job is planned again, not resumed. */
  planned: z.boolean(),
})
export type TransferJobBody = z.infer<typeof TransferJobBodySchema>

export const TransferItemBodySchema = NetTransferItemSchema.extend({
  jobId: z.string().min(1),
  /** Walk order: a folder always precedes what it holds. */
  seq: z.number().int().nonnegative(),
  /** Which of the job's sources this item came from: its share is that source's. */
  sourceIndex: z.number().int().nonnegative(),
  mode: TransferItemModeSchema,
  /** The answer to this item's conflict, applied when it next runs. */
  resolution: NetTransferResolutionSchema.nullable(),
  sourceModifiedAt: z.number().int().nonnegative().nullable(),
})
export type TransferItemBody = z.infer<typeof TransferItemBodySchema>

export const netToolsRecordKinds = defineRecordKinds({
  'net-transfers': {
    schema: TransferJobBodySchema,
    class: 'ledger',
    writeTrigger:
      'a transfer is accepted, finishes planning, or its state or counts change (an item ended, a conflict was answered, a cancel, a retry)',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'owner_state', fields: ['owner', 'state'] }],
    retention: {
      owner: 'net-tools',
      reason: `a finished transfer is deleted when its owner dismisses it, or ${TRANSFER_RETENTION_MS / 86_400_000} days after it finished (swept on write); at most a fixed number per owner is kept`,
    },
  },
  'net-transfer-items': {
    schema: TransferItemBodySchema,
    class: 'ledger',
    writeTrigger:
      'the plan of a transfer is written, and an item starts copying, ends, waits on a conflict or is retried',
    device: 'none',
    at: 'none',
    indexes: [
      { name: 'job_state', fields: ['jobId', 'state'] },
      { name: 'job', fields: ['jobId'] },
    ],
    retention: {
      owner: 'net-tools',
      reason: 'deleted with its transfer (dismiss, age or the per-owner cap)',
    },
  },
})
