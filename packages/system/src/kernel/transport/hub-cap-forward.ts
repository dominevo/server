/**
 * `$hub-cap-fwd` — the hub-side Moleculer service that lets a REMOTE agent reach
 * a cap the hub routes (hub-in-process, a hub-local UDS child like `stream-broker`
 * / `settings-store`, or even another agent via the hub's resolver).
 *
 * It is the exact symmetric inverse of `$agent-cap-fwd` (hub→agent forward,
 * `agent-cap-dispatch-service.ts`): where the agent service fans a hub-dispatched
 * call into the agent's own UDS subtree, THIS service fans an agent-originated
 * call into the HUB's routing (`onUnownedCall`). Without it a forked addon on an
 * agent that calls `ctx.api.<hubCap>.<method>` falls to raw Moleculer service
 * discovery for `${cap}.*` — which does NOT exist, because hub-local addon
 * runners register NO Moleculer service (UDS-only) — and 30s-deadlines
 * (`trpc-links.ts` "discovery deadline exceeded"). See
 * docs/superpowers/2026-07-02-crossnode-hub-cap-forward-design.md.
 *
 * The `forward` handler simply invokes the hub's EXISTING `onUnownedCall`
 * handler (`createParentUnownedCallHandler`) — the same battle-tested path the
 * hub already uses to route its own forked children's unowned calls
 * (resolver-first: hub-in-process → hub-local-uds → remote; broker-fallback for
 * the hub's `$`-core services). So the agent gets the hub's full routing for
 * free, with no duplication. The one thing it adds is `forwardedFrom`, the node the
 * call came from: past this point the immediate caller is the hub.
 */

import type { ServiceSchema, Context } from 'moleculer'
import type { CapCallInput } from './child-cap-protocol.js'

/** The Moleculer service name the hub registers for agent→hub cap forwarding. */
export const HUB_CAP_FWD_SERVICE = '$hub-cap-fwd' as const

/** The Moleculer action (service.action) for hub cap forwarding. */
export const HUB_CAP_FWD_ACTION: string = `${HUB_CAP_FWD_SERVICE}.forward`

/**
 * Params envelope an agent sends to `$hub-cap-fwd.forward`. Mirrors
 * {@link CapCallInput} (the hub's onUnownedCall input): `capName` + `method` are
 * required; `args` passes through; `deviceId` / `nodeId` are optional routing
 * hints the hub's resolver honours.
 */
export interface HubCapForwardParams {
  readonly capName: string
  readonly method: string
  readonly args: unknown
  readonly deviceId?: number
  readonly nodeId?: string
  /**
   * Native-only routing hint (see `CapCallOutMessage.native`). An agent has no
   * native authority of its own, so a forked wrapper on an agent asking for a
   * per-device native forwards the question here. It MUST survive the envelope:
   * without it the hub resolves the cap NAME, i.e. the wrapper the caller is
   * trying to skip.
   */
  readonly native?: boolean
  /**
   * The ORIGINATING addon, stamped by the AGENT's `LocalChildRegistry` off the
   * child connection the call arrived on (D787) — the agent-side equivalent of
   * what the hub's own registry stamps for a hub-local child. The hub believes
   * it only from a node that joined the mesh (D802: challenge–response; in
   * `transition` an unauthenticated node is tolerated) and only when that
   * node's registered manifest hosts the runner ({@link HubCapForwardOptions}).
   * Absent → the call is anonymous, and an owner-checked cap refuses it.
   */
  readonly callerAddonId?: string
}

/**
 * Where a call the hub re-issues for another node came from. Only the `forward` handler builds it:
 * the envelope, the args and the request's `meta` are the sender's, and none of them is copied here.
 */
export interface ForwardOrigin {
  /** The node the transport says sent it. */
  readonly nodeId: string
  /** The addon that node named, believed or not; `null` when it named none. */
  readonly addonId: string | null
  readonly addonBelieved: boolean
}

/** The hub's `onUnownedCall` input. A child's call never carries `forwardedFrom`. */
export type ForwardedCapCallInput = CapCallInput & { readonly forwardedFrom?: ForwardOrigin }

/** The Moleculer `meta` key that carries a {@link ForwardOrigin} on the hub's own broker. */
export const FORWARDED_FROM_META = 'forwardedFrom'

/**
 * The {@link ForwardOrigin} in a request's `meta`, or `null`. Any node can write a `meta`, so whoever
 * reads this must first know that the immediate caller is the hub itself.
 */
