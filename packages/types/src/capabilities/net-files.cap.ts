import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { PeerBytesTicketSchema } from '../interfaces/addon-peer-bytes.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import {
  NET_TOOLS_USE_FEATURE,
  NetHostSystemSchema,
  NetShareProtocolSchema,
} from './net-hosts.cap.js'
import { NetFileEntrySchema, NetLostAccessSchema, NetSshHostKeySchema } from './net-reach.cap.js'

/**
 * `net-files` — browsing a share of a Net tools host (planning#966, D1156).
 *
 * The hub resolves the host, the share, the sign-in (from its keychain) and the
 * pinned host key, then asks the host's reach node to do the work. A file's
 * bytes never ride a cap answer: `offerFile` answers a one-shot peer-bytes
 * ticket minted on the reach node (D613).
 */

/** Why a share answered nothing. Every member names its cause. */
export const NetFilesRefusalSchema = z.discriminatedUnion('reason', [
  z.object({
    kind: z.literal('refused'),
    /** No key is pinned for this address and port: check the host key and confirm it first. */
    reason: z.literal('host-key-unknown'),
  }),
  z.object({
    kind: z.literal('refused'),
    /** The server presented another key than the pinned one. Nothing was sent. */
    reason: z.literal('host-key-changed'),
    presented: NetSshHostKeySchema,
  }),
  z.object({
    kind: z.literal('refused'),
    reason: z.enum([
      'unknown-host',
      'unknown-share',
      'no-sign-in',
      'sign-in-unavailable',
      'kind-not-supported',
      'node-outdated',
      'unreachable',
      'sign-in-failed',
      'not-found',
      'not-a-file',
      /** The machine refused this account the file or folder; the sign-in itself was accepted. */
      'denied',
      'exists',
      'read-only',
      'failed',
    ]),
    detail: z.string(),
  }),
])
export type NetFilesRefusal = z.infer<typeof NetFilesRefusalSchema>

const ShareAddress = z.object({
  hostId: z.string().min(1),
  shareId: z.string().min(1),
  /** Relative to the share's start folder; `''` is the start folder itself. */
  path: z.string().default(''),
})

export const NetFilesListResultSchema = z.union([
  z.object({
    kind: z.literal('listed'),
    path: z.string(),
    entries: z.array(NetFileEntrySchema).readonly(),
  }),
  NetFilesRefusalSchema,
])
export type NetFilesListResult = z.infer<typeof NetFilesListResultSchema>

export const NetFilesOfferResultSchema = z.union([
  z.object({
    kind: z.literal('offered'),
    name: z.string(),
    size: z.number().int().nonnegative(),
    /** The node the ticket was minted on — the host's reach node. */
    reachNodeId: z.string(),
    ticket: PeerBytesTicketSchema,
  }),
  NetFilesRefusalSchema,
])
export type NetFilesOfferResult = z.infer<typeof NetFilesOfferResultSchema>

/** `read-only`: the share is marked so; `denied`: the machine says so; `unknown`: not asked, or it would not say. */
export const NetFileWriteAccessSchema = z.enum(['yes', 'read-only', 'denied', 'unknown'])
export type NetFileWriteAccess = z.infer<typeof NetFileWriteAccessSchema>

export const NetFilesInfoResultSchema = z.union([
  z.object({
    kind: z.literal('info'),
    name: z.string(),
    size: z.number().int().nonnegative(),
    /** Epoch milliseconds; `null` when the machine did not say. */
    modifiedAt: z.number().int().nonnegative().nullable(),
    /** Size and time as one opaque string; `null` without a time. Not enough to decide a save: that compares content. */
    stamp: z.string().nullable(),
    write: NetFileWriteAccessSchema,
  }),
  NetFilesRefusalSchema,
  /** The reach node itself could not be asked. */
  z.object({
    kind: z.literal('refused'),
    reason: z.enum(['node-offline', 'node-unreachable']),
    detail: z.string(),
  }),
])
export type NetFilesInfoResult = z.infer<typeof NetFilesInfoResultSchema>

const ShareMove = z.object({
  hostId: z.string().min(1),
  shareId: z.string().min(1),
  /** The entry to rename or move, relative to the share's start folder. */
  path: z.string().min(1),
  /** Where it goes, relative to the same start folder: a move never leaves the share. */
  toPath: z.string().min(1),
})

export const NetFilesDoneResultSchema = z.union([
  z.object({ kind: z.literal('done') }),
  NetFilesRefusalSchema,
])
export type NetFilesDoneResult = z.infer<typeof NetFilesDoneResultSchema>

