import { z } from 'zod'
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

export const NetPortProbeResultSchema = z.object({
  port: NetPortSchema,
  open: z.boolean(),
  /** Time to the TCP accept; `null` when the port did not answer. */
  latencyMs: z.number().nonnegative().nullable(),
})
export type NetPortProbeResult = z.infer<typeof NetPortProbeResultSchema>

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

export const NetReachScanResultSchema = z.union([
  z.object({ kind: z.literal('presented'), hostKey: NetSshHostKeySchema }),
  z.object({
    kind: z.literal('refused'),
    reason: z.enum(['unreachable', 'failed']),
    detail: z.string(),
  }),
])
export type NetReachScanResult = z.infer<typeof NetReachScanResultSchema>

export const netReachCapability = {
  name: 'net-reach',
  scope: 'system',
  // Node-hosted: singleton + transport-level `nodePin` (the `per-node` mode is not wired).
  mode: 'singleton',
  internal: true,
  methods: {
    /** TCP-connect each port from THIS node. Sends no payload. */
    probePorts: method(
      z.object({
        address: z.string().min(1),
        ports: z.array(NetPortSchema).min(1).max(64).readonly(),
        timeoutMs: z.number().int().min(100).max(10_000).default(1500),
      }),
      z.object({ results: z.array(NetPortProbeResultSchema).readonly() }),
      { kind: 'mutation', auth: 'admin' },
    ),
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
    /** Offer one file's bytes over SFTP as a one-shot peer-bytes ticket (D613). */
    sftpOfferFile: method(
      z.object({
        target: NetReachSshTargetSchema,
        signIn: NetReachSignInSchema,
        path: z.string(),
      }),
      NetReachOfferResultSchema,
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
     * Write a new file from the body behind a peer-bytes ticket minted on THIS
     * node's host (D613). Refused `exists` when the path is taken.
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
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition

export type INetReachProvider = InferProvider<typeof netReachCapability>
