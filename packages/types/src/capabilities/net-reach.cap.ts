import { z } from 'zod'
import { NodeStreamOfferSchema } from '../interfaces/addon-node-streams.js'
import { PeerBytesTicketSchema } from '../interfaces/addon-peer-bytes.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * `net-reach` — the node-side connector of Net tools (D1156). Registered on
 * EVERY node where the addon runs; the hub registry (`net-hosts`, `net-files`)
 * reaches one node's connector with `nodePin(host.reachNodeId)`, so every
 * connection ORIGINATES on the node the operator chose for that host.
 *
 * The connector is stateless and stores nothing: the address, the pinned host
 * key and the sign-in arrive with each call and are dropped when it settles.
 * `internal: true` — the operator reaches it only through the hub caps, which
 * own the trust decision and the keychain.
 */

/** A TCP port. */
export const NetPortSchema = z.number().int().min(1).max(65535)

/** `SHA256:<base64, unpadded>` — the OpenSSH spelling of a host-key digest. */
export const NetSshFingerprintSchema = z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/)

/** A host key as a server presented it. */
export const NetSshHostKeySchema = z.object({
  /** e.g. `ssh-ed25519`, `ssh-rsa`, `ecdsa-sha2-nistp256`. */
  keyType: z.string().min(1),
  sha256: NetSshFingerprintSchema,
})
export type NetSshHostKey = z.infer<typeof NetSshHostKeySchema>

/**
 * A resolved sign-in, in flight only. The hub reads it from its keychain and
 * sends it inside the mesh call; the connector never persists or logs it.
 */
export const NetReachSignInSchema = z.object({
  username: z.string().min(1),
  password: z.string().meta({ secret: true }).optional(),
  privateKey: z.string().meta({ secret: true }).optional(),
  passphrase: z.string().meta({ secret: true }).optional(),
})
export type NetReachSignIn = z.infer<typeof NetReachSignInSchema>

/** Where an SSH connection goes and the ONE key it may meet there. */
export const NetReachSshTargetSchema = z.object({
  address: z.string().min(1),
  port: NetPortSchema,
  /** The pinned key. A server presenting any other key is not spoken to. */
  pinnedSha256: NetSshFingerprintSchema,
})
export type NetReachSshTarget = z.infer<typeof NetReachSshTargetSchema>

/** Why a connection produced nothing. `host-key-changed` is a hard stop. */
export const NetReachRefusalSchema = z.discriminatedUnion('reason', [
  z.object({
    kind: z.literal('refused'),
    reason: z.literal('host-key-changed'),
    /** What the server presented instead of the pinned key. Nothing was sent to it. */
    presented: NetSshHostKeySchema,
  }),
  z.object({
    kind: z.literal('refused'),
    reason: z.enum([
      'unreachable',
      'sign-in-failed',
      'not-found',
      'not-a-file',
      'exists',
      /** The protocol is unknown, or no backend on this node serves it; `detail` names it. */
      'kind-not-supported',
      /** The reach node predates the method asked for and has no older equivalent; `detail` says to update it. */
      'node-outdated',
      'failed',
    ]),
    detail: z.string(),
  }),
])
export type NetReachRefusal = z.infer<typeof NetReachRefusalSchema>

export const NetFileEntrySchema = z.object({
  name: z.string().min(1),
  kind: z.enum(['folder', 'file', 'link', 'other']),
  /** Bytes; `null` when the server did not say (never `0` for unknown — D393). */
  size: z.number().int().nonnegative().nullable(),
  /** Epoch milliseconds; `null` when the server did not say. */
  modifiedAt: z.number().int().nonnegative().nullable(),
  /** The permission bits as `rwxr-xr-x`; `null` when the server did not say. */
  permissions: z
    .string()
    .regex(/^[r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-]$/)
    .nullable()
    .default(null),
})
export type NetFileEntry = z.infer<typeof NetFileEntrySchema>

export const NetReachListResultSchema = z.union([
  z.object({
    kind: z.literal('listed'),
    path: z.string(),
    entries: z.array(NetFileEntrySchema).readonly(),
  }),
  NetReachRefusalSchema,
])
export type NetReachListResult = z.infer<typeof NetReachListResultSchema>

export const NetReachOfferResultSchema = z.union([
  z.object({
    kind: z.literal('offered'),
    name: z.string(),
    size: z.number().int().nonnegative(),
    /** One shot, on the REACH node's host; `ctx.peerBytes.open` refuses it elsewhere by name (D613). */
    ticket: PeerBytesTicketSchema,
  }),
  NetReachRefusalSchema,
])
export type NetReachOfferResult = z.infer<typeof NetReachOfferResultSchema>

