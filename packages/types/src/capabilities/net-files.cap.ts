import { z } from 'zod'
import { PeerBytesTicketSchema } from '../interfaces/addon-peer-bytes.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { NetHostSystemSchema, NetShareKindSchema, NetShareProtocolSchema } from './net-hosts.cap.js'
import { NetFileEntrySchema, NetSshHostKeySchema } from './net-reach.cap.js'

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
      'unreachable',
      'sign-in-failed',
      'not-found',
      'not-a-file',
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
        kind: NetShareKindSchema,
        name: z.string(),
        label: z.string().nullable(),
        readOnly: z.boolean(),
        /** `false`: the share kind cannot be browsed yet. */
        browsable: z.boolean(),
      }),
    )
    .readonly(),
})
export type NetBrowsableHost = z.infer<typeof NetBrowsableHostSchema>

/** The feature a person needs to browse (D1130); writing is admin only. */
export const NET_TOOLS_BROWSE_FEATURE = 'net-tools.browse'

export const netFilesCapability = {
  name: 'net-files',
  scope: 'system',
  mode: 'singleton',
  features: [
    {
      id: NET_TOOLS_BROWSE_FEATURE,
      app: 'viewer',
      label: { key: 'feature.net-tools.browse', fallback: 'Network files' },
      description: {
        key: 'feature.net-tools.browse.description',
        fallback: 'See the network hosts and browse and download the files on their shares.',
      },
      defaultRoles: ['admin', 'viewer'],
    },
  ],
  methods: {
    /** The hosts and shares a person may browse — a reduced view of the registry. */
    listBrowsable: method(z.object({}), z.array(NetBrowsableHostSchema).readonly(), {
      kind: 'query',
      role: { feature: NET_TOOLS_BROWSE_FEATURE },
    }),
    /** The protocols a share backend serves on this hub, so a form offers only those. */
    listProtocols: method(z.object({}), z.array(NetShareProtocolSchema).readonly(), {
      kind: 'query',
      role: { feature: NET_TOOLS_BROWSE_FEATURE },
    }),
    /** List one folder of a share. A mutation: it opens a connection. */
    list: method(ShareAddress, NetFilesListResultSchema, {
      kind: 'mutation',
      role: { feature: NET_TOOLS_BROWSE_FEATURE },
    }),
    /** Offer one file's bytes as a one-shot ticket (addon to addon; a browser downloads through the data plane). */
    offerFile: method(ShareAddress, NetFilesOfferResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Rename an entry, or move it inside its share. Never overwrites. Admin only. */
    rename: method(ShareMove, NetFilesDoneResultSchema, { kind: 'mutation', auth: 'admin' }),
    /** Delete one file or one empty folder. Admin only. */
    remove: method(ShareAddress, NetFilesDoneResultSchema, { kind: 'mutation', auth: 'admin' }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition

export type INetFilesProvider = InferProvider<typeof netFilesCapability>