/**
 * What a person who may only browse sees of a host: its name and its shares.
 * Never the address, the sign-in, the terminal settings or the pinned key.
 */
export const NetBrowsableHostSchema = z.object({
  hostId: z.string().min(1),
  label: z.string(),
  system: NetHostSystemSchema,
  group: z.string().nullable(),
  shares: z
    .array(
      z.object({
        id: z.string().min(1),
        protocol: NetShareProtocolSchema,
        name: z.string(),
        label: z.string().nullable(),
        readOnly: z.boolean(),
        /** `false`: no backend serves the share's protocol on the node it is reached from. */
        browsable: z.boolean(),
        /** Why a share is not browsable (names the node and the cause); `null` when it is. */
        unbrowsableReason: z.string().nullable().default(null),
      }),
    )
    .readonly(),
})
export type NetBrowsableHost = z.infer<typeof NetBrowsableHostSchema>

/**
 * A transfer: copy or move of files and folders between shares of the caller's own hosts, run
 * by the hub (planning#1182). The caller names sources and a destination and gets a job id; the
 * hub walks, copies and reports through `listTransfers`. A conflict is never decided silently:
 * the default policy `ask` parks the item until the caller resolves it.
 */
export const NetTransferPolicySchema = z.enum(['ask', 'keep-both', 'skip', 'replace'])
export type NetTransferPolicy = z.infer<typeof NetTransferPolicySchema>

/** What the caller answers to ONE conflict (or to all of them): `ask` is not an answer. */
export const NetTransferResolutionSchema = z.enum(['keep-both', 'skip', 'replace'])
export type NetTransferResolution = z.infer<typeof NetTransferResolutionSchema>

export const NetTransferOperationSchema = z.enum(['copy', 'move'])
export type NetTransferOperation = z.infer<typeof NetTransferOperationSchema>

/** `waiting`: nothing is running, only conflicts are left to answer. */
export const NetTransferJobStateSchema = z.enum([
  'planning',
  'running',
  'waiting',
  'cancelling',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
])
export type NetTransferJobState = z.infer<typeof NetTransferJobStateSchema>

export const NetTransferItemStateSchema = z.enum([
  'pending',
  'copying',
  'conflict',
  'done',
  'skipped',
  'failed',
  'cancelled',
])
export type NetTransferItemState = z.infer<typeof NetTransferItemStateSchema>

/** Why one item did not finish: a share refusal, or one of the reasons only a transfer has. */
export const NetTransferFailureReasonSchema = z.enum([
  'unknown-host',
  'unknown-share',
  'no-sign-in',
  'sign-in-unavailable',
  'kind-not-supported',
  'node-outdated',
  'unreachable',
  'sign-in-failed',
  'not-found',
  'not-a-file',
  'denied',
  'exists',
  'read-only',
  'failed',
  'host-key-unknown',
  'host-key-changed',
  'node-offline',
  'node-unreachable',
  'busy',
  'stream-cut',
  'source-changed',
  'type-mismatch',
  'unsupported-entry',
  'too-deep',
  'too-many-items',
  'remove-failed',
  'interrupted',
  'policy-skip',
])
export type NetTransferFailureReason = z.infer<typeof NetTransferFailureReasonSchema>

export const NetTransferItemFailureSchema = z.object({
  reason: NetTransferFailureReasonSchema,
  detail: z.string(),
})
export type NetTransferItemFailure = z.infer<typeof NetTransferItemFailureSchema>

const NetTransferConflictSchema = z.object({
  existing: z.object({
    kind: z.enum(['folder', 'file', 'link', 'other']),
    size: z.number().int().nonnegative().nullable(),
    modifiedAt: z.number().int().nonnegative().nullable(),
  }),
  incoming: z.object({
    size: z.number().int().nonnegative().nullable(),
    modifiedAt: z.number().int().nonnegative().nullable(),
  }),
})

