/**
 * What a node answers to a dial instruction, and the per-process slot its
 * node-streams facility installs the handler in (planning#1168).
 *
 * Split from `node-streams-service.ts` because the forked addon-runner reaches
 * this module (through the dial router) and must not load `moleculer` (D28).
 */
import type { NodeStreamDialInstruction, NodeStreamRefusalCode } from '@dominevo/types'
import { NodeStreamRefusalCodeSchema } from '@dominevo/types/addon'
import { z } from 'zod'

export type NodeStreamDialOutcome =
  | { readonly status: 'dialling' }
  | { readonly status: 'refused'; readonly code: NodeStreamRefusalCode; readonly detail: string }

export const NodeStreamDialOutcomeSchema: z.ZodType<NodeStreamDialOutcome> = z.discriminatedUnion(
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
