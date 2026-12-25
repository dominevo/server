/**
 * net-schemas — what the hub's `net-hosts`, `net-files` and `nodes` caps answer, parsed on arrival.
 *
 * The plugin cannot bundle the bare `@dominevo/types` entry (it is the whole types package), and the slim
 * client entry carries no Net schemas, so the shapes this app reads are restated here as Zod schemas. The
 * server's own types stay the contract: `net-schemas-conformance` below fails the build when a restated
 * shape stops being assignable to the server's. A malformed answer is an error, never a silent empty.
 */
import type {
  NetBrowsableHost,
  NetConnectionTest,
  NetFileEntry,
  NetFilesInfoResult,
  NetFilesListResult,
  NetHost,
  NetHostKeyCheck,
  NetIdentity,
  NetKnownHost,
  NetTransferJob,
  NetTrustResult,
} from '@dominevo/types'
import { z } from 'zod'

export const NET_HOST_SYSTEMS = [
  'linux',
  'nas',
  'windows',
  'mac',
  'network',
  'web',
  'printer',
  'other',
] as const
export type NetHostSystem = (typeof NET_HOST_SYSTEMS)[number]

const PortSchema = z.number().int().min(1).max(65535)
export const NET_SHARE_PROTOCOLS = ['smb', 'sftp', 'webdav', 'nfs', 'ftp', 'ftps'] as const
const ShareProtocolSchema = z.enum(NET_SHARE_PROTOCOLS)
export type NetShareProtocol = z.infer<typeof ShareProtocolSchema>
/** `net-files.listProtocols`: the protocols a backend on this hub serves. */
export const ProtocolListSchema = z.object({
  known: z.boolean(),
  protocols: z.array(ShareProtocolSchema).readonly(),
})

export const HostKeySchema = z.object({ keyType: z.string(), sha256: z.string() })
export type HostKey = z.infer<typeof HostKeySchema>

const SmbSigningSchema = z.enum(['required', 'if-offered'])
const SmbEncryptionSchema = z.enum(['required', 'if-offered', 'off'])
const SmbMinDialectSchema = z.enum(['SMB2', 'SMB3'])
export type NetSmbSigning = z.infer<typeof SmbSigningSchema>
export type NetSmbEncryption = z.infer<typeof SmbEncryptionSchema>
export type NetSmbMinDialect = z.infer<typeof SmbMinDialectSchema>

const ShareSchema = z.object({
  id: z.string(),
  protocol: ShareProtocolSchema,
  name: z.string(),
  label: z.string().nullable(),
  startPath: z.string(),
  port: PortSchema.nullable(),
  identityId: z.string().nullable(),
  readOnly: z.boolean(),
  smbSigning: SmbSigningSchema.default('required'),
  smbEncryption: SmbEncryptionSchema.default('if-offered'),
  smbMinDialect: SmbMinDialectSchema.default('SMB2'),
})
export type NetShareRow = z.infer<typeof ShareSchema>

/** Loose: a terminal setting a newer hub adds survives an edit, which sends the whole object back. */
const TerminalSchema = z.looseObject({
  ssh: z.boolean(),
  mosh: z.boolean(),
  telnet: z.boolean(),
  port: PortSchema,
  backspaceAsCtrlH: z.boolean(),
  startupSnippet: z.string().nullable(),
  agentForwarding: z.boolean(),
  jumpHostId: z.string().nullable(),
  proxy: z.string().nullable(),
  env: z.array(z.object({ name: z.string(), value: z.string() })).readonly(),
  charset: z.string(),
  theme: z.string(),
})
export type NetTerminalRow = z.infer<typeof TerminalSchema>

