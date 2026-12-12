import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import {
  NodeStreamOfferSchema,
  NodeStreamRefusalCodeSchema,
  NodeStreamTicketSchema,
} from '../interfaces/addon-node-streams.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * node-streams (planning#1168) — the hub's door for opening a duplex byte
 * session to an addon on ANOTHER node. Internal and hub-only: addons reach it
 * through `ctx.nodeStreams.open`, never directly.
 *
 * `open` takes an OFFER the peer addon published (D613's model: the node addon
 * offers from a cap method it already gates, the other end opens). The hub
 * checks the node is online, mints two one-use tickets, tells the offering node
 * to dial (`$node-streams.dial`, kernel Moleculer, hub as the only admitted
 * sender) and hands the opener its own ticket. Moleculer carries the ticket,
 * never a byte of the session.
 *
 * Who is calling: the transport stamps `callerAddonId` and `callerNodeId` into
 * the args of a call that crossed a process or a node, and a claim is stripped
 * or overwritten. Neither is in any input schema; a call with no stamp is
 * refused `caller-required`.
 *
 * `token` in the ticket is a bearer secret for one dial: it is never logged and
 * never put in a URL, and it is useless without the dialling node's mesh key
 * (the proof of possession the hub checks before it consumes the ticket).
 */

export const NodeStreamOpenInputSchema = z.object({
  offer: NodeStreamOfferSchema,
})
export type NodeStreamOpenInput = z.infer<typeof NodeStreamOpenInputSchema>

export const NodeStreamOpenReplySchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), ticket: NodeStreamTicketSchema }),
  z.object({
    status: z.literal('refused'),
    code: NodeStreamRefusalCodeSchema,
    detail: z.string(),
  }),
])
export type NodeStreamOpenReply = z.infer<typeof NodeStreamOpenReplySchema>

export const nodeStreamsCapability = {
  name: 'node-streams',
  scope: 'system',
  mode: 'singleton',
  internal: true,
  methods: {
    open: method(NodeStreamOpenInputSchema, NodeStreamOpenReplySchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.UI_PLUMBING },
} as const satisfies CapabilityDefinition

export type INodeStreamsProvider = InferProvider<typeof nodeStreamsCapability>