/** A change that happened, or why it did not. */
export const NetReachDoneResultSchema = z.union([
  z.object({ kind: z.literal('done') }),
  NetReachRefusalSchema,
])
export type NetReachDoneResult = z.infer<typeof NetReachDoneResultSchema>

export const NetReachWrittenResultSchema = z.union([
  z.object({ kind: z.literal('written'), bytes: z.number().int().nonnegative() }),
  NetReachRefusalSchema,
])
export type NetReachWrittenResult = z.infer<typeof NetReachWrittenResultSchema>

/** The node offers an interactive shell as a node stream; the offer is what the hub opens (planning#1168). */
export const NetReachShellOfferResultSchema = z.union([
  z.object({ kind: z.literal('offer'), offer: NodeStreamOfferSchema }),
  NetReachRefusalSchema,
])
export type NetReachShellOfferResult = z.infer<typeof NetReachShellOfferResultSchema>

/** A file's bytes (download) or a place for them (upload) offered as a node stream. */
export const NetReachStreamOfferResultSchema = z.union([
  z.object({
    kind: z.literal('offer'),
    offer: NodeStreamOfferSchema,
    /** The file's name and size for a download; an upload carries the name it was given and `null`. */
    name: z.string(),
    size: z.number().int().nonnegative().nullable(),
  }),
  NetReachRefusalSchema,
])
export type NetReachStreamOfferResult = z.infer<typeof NetReachStreamOfferResultSchema>

export const NetReachScanResultSchema = z.union([
  z.object({ kind: z.literal('presented'), hostKey: NetSshHostKeySchema }),
  z.object({
    kind: z.literal('refused'),
    reason: z.enum(['unreachable', 'failed']),
    detail: z.string(),
  }),
])
export type NetReachScanResult = z.infer<typeof NetReachScanResultSchema>

/** Where an SMB connection goes: the server, its port and the share to tree-connect. There is no host key to pin. */
export const NetReachSmbTargetSchema = z.object({
  address: z.string().min(1),
  port: NetPortSchema,
  /** The share name (`public`, not a UNC path); `null` signs in without connecting a share. */
  share: z.string().min(1).nullable(),
})
export type NetReachSmbTarget = z.infer<typeof NetReachSmbTargetSchema>

/** Whether SMB message signing is demanded (`required`) or only used when the server offers it. */
export const NetSmbSigningSchema = z.enum(['required', 'if-offered'])
export type NetSmbSigning = z.infer<typeof NetSmbSigningSchema>

/** Whether the SMB session is encrypted: demanded, used when offered, or never asked for. */
export const NetSmbEncryptionSchema = z.enum(['required', 'if-offered', 'off'])
export type NetSmbEncryption = z.infer<typeof NetSmbEncryptionSchema>

/** The lowest SMB dialect family a server may negotiate; SMB1 is never spoken. */
export const NetSmbMinDialectSchema = z.enum(['SMB2', 'SMB3'])
export type NetSmbMinDialect = z.infer<typeof NetSmbMinDialectSchema>

/**
 * One connection to a share, whatever the protocol: `protocol` picks the backend and the arm of
 * `connection` it reads. Each share protocol adds an arm here (its own address, trust and sign-in
 * shape) and a backend, and no `share*` method changes.
 */
export const NetShareRouteSchema = z.discriminatedUnion('protocol', [
  z.object({
    protocol: z.literal('sftp'),
    connection: z.object({
      target: NetReachSshTargetSchema,
      signIn: NetReachSignInSchema,
    }),
  }),
  z.object({
    protocol: z.literal('smb'),
    connection: z.object({
      target: NetReachSmbTargetSchema,
      /** The domain rides in the username (`DOMAIN` + backslash + `user`, or `user@domain`). */
      signIn: NetReachSignInSchema,
      signing: NetSmbSigningSchema,
      encryption: NetSmbEncryptionSchema,
      minDialect: NetSmbMinDialectSchema,
    }),
  }),
])
export type NetShareRoute = z.infer<typeof NetShareRouteSchema>

/**
 * The protocols a route can carry: one list for every place that names them. A route variant added
 * above without a name here (or the reverse) fails the assertion below, so a third protocol cannot drift.
 */