export const HostSchema = z.looseObject({
  id: z.string(),
  ownerUserId: z.string(),
  label: z.string(),
  address: z.string(),
  system: z.enum(NET_HOST_SYSTEMS),
  group: z.string().nullable(),
  tags: z.array(z.string()).readonly(),
  reachNodeId: z.string(),
  macAddress: z.string().nullable(),
  identityId: z.string().nullable(),
  managedIntegrationId: z.string().nullable(),
  terminal: TerminalSchema,
  /** Absent on a host written before the mark existed: not a favourite. */
  favourite: z.boolean().default(false),
  shares: z.array(ShareSchema).readonly(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type NetHostRow = z.infer<typeof HostSchema>
export const HostListSchema = z.array(HostSchema).readonly()
/** `getHost`-shaped answers: the host, or `null` when it is gone. */
export const HostOrNullSchema = HostSchema.nullable()

export const IdentitySchema = z.object({
  id: z.string(),
  ownerUserId: z.string(),
  label: z.string(),
  username: z.string(),
  method: z.enum(['password', 'key']),
  hasPassword: z.boolean(),
  hasPrivateKey: z.boolean(),
  hasPassphrase: z.boolean(),
})
export type NetIdentityRow = z.infer<typeof IdentitySchema>
export const IdentityListSchema = z.array(IdentitySchema).readonly()

export const KnownHostSchema = z.object({
  hostId: z.string(),
  ownerUserId: z.string(),
  address: z.string(),
  port: PortSchema,
  hostKey: HostKeySchema,
  pinnedAt: z.number(),
})
export type NetKnownHostRow = z.infer<typeof KnownHostSchema>
export const KnownHostListSchema = z.array(KnownHostSchema).readonly()

export const HostKeyCheckSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('pinned'), pinned: KnownHostSchema }),
  z.object({ state: z.literal('unknown'), presented: HostKeySchema }),
  z.object({ state: z.literal('changed'), pinned: KnownHostSchema, presented: HostKeySchema }),
  z.object({ state: z.literal('unreachable'), detail: z.string() }),
])
export type NetHostKeyCheckRow = z.infer<typeof HostKeyCheckSchema>

export const TrustResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pinned'), pinned: KnownHostSchema }),
  z.object({
    kind: z.literal('refused'),
    reason: z.enum(['not-presented', 'already-pinned', 'unknown-host']),
  }),
])
export type NetTrustResultRow = z.infer<typeof TrustResultSchema>

export const ForgetResultSchema = z.object({ forgotten: z.boolean() })
export const RemovedSchema = z.object({ removed: z.boolean() })

export const RemoveIdentityResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('removed') }),
  z.object({ kind: z.literal('not-found') }),
  z.object({ kind: z.literal('in-use'), hostIds: z.array(z.string()).readonly() }),
])
export type NetRemoveIdentityResult = z.infer<typeof RemoveIdentityResultSchema>

export const ConnectionStepSchema = z.object({
  step: z.enum(['reach', 'host-key', 'sign-in']),
  outcome: z.enum(['ok', 'failed', 'skipped']),
  reason: z
    .enum([
      'unreachable',
      'host-key-unknown',
      'host-key-changed',
      'no-sign-in',
      'sign-in-unavailable',
      'sign-in-failed',
      'earlier-step-failed',
      'not-applicable',
      'failed',
    ])
    .nullable(),
  detail: z.string().nullable(),
  latencyMs: z.number().nullable(),
  hostKey: HostKeySchema.nullable(),
})
export type NetConnectionStepRow = z.infer<typeof ConnectionStepSchema>
export const ConnectionTestSchema = z.object({ steps: z.array(ConnectionStepSchema).readonly() })
export type NetConnectionTestRow = z.infer<typeof ConnectionTestSchema>

export const FileEntrySchema = z.object({
  name: z.string(),
  kind: z.enum(['folder', 'file', 'link', 'other']),
  size: z.number().nullable(),
  modifiedAt: z.number().nullable(),
  /** `rwxr-xr-x`; `null` when the host did not say. */
  permissions: z.string().nullable().default(null),
})
export type NetFileEntryRow = z.infer<typeof FileEntrySchema>

