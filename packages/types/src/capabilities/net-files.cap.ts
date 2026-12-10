import { z } from 'zod'
import { PeerBytesTicketSchema } from '../interfaces/addon-peer-bytes.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { NetFileEntrySchema, NetSshHostKeySchema } from './net-reach.cap.js'

/**
 * `net-files` — browsing a share of a Net tools host (planning#966, D1155).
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

export const netFilesCapability = {
  name: 'net-files',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** List one folder of a share. A mutation: it opens a connection. */
    list: method(ShareAddress, NetFilesListResultSchema, { kind: 'mutation' }),
    /** Offer one file's bytes as a one-shot ticket. Admin-role for now, like `list`: the viewer's read access is a feature that lands with the page. */
    offerFile: method(ShareAddress, NetFilesOfferResultSchema, {
      kind: 'mutation',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition

export type INetFilesProvider = InferProvider<typeof netFilesCapability>
