import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import {
  NetPortProbeResultSchema,
  NetPortSchema,
  NetSshFingerprintSchema,
  NetSshHostKeySchema,
} from './net-reach.cap.js'

/**
 * `net-hosts` — the host registry of Net tools (planning#966, D1156).
 *
 * The HOST is the centre: a machine with an address, the node that reaches it,
 * ONE sign-in (a reference to an identity kept in the hub keychain) and its
 * pinned SSH host key. Terminal, shares and tools hang off a host. The registry
 * lives on the hub; nothing here opens a socket — every connection is made by
 * the `net-reach` connector of `host.reachNodeId`.
 */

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
export const NetHostSystemSchema = z.enum(NET_HOST_SYSTEMS)

export const NET_SHARE_KINDS = ['smb', 'sftp', 'webdav', 'nfs', 'ftp', 'ftps'] as const
export const NetShareKindSchema = z.enum(NET_SHARE_KINDS)
export type NetShareKind = z.infer<typeof NetShareKindSchema>

/**
 * The wire protocols a share backend serves (planning#1142). It starts with
 * `sftp`; a later backend adds its id here. A share kind is what the operator
 * picked; the protocol is what actually carries the bytes.
 */
export const NET_SHARE_PROTOCOLS = ['sftp'] as const
export const NetShareProtocolSchema = z.enum(NET_SHARE_PROTOCOLS)
export type NetShareProtocol = z.infer<typeof NetShareProtocolSchema>

/** What a share needs from the operator. The address and the sign-in come from its host. */
export const NetShareInputSchema = z.object({
  kind: NetShareKindSchema,
  /** The backend that carries it. Absent on a share stored before backends existed: reads as `sftp`. */
  protocol: NetShareProtocolSchema.optional(),
  /** The share name (SMB), export (NFS) or a free name for path-rooted kinds. */
  name: z.string().min(1),
  label: z.string().nullable().default(null),
  /** Folder the listing starts in; `/` when empty. */
  startPath: z.string().default(''),
  /** `null` = the protocol's default port. */
  port: NetPortSchema.nullable().default(null),
  /** `null` = reuse the host's sign-in; an id = this share's own identity. */
  identityId: z.string().nullable().default(null),
  /** Read only for everyone. A viewer is read-only whatever this says. */
  readOnly: z.boolean().default(false),
})
export const NetShareSchema = NetShareInputSchema.extend({
  id: z.string().min(1),
})
export type NetShare = z.infer<typeof NetShareSchema>

export const NetHostEnvVarSchema = z.object({
  name: z.string().min(1),
  value: z.string(),
})

/** The terminal settings of a host (v1 set; stored now, used by the Terminal phase). */
export const NetHostTerminalSchema = z.object({
  ssh: z.boolean().default(true),
  mosh: z.boolean().default(false),
  telnet: z.boolean().default(false),
  port: NetPortSchema.default(22),
  backspaceAsCtrlH: z.boolean().default(false),
  startupSnippet: z.string().nullable().default(null),
  agentForwarding: z.boolean().default(false),
  /** Another host of this registry to hop through. */
  jumpHostId: z.string().nullable().default(null),
  /** `socks5://host:port` or `http://host:port`; never carries credentials. */
  proxy: z.string().nullable().default(null),
  env: z.array(NetHostEnvVarSchema).readonly().default([]),
  charset: z.string().default('utf-8'),
  theme: z.string().default('app-default'),
})
export type NetHostTerminal = z.infer<typeof NetHostTerminalSchema>

/** What the operator writes about a host. */
export const NetHostInputSchema = z.object({
  label: z.string().min(1),
  /** IP or hostname. */
  address: z.string().min(1),
  system: NetHostSystemSchema.default('other'),
  group: z.string().nullable().default(null),
  tags: z.array(z.string().min(1)).readonly().default([]),
  /** The node every connection to this host originates on: `hub` or an agent id. */
  reachNodeId: z.string().min(1).default('hub'),
  /** For wake-on-LAN. */
  macAddress: z.string().nullable().default(null),
  /** The host's ONE sign-in: an identity id, never a secret. */
  identityId: z.string().nullable().default(null),
  /**
   * The broker instance that MANAGES this machine: an integration instance
   * of the generic `broker` capability (D1013) whose owner already holds a
   * connection to the server. Picked by the
   * operator, never linked on its own (D356); `null` = not managed.
   */
  managedIntegrationId: z.string().nullable().default(null),
  terminal: NetHostTerminalSchema.default(() => NetHostTerminalSchema.parse({})),
})
export type NetHostInput = z.input<typeof NetHostInputSchema>

