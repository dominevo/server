/**
 * The change of form under way on a device (planning#1462): the write-ahead record of the ONE
 * operation that is moving references between a container and its child. It is written before the
 * first reference moves and cleared by the write that completes the operation, so a hub killed at
 * any step finds here what was being done and with which references.
 *
 * `fold`: the child is being absorbed. `moved` is what the run is about to move: a run resumed after
 * the re-point finds nothing left on the child, and would otherwise record an empty list.
 * `back`: the device returned to a container and its child is being created again. `left` is the
 * applied fold it leaves (with what that fold recorded), `target` the form that follows.
 *
 * What a finished change could not give back is not forgotten: it stays on the row as `FormLeft`,
 * is shown with the forms of the device, and is tried again when the form in force is picked again.
 */
import {
  type ContainerFoldRecord,
  ContainerFoldRecordSchema,
  type ContainerFoldRepointed,
  ContainerFoldRepointedSchema,
  type DeviceFormCause,
  DeviceFormCauseSchema,
  DeviceFormReasonSchema,
  type RepointReferenceKey,
} from '@dominevo/types'
import { z } from 'zod'
import type { SpacedTries } from './change-retry.js'

export interface FoldChange {
  readonly step: 'fold'
  readonly startedAt: number
  /** The accessory `childKey` being absorbed. */
  readonly key: string
  readonly moved: ContainerFoldRepointed
  /** The fold was withdrawn and what it moved is being given back: the spaced tries of that. */
  readonly undo?: SpacedTries | undefined
}

export interface BackChange extends SpacedTries {
  readonly step: 'back'
  readonly startedAt: number
  readonly left: ContainerFoldRecord
  /** The form asked for: an accessory `childKey` folds next, `container` ends here. */
  readonly target: string
  /** The role of the control, for the child that is created again; gone once the child has it. */
  readonly role?: string | undefined
  /** What the confirmed preview said would stay: it holds nothing up. Never a setting of the integration. */
  readonly accepted: readonly RepointReferenceKey[]
}

/** A reference of a child that stayed on its parent, named as its owner names it for the parent. */
export interface LeftReference extends RepointReferenceKey {
  readonly label: string
  /** Why it did not move. */
  readonly cause: DeviceFormCause
}

/** What one finished change of form left on the device. */
export interface FormLeft {
  /** The accessory `childKey` of the child it belongs to. */
  readonly key: string
  readonly at: number
  readonly references: readonly LeftReference[]
}

export type FormChange = FoldChange | BackChange

const ReferenceKeySchema = z.object({ owner: z.string(), kind: z.string(), refId: z.string() })

/**
 * What another version of the hub stored may be a sentence, or a code this one does not know. It
 * only says why: the record it is in must never be dropped for it, so it reads as `noted-before`.
 */
const StoredReasonSchema = DeviceFormReasonSchema.catch({ code: 'noted-before' })
const StoredCauseSchema = DeviceFormCauseSchema.catch({ code: 'noted-before' })

const SpacedTriesSchema = z.object({
  tries: z.number().int().nonnegative(),
  retryAt: z.number().optional(),
  waitingFor: z.array(StoredReasonSchema).readonly().optional(),
})

export const FormLeftSchema: z.ZodType<FormLeft> = z.object({
  key: z.string(),
  at: z.number(),
  references: z
    .array(ReferenceKeySchema.extend({ label: z.string(), cause: StoredCauseSchema }))
    .readonly(),
})

export const FormChangeSchema: z.ZodType<FormChange> = z.discriminatedUnion('step', [
  z.object({
    step: z.literal('fold'),
    startedAt: z.number(),
    key: z.string(),
    moved: ContainerFoldRepointedSchema,
    undo: SpacedTriesSchema.optional(),
  }),
  SpacedTriesSchema.extend({
    step: z.literal('back'),
    startedAt: z.number(),
    left: ContainerFoldRecordSchema,
    target: z.string(),
    role: z.string().optional(),
    accepted: z.array(ReferenceKeySchema).readonly(),
  }),
])

/** `left`, plus what a change of form of the child `key` leaves now; a second reading of a reference replaces the first. */
export function withLeft(
  left: readonly FormLeft[] | undefined,
  key: string,
  references: readonly LeftReference[],
): readonly FormLeft[] {
  const others = (left ?? []).filter((entry) => entry.key !== key)
  const before = (left ?? []).find((entry) => entry.key === key)?.references ?? []
  const kept = before.filter((ref) => !references.some((now) => sameKey(now, ref)))
  const all = [...kept, ...references]
  return all.length === 0 ? others : [...others, { key, at: Date.now(), references: all }]
}

export function sameKey(a: RepointReferenceKey, b: RepointReferenceKey): boolean {
  return a.owner === b.owner && a.kind === b.kind && a.refId === b.refId
}