/** A refusal names its cause; `presented` rides `host-key-changed`, `detail` the rest. */
const RefusalSchema = z.object({
  kind: z.literal('refused'),
  reason: z.string(),
  detail: z.string().optional(),
  presented: HostKeySchema.optional(),
})
export type NetRefusal = z.infer<typeof RefusalSchema>

export const ListResultSchema = z.union([
  z.object({
    kind: z.literal('listed'),
    path: z.string(),
    entries: z.array(FileEntrySchema).readonly(),
  }),
  RefusalSchema,
])
export type NetListResult = z.infer<typeof ListResultSchema>

export const DoneResultSchema = z.union([z.object({ kind: z.literal('done') }), RefusalSchema])
export type NetDoneResult = z.infer<typeof DoneResultSchema>

export const InfoResultSchema = z.union([
  z.object({
    kind: z.literal('info'),
    name: z.string(),
    size: z.number(),
    /** `null` when the machine did not say. */
    modifiedAt: z.number().nullable(),
    stamp: z.string().nullable(),
    write: z.enum(['yes', 'read-only', 'denied', 'unknown']),
  }),
  RefusalSchema,
])
export type NetInfoResult = z.infer<typeof InfoResultSchema>

const BrowsableShareSchema = z.object({
  id: z.string(),
  protocol: ShareProtocolSchema,
  name: z.string(),
  label: z.string().nullable(),
  readOnly: z.boolean(),
  browsable: z.boolean(),
  /** Why the share cannot be browsed (names the node and the cause); `null` when it can. */
  unbrowsableReason: z.string().nullable().default(null),
})
export const BrowsableHostSchema = z.object({
  hostId: z.string(),
  label: z.string(),
  system: z.enum(NET_HOST_SYSTEMS),
  group: z.string().nullable(),
  shares: z.array(BrowsableShareSchema).readonly(),
})
export type NetBrowsableHostRow = z.infer<typeof BrowsableHostSchema>

/** `net-hosts.listReachNodes`: the nodes a host can be reached from and what each serves. */
export const ReachNodeSchema = z.object({
  nodeId: z.string(),
  /** `false`: the node did not answer, so what it serves is not known. */
  known: z.boolean(),
  protocols: z.array(ShareProtocolSchema).readonly(),
})
export type NetReachNode = z.infer<typeof ReachNodeSchema>
export const ReachNodeListSchema = z.array(ReachNodeSchema).readonly()
export const BrowsableListSchema = z.array(BrowsableHostSchema).readonly()

export const NodeDirectorySchema = z.object({
  nodes: z
    .array(
      z.object({ id: z.string(), name: z.string(), isHub: z.boolean(), isOnline: z.boolean() }),
    )
    .readonly(),
  complete: z.boolean(),
})
export type NetNodeDirectory = z.infer<typeof NodeDirectorySchema>

/** The session as `auth.me` answers it; the role comes from the hub, never from a local flag. */
export const MeSchema = z.object({
  id: z.string(),
  username: z.string(),
  isAdmin: z.boolean().optional(),
})
export type NetMe = z.infer<typeof MeSchema>