export const NetHostSchema = NetHostInputSchema.extend({
  id: z.string().min(1),
  shares: z.array(NetShareSchema).readonly(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
})
export type NetHost = z.infer<typeof NetHostSchema>

export const NetIdentityMethodSchema = z.enum(['password', 'key'])

/** An identity as anyone may see it: which secrets exist, never their value. */
export const NetIdentitySchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  username: z.string().min(1),
  method: NetIdentityMethodSchema,
  hasPassword: z.boolean(),
  hasPrivateKey: z.boolean(),
  hasPassphrase: z.boolean(),
})
export type NetIdentity = z.infer<typeof NetIdentitySchema>

/** A secret left out is KEPT; it is replaced only by a new value. */
export const NetIdentityInputSchema = z.object({
  id: z.string().min(1).optional(),
  label: z.string().min(1),
  username: z.string().min(1),
  method: NetIdentityMethodSchema,
  password: z.string().min(1).meta({ secret: true }).optional(),
  privateKey: z.string().min(1).meta({ secret: true }).optional(),
  passphrase: z.string().min(1).meta({ secret: true }).optional(),
})
export type NetIdentityInput = z.infer<typeof NetIdentityInputSchema>

/** A pinned SSH host key. One per host AND port; replaced only after an admin forgot it. */
export const NetKnownHostSchema = z.object({
  hostId: z.string().min(1),
  address: z.string().min(1),
  port: NetPortSchema,
  hostKey: NetSshHostKeySchema,
  pinnedAt: z.number().int().nonnegative(),
})
export type NetKnownHost = z.infer<typeof NetKnownHostSchema>

/**
 * The answer of a host-key check. `unknown` is the trust-on-first-use moment:
 * the operator reads `presented` and confirms it with `trustHostKey`. `changed`
 * is a hard stop — there is no way on except an admin forgetting the pin.
 */
export const NetHostKeyCheckSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('pinned'), pinned: NetKnownHostSchema }),
  z.object({ state: z.literal('unknown'), presented: NetSshHostKeySchema }),
  z.object({
    state: z.literal('changed'),
    pinned: NetKnownHostSchema,
    presented: NetSshHostKeySchema,
  }),
  z.object({ state: z.literal('unreachable'), detail: z.string() }),
])
export type NetHostKeyCheck = z.infer<typeof NetHostKeyCheckSchema>

export const NetTrustResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pinned'), pinned: NetKnownHostSchema }),
  z.object({
    kind: z.literal('refused'),
    /**
     * `not-presented`: the fingerprint is not the one the last check of this
     * host showed. `already-pinned`: a pin exists; forget it first.
     */
    reason: z.enum(['not-presented', 'already-pinned', 'unknown-host']),
  }),
])
export type NetTrustResult = z.infer<typeof NetTrustResultSchema>

export const NET_OFFER_SERVICES = ['ssh', 'smb', 'sftp', 'nfs', 'webdav', 'ftp'] as const
export const NetOfferSchema = z.object({
  service: z.enum(NET_OFFER_SERVICES),
  probe: NetPortProbeResultSchema,
})
export type NetOffer = z.infer<typeof NetOfferSchema>

/** The three steps of a connection test, in the order they run. */
export const NET_CONNECTION_STEPS = ['reach', 'host-key', 'sign-in'] as const
export const NetConnectionStepIdSchema = z.enum(NET_CONNECTION_STEPS)
export type NetConnectionStepId = z.infer<typeof NetConnectionStepIdSchema>

/** Why a step did not succeed. Every member names its cause. */
export const NET_CONNECTION_REASONS = [
  'unreachable',
  'host-key-unknown',
  'host-key-changed',
  'no-sign-in',
  'sign-in-unavailable',
  'sign-in-failed',
  'earlier-step-failed',
  'failed',
] as const
export const NetConnectionReasonSchema = z.enum(NET_CONNECTION_REASONS)
export type NetConnectionReason = z.infer<typeof NetConnectionReasonSchema>

/**
 * One step: `ok`, `failed` (with the reason), or `skipped` (an earlier step
 * said no, or the host key is not confirmed so no secret may be sent).
 */