export function readForwardOrigin(meta: unknown): ForwardOrigin | null {
  if (meta === null || typeof meta !== 'object') return null
  const stated: unknown = Reflect.get(meta, FORWARDED_FROM_META)
  if (stated === null || typeof stated !== 'object') return null
  const nodeId: unknown = Reflect.get(stated, 'nodeId')
  const addonId: unknown = Reflect.get(stated, 'addonId')
  if (typeof nodeId !== 'string' || nodeId.length === 0) return null
  return {
    nodeId,
    addonId: typeof addonId === 'string' ? addonId : null,
    addonBelieved: Reflect.get(stated, 'addonBelieved') === true,
  }
}

/** What a forwarded call asked, for whoever refuses it or reports a dropped stamp. */
export interface ForwardedCall {
  readonly capName: string
  readonly method: string
  readonly args: unknown
  /** The stamp the agent sent, not checked yet. */
  readonly claimedCaller?: string
}

/** How the hub decides whether an agent's caller stamp is believable. */
export interface HubCapForwardOptions {
  /**
   * Is `callerAddonId` (a runner id) actually running on `nodeId`, the agent
   * this request came from? A stamp that fails the check is DROPPED — the call
   * proceeds anonymous, it is not refused here. Omitted → stamps are trusted.
   * It may answer later: a hub that has not read its manifests yet cannot say no,
   * and a legitimate call that lost its stamp is refused for good by its owner check.
   */
  readonly isCallerOnNode?: (nodeId: string, callerAddonId: string) => boolean | Promise<boolean>
  /**
   * A call the hub serves to its own runners but not to another node: the error to answer with, or
   * `null`. It has to be asked HERE. `onUnownedCall` re-issues the call from the hub's broker, so
   * whatever serves it next sees the hub as the origin and cannot tell an agent sent it.
   */
  readonly refuseCall?: (
    capName: string,
    method: string,
    senderNodeId: string | null,
    call: ForwardedCall,
  ) => Error | null
  /**
   * Asked about a call that goes on WITHOUT a stamp, sent without one or dropped here: the error to
   * answer with, or `null`. A provider that reads a missing stamp as the operator would otherwise
   * give the dropped stamp more rights than the believed one.
   */
  readonly refuseUnstamped?: (
    capName: string,
    method: string,
    senderNodeId: string | null,
  ) => Error | null
  /**
   * Asked last, once the stamp has been judged: a call whose answer depends on WHICH addon of the
   * node makes it. The error to answer with, or `null`.
   */
  readonly refuseAddon?: (senderNodeId: string | null, call: ForwardedCall) => Error | null
  /** Told about a dropped stamp — a misrouted or lying runner deserves a line. */
  readonly onRejectedCaller?: (nodeId: string, callerAddonId: string, call: ForwardedCall) => void
}

/**
 * Drop a `caller` the forwarded args carry. `caller` is the USER identity the
 * hub's tRPC router injects for `caller: 'required'` methods
 * (`cap-router-builder.ts`), and providers trust it — `keychainAdmin.reveal`
 * reads `input.caller.userId`. A call that arrives over the mesh has no user
 * session behind it, so whatever `caller` it carries is forged (D802). The
 * args' `callerAddonId` is overwritten or stripped further down by
 * `stampCallerAddonId`; `caller` had no such guard.
 */
export function stripForwardedCaller(args: unknown): unknown {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return args
  if (!Object.prototype.hasOwnProperty.call(args, 'caller')) return args
  const rest: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(args)) {
    if (key !== 'caller') rest[key] = value
  }
  return rest
}

/** The one cap whose provider needs to know which NODE called it (planning#1168). */
export const NODE_STREAMS_CAP_NAME = 'node-streams'

/** The args key the hub stamps with the sending node for {@link NODE_STREAMS_CAP_NAME}. */
export const CALLER_NODE_ID_KEY = 'callerNodeId'

/**
 * The sending node is the transport's to state, never the caller's: whatever
 * `callerNodeId` the args carry is removed, and for `node-streams` the node the
 * request really arrived from is put in its place. The node-streams provider
 * authorises on it (an offer may only be opened from another node, and the
 * ticket is minted for THAT node), so an agent must not be able to name a
 * different one.
 */
export function stampCallerNodeId(capName: string, args: unknown, sender: string | null): unknown {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return args
  const rest: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(args)) {
    if (key !== CALLER_NODE_ID_KEY) rest[key] = value
  }
  if (capName === NODE_STREAMS_CAP_NAME && sender !== null) rest[CALLER_NODE_ID_KEY] = sender
  return rest
}

