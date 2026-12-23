import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import {
  NetPortSchema,
  NetSmbEncryptionSchema,
  NetSmbMinDialectSchema,
  NetSmbSigningSchema,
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

/**
 * The ONE permission of Net tools (planning#1139, D1170): a person may use the app, and every
 * method and data plane behind it, only while they hold this feature. Off by default: the
 * administrator grants it with `userManagement.setUserAccess`. An administrator always holds it.
 */
export const NET_TOOLS_USE_FEATURE = 'net-tools.use'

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

/**
 * The wire protocols a share can speak (planning#1142, row 22). ONE field: what the operator
 * picked is what carries the bytes. Which of them a backend serves is `net-files.listProtocols`
 * (today `sftp`); the rest are stored and shown disabled until a backend lands.
 */
export const NET_SHARE_PROTOCOLS = ['smb', 'sftp', 'webdav', 'nfs', 'ftp', 'ftps'] as const
export const NetShareProtocolSchema = z.enum(NET_SHARE_PROTOCOLS)
export type NetShareProtocol = z.infer<typeof NetShareProtocolSchema>

/** What a share needs from the operator. The address and the sign-in come from its host. */
export const NetShareInputSchema = z.object({
  protocol: NetShareProtocolSchema,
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
  /** SMB only: signing is demanded unless the operator relaxes it for an old server. */
  smbSigning: NetSmbSigningSchema.default('required'),
  /** SMB only: the session is encrypted when the server offers it. */
  smbEncryption: NetSmbEncryptionSchema.default('if-offered'),
  /** SMB only: the lowest dialect family accepted; SMB1 is never spoken. */
  smbMinDialect: NetSmbMinDialectSchema.default('SMB2'),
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
  /**
   * The owner marked this machine as a favourite. A host is private to its owner, so the mark is that
   * person's alone and follows them to every device; how a list uses it is the client's choice.
   */
  favourite: z.boolean().default(false),
})
export type NetHostInput = z.input<typeof NetHostInputSchema>

/**
 * What an edit of a host sends. The favourite mark has NO default here: an edit that says nothing about
 * it (a form that does not know the mark, an older client) keeps the stored one. A default would be
 * filled in before the registry saw the call, and every such edit would clear the mark.
 */
export const NetHostUpdateSchema = NetHostInputSchema.extend({
  favourite: z.boolean().optional(),
})
export type NetHostUpdate = z.input<typeof NetHostUpdateSchema>

export const NetHostSchema = NetHostInputSchema.extend({
  id: z.string().min(1),
  /** The user who created it. A host is private to its owner: nobody else, an administrator included, reads or uses it. */
  ownerUserId: z.string().min(1),
  shares: z.array(NetShareSchema).readonly(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
})
export type NetHost = z.infer<typeof NetHostSchema>

export const NetIdentityMethodSchema = z.enum(['password', 'key'])

/** An identity as anyone may see it: which secrets exist, never their value. */
export const NetIdentitySchema = z.object({
  id: z.string().min(1),
  /** The user who created it; private to them. */
  ownerUserId: z.string().min(1),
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

/** A pinned SSH host key. One per host AND port; replaced only after its owner forgot it. */
export const NetKnownHostSchema = z.object({
  hostId: z.string().min(1),
  /** The owner of the host it vouches for: a pin never vouches across users. */
  ownerUserId: z.string().min(1),
  address: z.string().min(1),
  port: NetPortSchema,
  hostKey: NetSshHostKeySchema,
  pinnedAt: z.number().int().nonnegative(),
})
export type NetKnownHost = z.infer<typeof NetKnownHostSchema>

/**
 * The answer of a host-key check. `unknown` is the trust-on-first-use moment:
 * the operator reads `presented` and confirms it with `trustHostKey`. `changed`
 * is a hard stop — there is no way on except the owner forgetting the pin.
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
  /** The step does not exist for this protocol (SMB has no SSH host key). */
  'not-applicable',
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

/** The open-shell limits of the hub terminal, as the hub enforces them (planning#1247). */
export const NetShellLimitsSchema = z.object({
  /** Open shells one person holds on one host. */
  perHost: z.number().int().positive(),
  /** Open shells one person holds, an administrator included. */
  perUser: z.number().int().positive(),
  /** Open shells on the whole hub. */
  hub: z.number().int().positive(),
})
export type NetShellLimits = z.infer<typeof NetShellLimitsSchema>

/** How a shell that ended while nobody was attached, ended. */
export const NetShellExitSchema = z.object({
  code: z.number().int().optional(),
  signal: z.string().optional(),
})

/** One shell the hub holds for its owner. `sessionId` is the key that re-attaches it. */
export const NetShellSchema = z.object({
  sessionId: z.string().min(1),
  hostId: z.string().min(1),
  startedAt: z.number().int().nonnegative(),
  lastActivityAt: z.number().int().nonnegative(),
  /** A socket is attached right now. */
  attached: z.boolean(),
  /** The device the shell is open on (or was last), as that client named it. */
  deviceName: z.string().min(1).max(64).optional(),
  /** When the hub ends a detached shell nobody re-attached. */
  detachedUntil: z.number().int().nonnegative().optional(),
  /** The shell already ended; its tail waits to be replayed once. */
  exited: NetShellExitSchema.optional(),
})
export type NetShell = z.infer<typeof NetShellSchema>

export const NetShellListSchema = z.object({
  shells: z.array(NetShellSchema).readonly(),
  limits: NetShellLimitsSchema,
  inUse: z.object({
    /** The caller's own open shells, held ones included. */
    user: z.number().int().nonnegative(),
    hub: z.number().int().nonnegative(),
  }),
})
export type NetShellList = z.infer<typeof NetShellListSchema>

/**
 * Every method of the registry is the caller's own business: the router injects the verified
 * caller, a person needs the Net tools feature, and the provider answers only for records the
 * caller owns.
 */
const OWN = {
  auth: 'protected',
  caller: 'required',
  role: { feature: NET_TOOLS_USE_FEATURE },
} as const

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
  features: [
    {
      id: NET_TOOLS_USE_FEATURE,
      app: 'viewer',
      label: { key: 'feature.net-tools.use', fallback: 'Net tools' },
      description: {
        key: 'feature.net-tools.use.description',
        fallback:
          'Add their own hosts and keys, browse the files and open a terminal on them. Hosts are private to their owner.',
      },
      defaultRoles: ['admin'],
    },
  ],
  methods: {
    /** The caller's own hosts. Another person's are never listed, the administrator's included. */
    listHosts: method(z.object({}), z.array(NetHostSchema).readonly(), {
      kind: 'query',
      ...OWN,
    }),
    /** One of the caller's own hosts, or `null` for an id that is not theirs or does not exist. */
    getHost: method(HostIdInput, NetHostSchema.nullable(), {
      kind: 'query',
      ...OWN,
    }),
    /** Add a host to the caller's own list; its sign-in must be one of the caller's own. */
    createHost: method(NetHostInputSchema, NetHostSchema, {
      kind: 'mutation',
      ...OWN,
    }),
    /** Change one of the caller's own hosts; `null` when the id is not theirs. Changing the address or SSH port drops the pinned key. */
    updateHost: method(
      z.object({ hostId: z.string().min(1), host: NetHostUpdateSchema }),
      NetHostSchema.nullable(),
      { kind: 'mutation', ...OWN },
    ),
    /** Removes the host, its shares and its pinned key. */
    removeHost: method(HostIdInput, z.object({ removed: z.boolean() }), {
      kind: 'mutation',
      ...OWN,
    }),
    /** Add a file share to one of the caller's own hosts; `null` when the host is not theirs. */
    addShare: method(
      z.object({ hostId: z.string().min(1), share: NetShareInputSchema }),
      NetShareSchema.nullable(),
      { kind: 'mutation', ...OWN },
    ),
    /**
     * Replace one share of one of the caller's own hosts (same validation as `addShare`); the id is
     * kept. `null` when the host or the share is not theirs.
     */
    updateShare: method(
      z.object({
        hostId: z.string().min(1),
        shareId: z.string().min(1),
        share: NetShareInputSchema,
      }),
      NetShareSchema.nullable(),
      { kind: 'mutation', ...OWN },
    ),
    /** Remove a share from one of the caller's own hosts. */
    removeShare: method(
      z.object({ hostId: z.string().min(1), shareId: z.string().min(1) }),
      z.object({ removed: z.boolean() }),
      { kind: 'mutation', ...OWN },
    ),
    /** The caller's own saved sign-ins, as views that never carry a secret. */
    listIdentities: method(z.object({}), z.array(NetIdentitySchema).readonly(), {
      kind: 'query',
      ...OWN,
    }),
    /** Create or edit one of the caller's own saved sign-ins; a secret left out keeps the stored one. */
    saveIdentity: method(NetIdentityInputSchema, NetIdentitySchema, {
      kind: 'mutation',
      ...OWN,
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
      { kind: 'mutation', ...OWN },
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
        /** Absent means the protocol's own port (22 for SSH, 445 for SMB). */
        port: NetPortSchema.optional(),
        reachNodeId: z.string().min(1).default('hub'),
        identityId: z.string().nullable().default(null),
        hostId: z.string().min(1).optional(),
        /** The protocol to test; absent means SSH, the three steps above. Another protocol runs its backend's probe. */
        protocol: NetShareProtocolSchema.optional(),
        /** SMB: the share to tree-connect; absent tests the session setup only. */
        shareName: z.string().min(1).optional(),
        smbSigning: NetSmbSigningSchema.default('required'),
        smbEncryption: NetSmbEncryptionSchema.default('if-offered'),
        smbMinDialect: NetSmbMinDialectSchema.default('SMB2'),
      }),
      NetConnectionTestSchema,
      { kind: 'mutation', ...OWN },
    ),
    /**
     * The nodes a host can be reached from and the share protocols each serves, so the form offers
     * only a node that can carry the protocol the operator picked. A node that did not answer is
     * listed with `known: false`, never as serving nothing.
     */
    listReachNodes: method(
      z.object({}),
      z
        .array(
          z.object({
            nodeId: z.string().min(1),
            /** `false`: the node did not answer, so what it serves is not known. */
            known: z.boolean(),
            protocols: z.array(NetShareProtocolSchema).readonly(),
          }),
        )
        .readonly(),
      { kind: 'query', ...OWN },
    ),
    /** The caller's own pinned host keys. */
    listKnownHosts: method(z.object({}), z.array(NetKnownHostSchema).readonly(), {
      kind: 'query',
      ...OWN,
    }),
    /** Ask the host for its SSH key, from its reach node, and judge it against the pin. */
    checkHostKey: method(HostPortInput, NetHostKeyCheckSchema, {
      kind: 'mutation',
      ...OWN,
    }),
    /** Pin the key the last check of this host presented — the operator's confirm. */
    trustHostKey: method(
      HostPortInput.extend({ sha256: NetSshFingerprintSchema }),
      NetTrustResultSchema,
      { kind: 'mutation', ...OWN },
    ),
    /** Forget the pinned key; the next check pins again. */
    forgetHostKey: method(HostPortInput, z.object({ forgotten: z.boolean() }), {
      kind: 'mutation',
      ...OWN,
    }),
    /** The caller's own open terminal shells, the ones held after a dropped socket included, with the limits. */
    listMyShells: method(z.object({}), NetShellListSchema, {
      kind: 'query',
      ...OWN,
    }),
    /** End one of the caller's own shells at once; `closed: false` for an id that is not theirs or is gone. */
    closeShell: method(
      z.object({ sessionId: z.string().min(1) }),
      z.object({ closed: z.boolean() }),
      { kind: 'mutation', ...OWN },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition

export type INetHostsProvider = InferProvider<typeof netHostsCapability>
