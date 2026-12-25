/**
 * The durable memory of a rollout (planning#1580).
 *
 * A rollout is one version reaching the nodes of the cluster. The hub restarts
 * in the middle of its own, so what is known about it lives here and not in RAM.
 * Four row types share the ledger: the open rollouts, the "update available"
 * announcements held until it is known whether a rollout takes them, the messages
 * the notification queue has not confirmed yet, and the last cluster-update job
 * whose failure was announced.
 */
import type { IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import { DurableLedger, type DurableLedgerSpec } from '../durable/durable-ledger.js'
import { type DurableKindDeps } from '../durable/durable-wiring.js'
import { ncDurableRecordKinds } from './nc-durable-record-kinds.js'

/**
 * @durable class=ledger owner=notification-center
 *   write="a node starts, lands or fails an update, an addon update lands during a rollout, an available update is held"
 *   retention="a rollout row goes when it settles, a message row when the notification queue stored it, a held row when it is released or taken by a rollout; one failed-job row, overwritten in place"
 */
const NC_UPDATE_ROLLOUTS_COLLECTION = 'notification-center:update-rollouts'

const NC_UPDATE_ROLLOUTS_COLUMNS = [
  { name: 'id', type: 'TEXT' as const, primaryKey: true, notNull: true },
  { name: 'row', type: 'JSON' as const, notNull: true },
] as const

/** Why the update of one node failed. */
const NodeUpdateFailureSchema = z.discriminatedUnion('reason', [
  /** The node came back, on another version. */
  z.object({ reason: z.literal('other-version'), runningVersion: z.string() }),
  /** Nothing confirmed the version within the deadline. */
  z.object({ reason: z.literal('unconfirmed') }),
  /** The cluster-update job stopped at the node. */
  z.object({ reason: z.literal('stopped'), detail: z.string() }),
])
export type NcNodeUpdateFailure = z.infer<typeof NodeUpdateFailureSchema>

const RolloutNodeSchema = z.object({
  nodeId: z.string(),
  /** `updating`: restarting for it. `failed`: already announced, by name. */
  status: z.enum(['updating', 'updated', 'failed']),
  /** When `status` was entered (epoch ms). */
  since: z.number(),
  fromVersion: z.string().optional(),
  /** Why, on a `failed` one. */
  failure: NodeUpdateFailureSchema.optional(),
})
export type NcRolloutNode = z.infer<typeof RolloutNodeSchema>

const RolloutAddonSchema = z.object({
  packageName: z.string(),
  fromVersion: z.string().optional(),
  toVersion: z.string(),
  nodeId: z.string().optional(),
})

/** A step of a cluster-update job that is about no node; `job`: it stopped outside its steps. */
const RolloutStepSchema = z.enum(['backup', 'addons', 'job'])
export type NcRolloutStep = z.infer<typeof RolloutStepSchema>

const RolloutRowSchema = z.object({
  type: z.literal('rollout'),
  id: z.string(),
  /** Absent on a rollout of addons only. */
  packageName: z.string().optional(),
  toVersion: z.string().optional(),
  startedAt: z.number(),
  /** The last time anything happened: the quiet gap counts from here. */
  lastActivityAt: z.number(),
  /** The cluster-update job driving it: while it runs, the rollout is not over. */
  jobId: z.string().optional(),
  nodes: z.array(RolloutNodeSchema).readonly(),
  addons: z.array(RolloutAddonSchema).readonly(),
  /** Where its job stopped, when that was not at a node. Gone once a later job goes through. */
  stopped: z.object({ step: RolloutStepSchema, detail: z.string() }).optional(),
})
export type NcRolloutRow = z.infer<typeof RolloutRowSchema>

/** Why an update did not make it: a node by its id, or a step of the job that is no node. */
const RolloutFailureSchema = z.discriminatedUnion('reason', [
  /** The node came back, on another version. */
  z.object({
    reason: z.literal('other-version'),
    nodeId: z.string(),
    runningVersion: z.string(),
  }),
  /** Nothing confirmed the version within the deadline. */
  z.object({ reason: z.literal('unconfirmed'), nodeId: z.string() }),
  /** The cluster-update job stopped at the node. */
  z.object({ reason: z.literal('stopped'), nodeId: z.string(), detail: z.string() }),
  /** The cluster-update job stopped at something that is no node's server. */
  z.object({ reason: z.literal('step'), step: RolloutStepSchema, detail: z.string() }),
])
export type NcRolloutFailure = z.infer<typeof RolloutFailureSchema>

/** A message handed to the rules, kept until the notification queue stored it. */
const MessageRowSchema = z.object({
  type: z.literal('message'),
  id: z.string(),
  /** When it was decided. */
  at: z.number(),
  silent: z.boolean(),
  /** The rollout as it stood: the words are built from it at each offer. */
  rollout: RolloutRowSchema,
  /** Absent on the message of a settled rollout. */
  failure: RolloutFailureSchema.optional(),
})
export type NcRolloutMessageRow = z.infer<typeof MessageRowSchema>

const HeldRowSchema = z.object({
  type: z.literal('held'),
  id: z.string(),
  heldAt: z.number(),
  /** When it was first offered to the rules: the time it may be refused counts from here. */
  offeredAt: z.number().optional(),
  /** The `update.available` payload, rebuilt into its event on release. */
  eventId: z.string(),
  data: z.record(z.string(), z.unknown()),
})
export type NcHeldAvailableRow = z.infer<typeof HeldRowSchema>

const FailedJobRowSchema = z.object({
  type: z.literal('failed-job'),
  id: z.string(),
  jobId: z.string(),
})

const RowSchema = z.discriminatedUnion('type', [
  RolloutRowSchema,
  MessageRowSchema,
  HeldRowSchema,
  FailedJobRowSchema,
])
type Row = z.infer<typeof RowSchema>

const FAILED_JOB_ID = 'failed-job'

const SPEC: DurableLedgerSpec<Row> = {
  collection: NC_UPDATE_ROLLOUTS_COLLECTION,
  columns: NC_UPDATE_ROLLOUTS_COLUMNS,
  // A lost write costs one node missing from the message, never a duplicate:
  // the node's landing or the version read puts it back.
  writeMode: 'write-behind',
  keyOf: (row) => row.id,
  toValue: (row) => ({ row }),
  fromRecord: (_key, data) => {
    const parsed = RowSchema.safeParse(data['row'])
    return parsed.success ? parsed.data : null
  },
}

export class NcUpdateRolloutStore {
  private readonly ledger: DurableLedger<Row>

  constructor(deps: DurableKindDeps & { readonly logger: IScopedLogger }) {
    this.ledger = new DurableLedger({
      spec: SPEC,
      kind: deps.records.kind(ncDurableRecordKinds['update-rollouts']),
      logger: deps.logger,
    })
  }

  load(): Promise<unknown> {
    return this.ledger.load()
  }

  hasAnswered(): boolean {
    return this.ledger.hasAnswered()
  }

  /** Open rollouts, the most recently active first. */
  rollouts(): readonly NcRolloutRow[] {
    return this.ledger
      .snapshot()
      .filter((row) => row.type === 'rollout')
      .toSorted((a, b) => b.lastActivityAt - a.lastActivityAt)
  }

  rollout(id: string): NcRolloutRow | undefined {
    const row = this.ledger.get(id)
    return row?.type === 'rollout' ? row : undefined
  }

  held(): readonly NcHeldAvailableRow[] {
    return this.ledger.snapshot().filter((row) => row.type === 'held')
  }

  /** Messages the notification queue has not confirmed, the oldest first. */
  messages(): readonly NcRolloutMessageRow[] {
    return this.ledger
      .snapshot()
      .filter((row) => row.type === 'message')
      .toSorted((a, b) => a.at - b.at)
  }

  failedJobId(): string | null {
    const row = this.ledger.get(FAILED_JOB_ID)
    return row?.type === 'failed-job' ? row.jobId : null
  }

  noteFailedJob(jobId: string): void {
    void this.ledger.put({ type: 'failed-job', id: FAILED_JOB_ID, jobId })
  }

  put(row: NcRolloutRow | NcRolloutMessageRow | NcHeldAvailableRow): void {
    void this.ledger.put(row)
  }

  forget(id: string): void {
    void this.ledger.forget(id)
  }
}
