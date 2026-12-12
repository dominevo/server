/**
 * Routing of a `$node-streams.dial` instruction to the addon that offered
 * (planning#1168).
 *
 * An offer lives in the PROCESS of the addon that made it (its facility). Each
 * facility registers its `acceptDial` here, keyed by addon id, in whichever
 * process it runs. The `$node-streams` service runs in the node's main process,
 * so its handler asks this router: an addon loaded in this process answers
 * directly; an addon in a forked runner is reached through the parent gateway
 * (`AddonCallTarget` `'node-streams'`), whose child-side dispatch reads the same
 * registry in the child.
 */
import type { NodeStreamDialInstruction } from '@dominevo/types'
import { NodeStreamDialInstructionSchema } from '@dominevo/types/addon'
import {
  type NodeStreamDialHandler,
  type NodeStreamDialOutcome,
  parseNodeStreamDialOutcome,
} from './node-stream-dial-outcome.js'

export type NodeStreamAcceptor = (
  instruction: NodeStreamDialInstruction,
) => Promise<NodeStreamDialOutcome>

interface AcceptorRegistry {
  readonly acceptors: Map<string, NodeStreamAcceptor>
}

const REGISTRY_SLOT = Symbol.for('dominevo.node-streams.acceptors')

function isRegistry(value: unknown): value is AcceptorRegistry {
  return (
    value !== null && typeof value === 'object' && Reflect.get(value, 'acceptors') instanceof Map
  )
}

function registry(): AcceptorRegistry {
  const existing: unknown = Reflect.get(globalThis, REGISTRY_SLOT)
  if (isRegistry(existing)) return existing
  const fresh: AcceptorRegistry = { acceptors: new Map() }
  Reflect.set(globalThis, REGISTRY_SLOT, fresh)
  return fresh
}

/** The facility of `addonId` in THIS process takes dial instructions here. Returns the unregister. */
export function registerNodeStreamAcceptor(
  addonId: string,
  acceptor: NodeStreamAcceptor,
): () => void {
  const { acceptors } = registry()
  acceptors.set(addonId, acceptor)
  return () => {
    if (acceptors.get(addonId) === acceptor) acceptors.delete(addonId)
  }
}

export function getNodeStreamAcceptor(addonId: string): NodeStreamAcceptor | null {
  return registry().acceptors.get(addonId) ?? null
}

/** Child side of the `'node-streams'` addon-call: hand the instruction to the addon's facility. */
export async function acceptNodeStreamDialInChild(
  addonId: string,
  args: unknown,
): Promise<NodeStreamDialOutcome> {
  const parsed = NodeStreamDialInstructionSchema.safeParse(args)
  if (!parsed.success) {
    return { status: 'refused', code: 'dial-failed', detail: 'the dial instruction is malformed' }
  }
  const instruction = parsed.data
  const acceptor = getNodeStreamAcceptor(addonId)
  if (acceptor === null) {
    return {
      status: 'refused',
      code: 'offer-unknown',
      detail: `addon ${addonId} is not offering node streams in this process`,
    }
  }
  return acceptor(instruction)
}

/**
 * The node's main-process handler for `$node-streams.dial`: an addon in this
 * process first, else `forward` (the parent gateway to a forked runner).
 * `forward` returns `null` when the addon is not a forked child of this node.
 */
export function createNodeStreamDialRouter(
  forward: (addonId: string, instruction: NodeStreamDialInstruction) => Promise<unknown> | null,
  lookup: (addonId: string) => NodeStreamAcceptor | null = getNodeStreamAcceptor,
): NodeStreamDialHandler {
  return async (instruction) => {
    const local = lookup(instruction.addonId)
    if (local !== null) return local(instruction)
    const forwarded = forward(instruction.addonId, instruction)
    if (forwarded === null) {
      return {
        status: 'refused',
        code: 'offer-unknown',
        detail: `addon ${instruction.addonId} is not running on this node`,
      }
    }
    try {
      return parseNodeStreamDialOutcome(await forwarded)
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      return {
        status: 'refused',
        code: 'dial-failed',
        detail: `the addon did not answer: ${reason}`,
      }
    }
  }
}