export const NetTransferItemSchema = z.object({
  itemId: z.string(),
  kind: z.enum(['file', 'folder']),
  /** Relative to the share's start folder, as the caller wrote it. */
  sourcePath: z.string(),
  destPath: z.string(),
  state: NetTransferItemStateSchema,
  attempts: z.number().int().nonnegative(),
  /** `null`: the size was not measured (never `0` for unknown — D393). */
  bytesTotal: z.number().int().nonnegative().nullable(),
  bytesDone: z.number().int().nonnegative().nullable(),
  failure: NetTransferItemFailureSchema.nullable(),
  conflict: NetTransferConflictSchema.nullable(),
  /** A move only: `true` once the source was deleted after its copy was proven; `null` for a copy or while undecided. */
  sourceRemoved: z.boolean().nullable(),
  /** What became of a half-written file after a failure: `null` when nothing was left to wonder about. */
  partial: z.enum(['removed', 'left', 'unknown']).nullable(),
  /** The copy replaced a file, and this one can no longer read it. Absent: nobody is known to have lost it. */
  lostAccess: NetLostAccessSchema.optional(),
})
export type NetTransferItem = z.infer<typeof NetTransferItemSchema>

export const NetTransferCountsSchema = z.object({
  pending: z.number().int().nonnegative(),
  copying: z.number().int().nonnegative(),
  conflict: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
})
export type NetTransferCounts = z.infer<typeof NetTransferCountsSchema>

export const NetTransferJobSchema = z.object({
  jobId: z.string(),
  operation: NetTransferOperationSchema,
  policy: NetTransferPolicySchema,
  sources: z.array(ShareAddress).readonly(),
  destination: ShareAddress,
  state: NetTransferJobStateSchema,
  /** Grows with every change of state: a poller can tell nothing moved. */
  rev: z.number().int().nonnegative(),
  counts: NetTransferCountsSchema,
  bytesDone: z.number().int().nonnegative(),
  /** `null` until the plan measured every file. */
  bytesTotal: z.number().int().nonnegative().nullable(),
  createdAt: z.number().int().nonnegative(),
  finishedAt: z.number().int().nonnegative().nullable(),
  /** Why the whole job failed (a plan that could not be made); item failures are on the items. */
  failure: NetTransferItemFailureSchema.nullable(),
})
export type NetTransferJob = z.infer<typeof NetTransferJobSchema>

/** Why a transfer call answered nothing. Nothing was copied, moved or deleted by a refusal. */
export const NetTransferRefusalSchema = z.object({
  kind: z.literal('refused'),
  reason: z.enum([
    'too-many-transfers',
    'too-many-items',
    'into-itself',
    'same-place',
    'node-offline',
    'unknown-job',
    'unknown-item',
    'not-waiting',
    'not-finished',
    'already-finished',
    'nothing-to-retry',
  ]),
  detail: z.string(),
})
export type NetTransferRefusal = z.infer<typeof NetTransferRefusalSchema>

/** The caller's own page of transfers; `items` only when one job was asked for. */
export const NetTransferListResultSchema = z.union([
  z.object({
    kind: z.literal('listed'),
    jobs: z.array(NetTransferJobSchema).readonly(),
    items: z.array(NetTransferItemSchema).readonly(),
    nextCursor: z.string().nullable(),
  }),
  NetTransferRefusalSchema,
])
export type NetTransferListResult = z.infer<typeof NetTransferListResultSchema>

export const NetTransferStartResultSchema = z.union([
  z.object({ kind: z.literal('started'), jobId: z.string() }),
  NetFilesRefusalSchema,
  NetTransferRefusalSchema,
])
export type NetTransferStartResult = z.infer<typeof NetTransferStartResultSchema>

export const NetTransferDoneResultSchema = z.union([
  z.object({ kind: z.literal('done') }),
  NetTransferRefusalSchema,
])
export type NetTransferDoneResult = z.infer<typeof NetTransferDoneResultSchema>

export const NetTransferRetryResultSchema = z.union([
  z.object({
    kind: z.literal('retrying'),
    count: z.number().int().nonnegative(),
  }),
  NetTransferRefusalSchema,
])
export type NetTransferRetryResult = z.infer<typeof NetTransferRetryResultSchema>

/** Most sources one transfer takes; the plan then bounds the items it expands to. */
export const NET_TRANSFER_MAX_SOURCES = 100
/** Most items one `listTransfers` page carries. */
export const NET_TRANSFER_MAX_PAGE = 200

/**
 * Every method is the caller's own business (D1170): the router injects the caller, a person
 * needs `net-tools.use`, and the provider answers only for a host the caller owns.
 */
const OWN = {
  auth: 'protected',
  caller: 'required',
  role: { feature: NET_TOOLS_USE_FEATURE },
} as const

