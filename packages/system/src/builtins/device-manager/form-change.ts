/**
 * The change of form under way on a device (planning#1462): the write-ahead record of the ONE
 * operation that is moving references between a container and its child. It is written before the
 * first reference moves and cleared by the write that completes the operation, so a hub killed at
 * any step finds here what was being done and with which references.
 *
 * `fold`: the child is being absorbed. `moved` is what the run is about to move: a run resumed after
 * the re-point finds nothing left on the child, and would otherwise record an empty list.
 * `back`: the device returned to a container and its child is being created again. `left` is the
 * applied fold it leaves (with what that fold recorded), `then` the form that follows.
 */
import {
  type ContainerFoldRecord,
  ContainerFoldRecordSchema,
  type ContainerFoldRepointed,
  ContainerFoldRepointedSchema,
} from '@dominevo/types'
import { z } from 'zod'

export interface FoldChange {
  readonly step: 'fold'
  readonly startedAt: number
  /** The accessory `childKey` being absorbed. */
  readonly key: string
  readonly moved: ContainerFoldRepointed
}

export interface BackChange {
  readonly step: 'back'
  readonly startedAt: number
  readonly left: ContainerFoldRecord
  /** The form asked for: an accessory `childKey` folds next, `container` ends here. */
  readonly target: string
  /** How many times a reference refused to move; bounded by `MAX_BACK_TRIES`. */
  readonly tries: number
}

export type FormChange = FoldChange | BackChange

export const FormChangeSchema: z.ZodType<FormChange> = z.discriminatedUnion('step', [
  z.object({
    step: z.literal('fold'),
    startedAt: z.number(),
    key: z.string(),
    moved: ContainerFoldRepointedSchema,
  }),
  z.object({
    step: z.literal('back'),
    startedAt: z.number(),
    left: ContainerFoldRecordSchema,
    target: z.string(),
    tries: z.number().int().nonnegative(),
  }),
])