export const NET_ROUTABLE_PROTOCOLS = ['sftp', 'smb'] as const
export const NetRoutableProtocolSchema = z.enum(NET_ROUTABLE_PROTOCOLS)
export type NetRoutableProtocol = z.infer<typeof NetRoutableProtocolSchema>
type SameProtocols<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
export const ROUTE_PROTOCOLS_MATCH: SameProtocols<NetShareRoute['protocol'], NetRoutableProtocol> =
  true

/** How a write treats a name that is taken: `create` refuses it, `replace` overwrites it atomically. */
export const NetShareWriteModeSchema = z.enum(['create', 'replace'])
export type NetShareWriteMode = z.infer<typeof NetShareWriteModeSchema>

/** A file's name and size, asked before any byte is offered. */
export const NetReachStatResultSchema = z.union([
  z.object({ kind: z.literal('file'), name: z.string(), size: z.number().int().nonnegative() }),
  NetReachRefusalSchema,
])
export type NetReachStatResult = z.infer<typeof NetReachStatResultSchema>

/** The server answered and the sign-in was accepted, or why not. */
export const NetReachProbeResultSchema = z.union([
  z.object({ kind: z.literal('reachable') }),
  NetReachRefusalSchema,
])
export type NetReachProbeResult = z.infer<typeof NetReachProbeResultSchema>

/** Which client carries a share protocol on a node, and whether it can be used now. */
export const NetShareBackendSchema = z.object({
  protocol: NetRoutableProtocolSchema,
  /** `builtin` ships in the addon; `python` is an embedded interpreter with a pinned library; `js` is reserved. */
  client: z.enum(['builtin', 'python', 'js']),
  /** `preparing`: the client is being installed; `unavailable`: it cannot be on this node (`detail` says why). */
  state: z.enum(['ready', 'preparing', 'unavailable']),
  detail: z.string(),
})
export type NetShareBackend = z.infer<typeof NetShareBackendSchema>

/** How a plain TCP connect to a port went, from this node. */
export const NetReachTcpProbeResultSchema = z.union([
  z.object({ kind: z.literal('open'), latencyMs: z.number().nonnegative() }),
  z.object({
    kind: z.literal('refused'),
    reason: z.enum(['unreachable', 'failed']),
    detail: z.string(),
  }),
])
export type NetReachTcpProbeResult = z.infer<typeof NetReachTcpProbeResultSchema>