export const netFilesCapability = {
  name: 'net-files',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** The caller's own hosts and shares — a reduced view of their registry. */
    listBrowsable: method(z.object({}), z.array(NetBrowsableHostSchema).readonly(), {
      kind: 'query',
      ...OWN,
    }),
    /** The protocols a share backend serves on the asked node (the hub by default), so a form offers only those. */
    listProtocols: method(
      z.object({
        /** The node the share is reached from; absent asks the hub's own backends. */
        reachNodeId: z.string().min(1).optional(),
      }),
      z.object({
        /** `false`: the node did not answer, so what it serves is not known (never "serves nothing"). */
        known: z.boolean(),
        protocols: z.array(NetShareProtocolSchema).readonly(),
      }),
      {
        kind: 'query',
        ...OWN,
      },
    ),
    /** List one folder of a share. A mutation: it opens a connection. */
    list: method(ShareAddress, NetFilesListResultSchema, {
      kind: 'mutation',
      ...OWN,
    }),
    /** One file's size, time, change stamp and whether it can be written. A mutation: it opens a connection. */
    info: method(
      ShareAddress.extend({
        path: z.string().min(1),
        /** Ask the machine too: the file is opened for writing and closed untouched. */
        checkWrite: z.boolean().optional(),
      }),
      NetFilesInfoResultSchema,
      { kind: 'mutation', ...OWN },
    ),
    /** Offer one file's bytes as a one-shot ticket (addon to addon; a browser downloads through the data plane). */
    offerFile: method(ShareAddress, NetFilesOfferResultSchema, {
      kind: 'mutation',
      ...OWN,
    }),
    /** Rename an entry, or move it inside its share. Never overwrites. */
    rename: method(ShareMove, NetFilesDoneResultSchema, {
      kind: 'mutation',
      ...OWN,
    }),
    /** Delete one file or one empty folder. */
    remove: method(ShareAddress, NetFilesDoneResultSchema, {
      kind: 'mutation',
      ...OWN,
    }),
    /** Create one folder inside a share. Refused `exists` when the name is taken. */
    mkdir: method(ShareAddress, NetFilesDoneResultSchema, {
      kind: 'mutation',
      ...OWN,
    }),

    /**
     * Copy or move files and folders between shares of the caller's own hosts. Answers once both
     * ends are routable (a read-only destination, a changed host key or an offline node refuse
     * here); the walk and the bytes follow in the hub. A move deletes a source only after the copy
     * was proven by a second read.
     */
    startTransfer: method(
      z.object({
        operation: NetTransferOperationSchema,
        sources: z
          .array(ShareAddress.extend({ path: z.string().min(1) }))
          .min(1)
          .max(NET_TRANSFER_MAX_SOURCES),
        /** The folder the sources go into. */
        destination: ShareAddress,
        conflictPolicy: NetTransferPolicySchema.default('ask'),
      }),
      NetTransferStartResultSchema,
      { kind: 'mutation', ...OWN },
    ),
    /** The caller's transfers, newest first; one job's items when `jobId` is named. */
    listTransfers: method(
      z.object({
        jobId: z.string().optional(),
        itemStates: z.array(NetTransferItemStateSchema).optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(NET_TRANSFER_MAX_PAGE).default(100),
      }),
      NetTransferListResultSchema,
      { kind: 'query', ...OWN },
    ),
    /** Answer a parked conflict: one item, or every waiting one when no `itemId`. */
    resolveConflict: method(
      z.object({
        jobId: z.string(),
        itemId: z.string().optional(),
        resolution: NetTransferResolutionSchema,
        /** Also answer the conflicts that come later in this job the same way. */
        applyToRest: z.boolean().default(false),
      }),
      NetTransferDoneResultSchema,
      { kind: 'mutation', ...OWN },
    ),
    /** Stop a running transfer: the active copy is aborted and its partial file discarded; done items stay done. */
    cancelTransfer: method(z.object({ jobId: z.string() }), NetTransferDoneResultSchema, {
      kind: 'mutation',
      ...OWN,
    }),
    /** Run the failed (or the named failed) items again. */
    retryFailed: method(
      z.object({
        jobId: z.string(),
        itemIds: z.array(z.string()).max(200).optional(),
      }),
      NetTransferRetryResultSchema,
      { kind: 'mutation', ...OWN },
    ),
    /** Forget a finished transfer. A running one is refused `not-finished`. */
    dismissTransfer: method(z.object({ jobId: z.string() }), NetTransferDoneResultSchema, {
      kind: 'mutation',
      ...OWN,
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition

export type INetFilesProvider = InferProvider<typeof netFilesCapability>