// ── host-to-host transfers (`net-files.startTransfer` and its readers) ───────────────────────────────
const TRANSFER_JOB_STATES = [
  'planning',
  'running',
  'waiting',
  'cancelling',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
] as const
export type NetTransferJobState = (typeof TRANSFER_JOB_STATES)[number]
const TransferAddressSchema = z.object({
  hostId: z.string(),
  shareId: z.string(),
  path: z.string(),
})
/** Mirrors `NetTransferFailureReasonSchema` of the `net-files` capability. */
const TransferFailureReasonSchema = z.enum([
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
export const TransferJobSchema = z.object({
  jobId: z.string(),
  operation: z.enum(['copy', 'move']),
  policy: z.enum(['ask', 'keep-both', 'skip', 'replace']),
  sources: z.array(TransferAddressSchema).readonly(),
  destination: TransferAddressSchema,
  state: z.enum(TRANSFER_JOB_STATES),
  rev: z.number().int().nonnegative(),
  counts: z.object({
    pending: z.number().int().nonnegative(),
    copying: z.number().int().nonnegative(),
    conflict: z.number().int().nonnegative(),
    done: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
  }),
  bytesDone: z.number().int().nonnegative(),
  bytesTotal: z.number().int().nonnegative().nullable(),
  createdAt: z.number().int().nonnegative(),
  finishedAt: z.number().int().nonnegative().nullable(),
  failure: z.object({ reason: TransferFailureReasonSchema, detail: z.string() }).nullable(),
})
export type NetTransferJobRow = z.infer<typeof TransferJobSchema>
const TransferRefusedSchema = z.object({
  kind: z.literal('refused'),
  reason: z.string(),
  detail: z.string().optional(),
})
/** One shell the hub holds for the caller (`net-hosts.listMyShells`); only what the app reads. */
export const HeldShellSchema = z.object({
  sessionId: z.string().min(1),
  hostId: z.string().min(1),
  lastActivityAt: z.number(),
  attached: z.boolean(),
  detachedUntil: z.number().optional(),
  exited: z.object({ code: z.number().optional(), signal: z.string().optional() }).optional(),
  /** The device that opened or last attached the shell, when the hub was told. */
  deviceName: z.string().optional(),
})
export type NetHeldShell = z.infer<typeof HeldShellSchema>
export const HeldShellListSchema = z.object({ shells: z.array(HeldShellSchema).readonly() })

export const TransferListSchema = z.union([
  z.object({ kind: z.literal('listed'), jobs: z.array(TransferJobSchema).readonly() }),
  TransferRefusedSchema,
])
export type NetTransferList = z.infer<typeof TransferListSchema>
export const TransferStartSchema = z.union([
  z.object({ kind: z.literal('started'), jobId: z.string() }),
  TransferRefusedSchema,
])
export type NetTransferStart = z.infer<typeof TransferStartSchema>
export const TransferDoneSchema = z.union([
  z.object({ kind: z.literal('done') }),
  TransferRefusedSchema,
])
export type NetTransferDone = z.infer<typeof TransferDoneSchema>
export const TransferRetrySchema = z.union([
  z.object({ kind: z.literal('retrying'), count: z.number().int().nonnegative() }),
  TransferRefusedSchema,
])
export type NetTransferRetry = z.infer<typeof TransferRetrySchema>

// ── conformance: each restated shape must still be what the server's own type accepts ──────────────
// A row read here is handed back to the hub (an edit sends a whole host), so it must be assignable to
// the server's type. A field the server drops or renames stops compiling here instead of at runtime.
export interface NetSchemaConformance {
  readonly host: (row: NetHostRow) => NetHost
  readonly share: (row: NetShareRow) => NetHost['shares'][number]
  readonly identity: (row: NetIdentityRow) => NetIdentity
  readonly knownHost: (row: NetKnownHostRow) => NetKnownHost
  readonly hostKeyCheck: (row: NetHostKeyCheckRow) => NetHostKeyCheck
  readonly trust: (row: NetTrustResultRow) => NetTrustResult
  readonly entry: (row: NetFileEntryRow) => NetFileEntry
  readonly listed: (row: Extract<NetListResult, { kind: 'listed' }>) => NetFilesListResult
  readonly info: (row: Extract<NetInfoResult, { kind: 'info' }>) => NetFilesInfoResult
  readonly browsable: (row: NetBrowsableHostRow) => NetBrowsableHost
  readonly connectionTest: (row: NetConnectionTestRow) => NetConnectionTest
  readonly transferJob: (row: NetTransferJobRow) => NetTransferJob
}
export const NET_SCHEMA_CONFORMANCE: NetSchemaConformance = {
  host: (row) => row,
  share: (row) => row,
  identity: (row) => row,
  knownHost: (row) => row,
  hostKeyCheck: (row) => row,
  trust: (row) => row,
  entry: (row) => row,
  listed: (row) => row,
  info: (row) => row,
  browsable: (row) => row,
  connectionTest: (row) => row,
  transferJob: (row) => row,
}
