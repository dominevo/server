/**
 * `$node-streams` — the kernel Moleculer service every node runs so the hub can
 * tell it to dial (planning#1168). Moleculer carries ONLY the one-shot ticket;
 * no session byte ever travels on it.
 *
 * One action, `dial`: the hub hands the offering node a {@link NodeStreamDialInstruction}.
 * The sender gate is the whole point: only the hub may instruct a node to open a
 * connection, so an agent that learns another node's ticket cannot make a third
 * node dial for it. The mesh gate already admits only the certified hub on an
 * agent; this check is the same rule stated at the handler, so the hub's own
 * service refuses an agent's call too.
 */
import { Errors, type Context, type ServiceSchema } from 'moleculer'
import {
  NodeStreamDialInstructionSchema,
  NodeStreamRefusalCodeSchema,
  type IScopedLogger,
  type NodeStreamDialInstruction,
  type NodeStreamRefusalCode,
} from '@dominevo/types'
import { z } from 'zod'

export const NODE_STREAMS_SERVICE = '$node-streams'
export const NODE_STREAMS_DIAL_ACTION: string = `${NODE_STREAMS_SERVICE}.dial`
/** The mesh node id of the hub. */
export const NODE_STREAMS_HUB_NODE_ID = 'hub'
export const NODE_STREAMS_FORBIDDEN_TYPE = 'NODE_STREAMS_FORBIDDEN'

export type NodeStreamDialOutcome =
  | { readonly status: 'dialling' }
  | { readonly status: 'refused'; readonly code: NodeStreamRefusalCode; readonly detail: string }

const NodeStreamDialOutcomeSchema: z.ZodType<NodeStreamDialOutcome> = z.discriminatedUnion(
  'status',
  [
    z.object({ status: z.literal('dialling') }),
    z.object({
      status: z.literal('refused'),
      code: NodeStreamRefusalCodeSchema,
      detail: z.string(),
    }),
  ],
)

/** Parse what a node answered to a dial instruction; nonsense is a named refusal, not a throw. */
export function parseNodeStreamDialOutcome(raw: unknown): NodeStreamDialOutcome {
  const parsed = NodeStreamDialOutcomeSchema.safeParse(raw)
  return parsed.success ? parsed.data : refusedOutcome('dial-failed', 'the node answered nonsense')
}

function refusedOutcome(code: NodeStreamRefusalCode, detail: string): NodeStreamDialOutcome {
  return { status: 'refused', code, detail }
}

/** What this node does with an instruction to dial: the node-streams facility (task 1.5). */
export type NodeStreamDialHandler = (
  instruction: NodeStreamDialInstruction,
) => Promise<NodeStreamDialOutcome>

const DIAL_HANDLER_SLOT = Symbol.for('dominevo.node-streams.dial-handler')

/**
 * The node-streams facility of THIS process installs its handler here when it
 * starts (and `null` when it stops); the service reads it per call. A slot, so
 * the service can be registered at boot, before the facility exists.
 */
export function setNodeStreamDialHandler(handler: NodeStreamDialHandler | null): void {
  if (handler === null) Reflect.deleteProperty(globalThis, DIAL_HANDLER_SLOT)
  else Reflect.set(globalThis, DIAL_HANDLER_SLOT, { handle: handler })
}

function isHandlerHolder(value: unknown): value is { readonly handle: NodeStreamDialHandler } {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof Reflect.get(value, 'handle') === 'function'
  )
}

export function getNodeStreamDialHandler(): NodeStreamDialHandler | null {
  const value: unknown = Reflect.get(globalThis, DIAL_HANDLER_SLOT)
  return isHandlerHolder(value) ? value.handle : null
}

export interface NodeStreamsServiceOptions {
  readonly logger: IScopedLogger
  /** The node id the hub registers under. */
  readonly hubNodeId?: string
  /** Where the handler is read from, per call. Defaults to the process slot. */
  readonly getDialHandler?: () => NodeStreamDialHandler | null
}

function refused(code: NodeStreamRefusalCode, detail: string): NodeStreamDialOutcome {
  return { status: 'refused', code, detail }
}

export function createNodeStreamsService(options: NodeStreamsServiceOptions): ServiceSchema {
  const hubNodeId = options.hubNodeId ?? NODE_STREAMS_HUB_NODE_ID
  return {
    name: NODE_STREAMS_SERVICE,
    actions: {
      dial: {
        handler: async (ctx: Context): Promise<NodeStreamDialOutcome> => {
          const sender = typeof ctx.nodeID === 'string' ? ctx.nodeID : ''
          if (sender !== hubNodeId) {
            options.logger.warn('node stream dial refused: the sender is not the hub', {
              tags: { nodeId: sender },
            })
            throw new Errors.MoleculerError(
              `${NODE_STREAMS_DIAL_ACTION}: only the hub may instruct a dial`,
              403,
              NODE_STREAMS_FORBIDDEN_TYPE,
            )
          }
          const parsed = NodeStreamDialInstructionSchema.safeParse(ctx.params)
          if (!parsed.success) {
            return refused('dial-failed', 'the dial instruction is malformed')
          }
          const handler = (options.getDialHandler ?? getNodeStreamDialHandler)()
          if (handler === null) {
            return refused('offer-unknown', 'this node is not offering node streams')
          }
          return handler(parsed.data)
        },
      },
    },
  }
}

/** The part of a broker that dispatches a dial. */
export interface NodeStreamDialBroker {
  call(action: string, params: unknown, opts: { nodeID: string; timeout: number }): Promise<unknown>
}

const DIAL_DISPATCH_TIMEOUT_MS = 5_000

function isServiceMissing(cause: unknown): boolean {
  if (!(cause instanceof Error)) return false
  const type: unknown = Reflect.get(cause, 'type')
  return type === 'SERVICE_NOT_FOUND' || type === 'SERVICE_NOT_AVAILABLE'
}

/**
 * Tell `nodeId` to dial. A node that predates the facility has no
 * `$node-streams` service: that is `node-unsupported`, not a failure.
 */
export async function dispatchNodeStreamDial(
  broker: NodeStreamDialBroker,
  nodeId: string,
  instruction: NodeStreamDialInstruction,
): Promise<NodeStreamDialOutcome> {
  let raw: unknown
  try {
    raw = await broker.call(NODE_STREAMS_DIAL_ACTION, instruction, {
      nodeID: nodeId,
      timeout: DIAL_DISPATCH_TIMEOUT_MS,
    })
  } catch (cause) {
    if (isServiceMissing(cause)) {
      return refused('node-unsupported', `node ${nodeId} does not offer node streams`)
    }
    const detail = cause instanceof Error ? cause.message : String(cause)
    return refused('dial-failed', `node ${nodeId} did not take the dial: ${detail}`)
  }
  const parsed = NodeStreamDialOutcomeSchema.safeParse(raw)
  return parsed.success ? parsed.data : refused('dial-failed', `node ${nodeId} answered nonsense`)
}