export const netReachCapability = {
  name: 'net-reach',
  scope: 'system',
  // Node-hosted: singleton + transport-level `nodePin` (the `per-node` mode is not wired).
  mode: 'singleton',
  internal: true,
  methods: {
    /** Read the SSH host key a server presents, then hang up before any sign-in. */
    scanSshHostKey: method(
      z.object({ address: z.string().min(1), port: NetPortSchema }),
      NetReachScanResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** List one folder over SFTP, only if the server presents the pinned key. */
    sftpList: method(
      z.object({
        target: NetReachSshTargetSchema,
        signIn: NetReachSignInSchema,
        path: z.string(),
      }),
      NetReachListResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Offer one file's bytes over SFTP as a one-shot peer-bytes ticket.
     *
     * See D613.
     */
    sftpOfferFile: method(
      z.object({
        target: NetReachSshTargetSchema,
        signIn: NetReachSignInSchema,
        path: z.string(),
      }),
      NetReachOfferResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Open an interactive SSH shell on this node and offer it as a node stream (`net-terminal`).
     * The host key and the sign-in are settled FIRST, so their refusals come back here, before
     * any offer exists. The stream carries `terminal-relay-framing` frames.
     */
    sshOfferShell: method(
      z.object({
        /** Only names the host in log lines (`tags.hostId`); it grants nothing. */
        hostId: z.string().min(1),
        target: NetReachSshTargetSchema,
        signIn: NetReachSignInSchema,
        cols: z.number().int().min(1).max(1000),
        rows: z.number().int().min(1).max(1000),
      }),
      NetReachShellOfferResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Offer one file as a node stream (`net-files-download`): the path is checked to be a readable
     * file first. Once taken, the node writes the bytes and half-closes.
     */
    sftpOfferDownloadStream: method(
      z.object({
        /** Only names the host in log lines (`tags.hostId`); it grants nothing. */
        hostId: z.string().min(1),
        target: NetReachSshTargetSchema,
        signIn: NetReachSignInSchema,
        path: z.string(),
      }),
      NetReachStreamOfferResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Offer a place for a NEW file as a node stream (`net-files-upload`): the destination is opened
     * first (refused `exists` otherwise). The node writes what it receives until EOF, then answers
     * one JSON line `{"kind":"written","bytes":n}` or a refusal on the reverse direction.
     */
    sftpOfferUploadStream: method(
      z.object({
        /** Only names the host in log lines (`tags.hostId`); it grants nothing. */
        hostId: z.string().min(1),
        target: NetReachSshTargetSchema,
        signIn: NetReachSignInSchema,
        path: z.string().min(1),
      }),
      NetReachStreamOfferResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Rename or move one entry. Refused `exists` when the destination is taken: nothing is overwritten. */
    sftpRename: method(
      z.object({
        target: NetReachSshTargetSchema,
        signIn: NetReachSignInSchema,
        from: z.string().min(1),
        to: z.string().min(1),
      }),
      NetReachDoneResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Delete one file, or one EMPTY folder. Never recursive. */
    sftpRemove: method(
      z.object({
        target: NetReachSshTargetSchema,
        signIn: NetReachSignInSchema,
        path: z.string().min(1),
      }),
      NetReachDoneResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Write a new file from the body behind a peer-bytes ticket minted on THIS node's host. Refused
     * `exists` when the path is taken.
     *
     * See D613.
     */
    sftpWriteFromTicket: method(
      z.object({
        target: NetReachSshTargetSchema,
        signIn: NetReachSignInSchema,
        path: z.string().min(1),
        ticket: PeerBytesTicketSchema,
      }),
      NetReachWrittenResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** List one folder of a share, whatever its protocol. */
    shareList: method(
      z.object({ route: NetShareRouteSchema, path: z.string() }),
      NetReachListResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Is `path` a regular file, and how big. */
    shareStat: method(
      z.object({ route: NetShareRouteSchema, path: z.string() }),
      NetReachStatResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Create one folder. Refused `exists` when the name is taken. */
    shareMkdir: method(
      z.object({ route: NetShareRouteSchema, path: z.string().min(1) }),
      NetReachDoneResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Rename or move one entry. Refused `exists` when the destination is taken. */
    shareRename: method(
      z.object({ route: NetShareRouteSchema, from: z.string().min(1), to: z.string().min(1) }),
      NetReachDoneResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Delete a file or a folder; a folder with content needs `recursive`. */
    shareRemove: method(
      z.object({
        route: NetShareRouteSchema,
        path: z.string().min(1),
        recursive: z.boolean().default(false),
      }),
      NetReachDoneResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Offer one file's bytes as a one-shot peer-bytes ticket.
     *
     * See D613.
     */
    shareOfferFile: method(
      z.object({ route: NetShareRouteSchema, path: z.string() }),
      NetReachOfferResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** `sftpOfferDownloadStream` for any protocol. */
    shareOfferDownloadStream: method(
      z.object({ hostId: z.string().min(1), route: NetShareRouteSchema, path: z.string() }),
      NetReachStreamOfferResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * `sftpOfferUploadStream` for any protocol, with a write mode: `create` refuses a name that is
     * taken, `replace` writes beside the target and swaps it in at the end, so a failed upload
     * leaves the original untouched.
     */
    shareOfferUploadStream: method(
      z.object({
        hostId: z.string().min(1),
        route: NetShareRouteSchema,
        path: z.string().min(1),
        mode: NetShareWriteModeSchema.default('create'),
      }),
      NetReachStreamOfferResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** `sftpWriteFromTicket` for any protocol, with the same write mode. */
    shareWriteFromTicket: method(
      z.object({
        route: NetShareRouteSchema,
        path: z.string().min(1),
        ticket: PeerBytesTicketSchema,
        mode: NetShareWriteModeSchema.default('create'),
      }),
      NetReachWrittenResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Reach the server and sign in, then hang up: the protocol's own connection test. */
    shareProbe: method(z.object({ route: NetShareRouteSchema }), NetReachProbeResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** The share protocols this node serves, the client behind each and whether it is ready. */
    shareBackends: method(z.object({}), z.array(NetShareBackendSchema).readonly(), {
      kind: 'query',
      auth: 'admin',
    }),
    /** Try to prepare a share client that is `unavailable` again (pip may have been offline); answers what the node serves now. */
    retryShareBackend: method(
      z.object({ protocol: NetRoutableProtocolSchema }),
      z.array(NetShareBackendSchema).readonly(),
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Open a TCP connection to `address:port` from this node and hang up: a port test for protocols with no SSH scan. */
    tcpProbe: method(
      z.object({ address: z.string().min(1), port: NetPortSchema }),
      NetReachTcpProbeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition

export type INetReachProvider = InferProvider<typeof netReachCapability>