/**
 * Narrow Moleculer's loosely-typed `ctx.params` to {@link HubCapForwardParams}
 * without unsafe casts — mirrors `agent-cap-dispatch-service.ts:narrowParams`.
 */
function narrowParams(raw: unknown): HubCapForwardParams {
  if (raw === null || typeof raw !== 'object') {
    throw new Error(
      '$hub-cap-fwd.forward: invalid params — capName and method are required strings',
    )
  }
  const capName: unknown = Reflect.get(raw, 'capName')
  const method: unknown = Reflect.get(raw, 'method')
  if (typeof capName !== 'string' || typeof method !== 'string') {
    throw new Error(
      '$hub-cap-fwd.forward: invalid params — capName and method are required strings',
    )
  }
  const deviceId: unknown = Reflect.get(raw, 'deviceId')
  const nodeId: unknown = Reflect.get(raw, 'nodeId')
  const native: unknown = Reflect.get(raw, 'native')
  const callerAddonId: unknown = Reflect.get(raw, 'callerAddonId')
  return {
    capName,
    method,
    args: stripForwardedCaller(Reflect.get(raw, 'args')),
    deviceId: typeof deviceId === 'number' ? deviceId : undefined,
    nodeId: typeof nodeId === 'string' && nodeId.length > 0 ? nodeId : undefined,
    native: native === true ? true : undefined,
    callerAddonId:
      typeof callerAddonId === 'string' && callerAddonId.length > 0 ? callerAddonId : undefined,
  }
}

/**
 * Handler that routes an agent-originated cap call through the hub's own
 * unowned-call routing. Structurally the hub's `onUnownedCall`.
 */
export type HubUnownedCallHandler = (input: ForwardedCapCallInput) => Promise<unknown>

/**
 * Build the `$hub-cap-fwd` Moleculer `ServiceSchema`. The hub registers this on
 * its broker (only the hub registers it → an agent's `broker.call` for
 * `$hub-cap-fwd.forward` discovers it on the hub with no explicit nodeID pin).
 *
 * @param onUnownedCall  The hub's cap routing handler (from
 *                       `createParentUnownedCallHandler`). Reused verbatim so
 *                       forwarded calls route exactly like a hub-local child's.
 */
export function createHubCapForwardService(
  onUnownedCall: HubUnownedCallHandler,
  options: HubCapForwardOptions = {},
): ServiceSchema {
  return {
    name: HUB_CAP_FWD_SERVICE,
    actions: {
      forward: {
        handler: async (ctx: Context): Promise<unknown> => {
          const { capName, method, args, deviceId, nodeId, native, callerAddonId } = narrowParams(
            ctx.params,
          )
          const sender = typeof ctx.nodeID === 'string' ? ctx.nodeID : null
          const call: ForwardedCall = {
            capName,
            method,
            args,
            ...(callerAddonId !== undefined ? { claimedCaller: callerAddonId } : {}),
          }
          const refusal = options.refuseCall?.(capName, method, sender, call) ?? null
          if (refusal !== null) throw refusal
          let caller = callerAddonId
          if (
            caller !== undefined &&
            options.isCallerOnNode !== undefined &&
            (sender === null || !(await options.isCallerOnNode(sender, caller)))
          ) {
            options.onRejectedCaller?.(sender ?? '(unknown node)', caller, call)
            caller = undefined
          }
          if (caller === undefined) {
            const unstamped = options.refuseUnstamped?.(capName, method, sender) ?? null
            if (unstamped !== null) throw unstamped
          }
          const addonRefusal = options.refuseAddon?.(sender, call) ?? null
          if (addonRefusal !== null) throw addonRefusal
          const input: ForwardedCapCallInput = {
            capName,
            method,
            args: stampCallerNodeId(capName, args, sender),
            ...(deviceId !== undefined ? { deviceId } : {}),
            ...(nodeId !== undefined ? { nodeId } : {}),
            ...(native === true ? { native: true } : {}),
            ...(caller !== undefined ? { callerAddonId: caller } : {}),
            ...(sender !== null
              ? {
                  forwardedFrom: {
                    nodeId: sender,
                    addonId: callerAddonId ?? null,
                    addonBelieved: caller !== undefined,
                  },
                }
              : {}),
          }
          return onUnownedCall(input)
        },
      },
    },
  }
}