export const NetConnectionStepSchema = z.object({
  step: NetConnectionStepIdSchema,
  outcome: z.enum(['ok', 'failed', 'skipped']),
  reason: NetConnectionReasonSchema.nullable(),
  detail: z.string().nullable(),
  /** Reach: how long the TCP accept took. */
  latencyMs: z.number().nonnegative().nullable(),
  /** Host key: the key the server presented (never a secret). */
  hostKey: NetSshHostKeySchema.nullable(),
})
export type NetConnectionStep = z.infer<typeof NetConnectionStepSchema>

export const NetConnectionTestSchema = z.object({
  steps: z.array(NetConnectionStepSchema).readonly(),
})
export type NetConnectionTest = z.infer<typeof NetConnectionTestSchema>

const HostIdInput = z.object({ hostId: z.string().min(1) })
/** A host and one of its SSH ports; no port means the host's terminal port. A pin belongs to one port. */
const HostPortInput = z.object({
  hostId: z.string().min(1),
  port: NetPortSchema.optional(),
})

export const netHostsCapability = {
  name: 'net-hosts',
  scope: 'system',
  mode: 'singleton',
  methods: {
    listHosts: method(z.object({}), z.array(NetHostSchema).readonly(), {
      kind: 'query',
    }),
    getHost: method(HostIdInput, NetHostSchema.nullable(), { kind: 'query' }),
    createHost: method(NetHostInputSchema, NetHostSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    updateHost: method(
      z.object({ hostId: z.string().min(1), host: NetHostInputSchema }),
      NetHostSchema.nullable(),
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Removes the host, its shares and its pinned key. */
    removeHost: method(HostIdInput, z.object({ removed: z.boolean() }), {
      kind: 'mutation',
      auth: 'admin',
    }),
    addShare: method(
      z.object({ hostId: z.string().min(1), share: NetShareInputSchema }),
      NetShareSchema.nullable(),
      { kind: 'mutation', auth: 'admin' },
    ),
    removeShare: method(
      z.object({ hostId: z.string().min(1), shareId: z.string().min(1) }),
      z.object({ removed: z.boolean() }),
      { kind: 'mutation', auth: 'admin' },
    ),
    listIdentities: method(z.object({}), z.array(NetIdentitySchema).readonly(), {
      kind: 'query',
      auth: 'admin',
    }),
    saveIdentity: method(NetIdentityInputSchema, NetIdentitySchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Refused while a host or a share still references the identity. */
    removeIdentity: method(
      z.object({ identityId: z.string().min(1) }),
      z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('removed') }),
        z.object({ kind: z.literal('not-found') }),
        z.object({
          kind: z.literal('in-use'),
          hostIds: z.array(z.string()).readonly(),
        }),
      ]),
      { kind: 'mutation', auth: 'admin' },
    ),
    /** "Check what it offers": the chosen node probes the well-known service ports. */
    checkOffers: method(
      z.object({
        address: z.string().min(1),
        reachNodeId: z.string().min(1).default('hub'),
      }),
      z.object({ offers: z.array(NetOfferSchema).readonly() }),
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * "Test the connection" from the host's reach node: the port answers, the
     * server's key matches the pin, the sign-in lists the root. Works before
     * the host is saved; `hostId` (an existing host) names the pin to compare.
     * The sign-in is resolved on the hub and never leaves it in an answer.
     */
    testConnection: method(
      z.object({
        address: z.string().min(1),
        port: NetPortSchema.default(22),
        reachNodeId: z.string().min(1).default('hub'),
        identityId: z.string().nullable().default(null),
        hostId: z.string().min(1).optional(),
      }),
      NetConnectionTestSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    listKnownHosts: method(z.object({}), z.array(NetKnownHostSchema).readonly(), {
      kind: 'query',
    }),
    /** Ask the host for its SSH key, from its reach node, and judge it against the pin. */
    checkHostKey: method(HostPortInput, NetHostKeyCheckSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Pin the key the last check of this host presented — the operator's confirm. */
    trustHostKey: method(
      HostPortInput.extend({ sha256: NetSshFingerprintSchema }),
      NetTrustResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Forget the pinned key; the next check pins again. Admin only. */
    forgetHostKey: method(HostPortInput, z.object({ forgotten: z.boolean() }), {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition

export type INetHostsProvider = InferProvider<typeof netHostsCapability>
