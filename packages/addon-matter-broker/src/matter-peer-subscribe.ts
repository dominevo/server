/**
 * Adapt a matter.js client node to {@link MatterSubscribablePeer}. The only
 * file besides the controller that talks to `interaction.subscribe`.
 *
 * matter.js also auto-subscribes a wildcard on commission. We turn that off
 * for the peer and own one sustained subscription, so a reconnect has a single
 * resubscribe path. `keepSubscriptions: false` drops the library's leftover
 * subscription when ours is established.
 */

import { Seconds } from '@matter/general'
import { PeerSet, Subscribe } from '@matter/protocol'
import { errMsg, type IScopedLogger } from '@dominevo/types'
import type { MatterAttributeReport } from './matter-controller.js'
import { readAllPeerAttributes } from './matter-peer-read.js'
import {
  collectAttributeReports,
  collectEventReports,
  materialiseUpdate,
  type MatterPeerSubscription,
  type MatterSubscribablePeer,
  type MatterSubscriptionHandlers,
  SUBSCRIBE_ATTEMPT_TIMEOUT_MS,
} from './matter-subscription.js'

/**
 * Report floor and ceiling. A battery lock cannot keep a one-minute report ceiling: it
 * misses liveness, our supervisor redials, and every redial burns one of its few CASE
 * sessions until it ignores us for an hour (planning#793). Ten minutes is what other
 * controllers use for such nodes.
 */
export const SUBSCRIPTION_MIN_INTERVAL_S = 0
export const SUBSCRIPTION_MAX_INTERVAL_S = 600

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function peerOnline(peer: Record<string, unknown>): boolean {
  const lifecycle = peer['lifecycle']
  if (!isRecord(lifecycle)) return false
  return lifecycle['isOnline'] === true
}

function listenLifecycle(
  peer: Record<string, unknown>,
  event: 'online' | 'offline',
  handler: () => void,
): () => void {
  const lifecycle = peer['lifecycle']
  if (!isRecord(lifecycle)) return () => undefined
  const observable = lifecycle[event]
  if (!isRecord(observable)) return () => undefined
  const on = observable['on']
  const off = observable['off']
  if (typeof on !== 'function' || typeof off !== 'function') return () => undefined
  Reflect.apply(on, observable, [handler])
  return () => {
    Reflect.apply(off, observable, [handler])
  }
}

/**
 * Stop matter.js's own wildcard subscription so this addon owns the session.
 * `stateOf` is a read-only view (writing it throws ReadOnlyError); the writable
 * path is `setStateOf`, a transaction on the behavior. A failure is logged and
 * never aborts the subscribe: our own sustained subscription must still run.
 */
async function disableAutoSubscribe(
  peer: Record<string, unknown>,
  nodeId: string,
  logger: IScopedLogger | undefined,
): Promise<void> {
  const setStateOf = peer['setStateOf']
  if (typeof setStateOf !== 'function') return
  try {
    await Promise.resolve(Reflect.apply(setStateOf, peer, ['network', { autoSubscribe: false }]))
  } catch (err: unknown) {
    logger?.warn('Matter: could not turn off the library auto-subscribe', {
      tags: { addonId: 'matter-broker' },
      meta: { nodeId, error: errMsg(err) },
    })
  }
}

/**
 * Actively dial a peer: the library `Peer.connect` runs operational discovery
 * and a CASE handshake to the last known address, and `kick` restarts a
 * stalled handshake first. Resolves true only when `connect` actually ran;
 * false names, through `skipped`, the lookup that failed.
 */
export async function dialPeer(
  peer: Record<string, unknown>,
  signal: AbortSignal,
  skipped: (reason: string) => void,
): Promise<boolean> {
  const env = peer['env']
  const getEnv = isRecord(env) ? env['get'] : undefined
  const state = peer['state']
  const commissioning = isRecord(state) ? state['commissioning'] : undefined
  const address = isRecord(commissioning) ? commissioning['peerAddress'] : undefined
  if (typeof getEnv !== 'function') return refuse(skipped, 'node has no environment')
  if (address === undefined) return refuse(skipped, 'node has no peer address')
  const peers: unknown = Reflect.apply(getEnv, env, [PeerSet])
  const lookup = isRecord(peers) ? peers['get'] : undefined
  if (typeof lookup !== 'function') return refuse(skipped, 'no PeerSet')
  const protocolPeer: unknown = Reflect.apply(lookup, peers, [address])
  if (!isRecord(protocolPeer)) return refuse(skipped, 'PeerSet has no such peer')
  const connect = protocolPeer['connect']
  if (typeof connect !== 'function') return refuse(skipped, 'peer has no connect')
  // One dial in flight per peer: a second attempt joins it and never kicks (tears down) the
  // handshake that is in progress; a new CASE session per attempt is what keeps a lock deaf.
  const running = dialsInFlight.get(protocolPeer)
  if (running !== undefined) {
    await running
    return true
  }
  const kick = protocolPeer['kick']
  if (typeof kick === 'function') Reflect.apply(kick, protocolPeer, [])
  // `kick` + an explicit timeout: without `kick` matter.js subtracts the time the
  // peer has been offline from the timeout, so a peer offline for over 90 s aborts
  // at once ("Operation aborted") without ever dialling.
  const dial = Promise.resolve(
    Reflect.apply(connect, protocolPeer, [
      {
        abort: signal,
        kick: true,
        connectionTimeout: SUBSCRIBE_ATTEMPT_TIMEOUT_MS,
      },
    ]),
  )
  dialsInFlight.set(protocolPeer, dial)
  try {
    await dial
  } finally {
    dialsInFlight.delete(protocolPeer)
  }
  return true
}

/** The dial running against a protocol peer, if any. */
const dialsInFlight = new WeakMap<object, Promise<unknown>>()

function refuse(skipped: (reason: string) => void, reason: string): false {
  skipped(reason)
  return false
}

/** One wildcard read of the node, reported like a subscription update. */
export async function refreshPeer(
  peer: Record<string, unknown>,
  nodeId: string,
  handlers: MatterSubscriptionHandlers,
): Promise<void> {
  const reports = await readAllPeerAttributes(peer, nodeId)
  for (const report of reports) handlers.onReport(report)
}

function subscriptionFrom(result: unknown): MatterPeerSubscription {
  return {
    close: async () => {
      if (!isRecord(result)) return
      const fn = result['close']
      if (typeof fn !== 'function') return
      await Promise.resolve(Reflect.apply(fn, result, []))
    },
  }
}

/**
 * Build a subscribable view of a commissioned peer, or null when the peer has
 * no `interaction.subscribe` (nothing to attach — the caller logs that).
 */
export function subscribableFromPeer(
  peer: unknown,
  nodeId: string,
  logger?: IScopedLogger,
  structureKnown = false,
): MatterSubscribablePeer | null {
  if (!isRecord(peer)) return null
  const interaction = peer['interaction']
  if (!isRecord(interaction) || typeof interaction['subscribe'] !== 'function') return null
  const subscribe = interaction['subscribe']
  return {
    nodeId,
    online: () => peerOnline(peer),
    onOnline: (handler) => listenLifecycle(peer, 'online', handler),
    onOffline: (handler) => listenLifecycle(peer, 'offline', handler),
    connect: (signal, skipped) => dialPeer(peer, signal, skipped),
    refresh: (handlers) => refreshPeer(peer, nodeId, handlers),
    subscribe: async (handlers) => {
      await disableAutoSubscribe(peer, nodeId, logger)
      // `Subscribe()` builds the `attributeRequests` / `eventRequests` lists the
      // library counts; the raw `attributes` / `events` options are not read.
      const request = {
        ...Subscribe({
          attributes: [{}],
          events: [{}],
          keepSubscriptions: false,
          fabricFilter: true,
          minIntervalFloor: Seconds(SUBSCRIPTION_MIN_INTERVAL_S),
          maxIntervalCeiling: Seconds(SUBSCRIPTION_MAX_INTERVAL_S),
        }),
        sustain: true,
        // The subscription's priming report carries every value; a full read first is the
        // interview, needed only while the node's structure is not persisted yet.
        bootstrapWithRead: !structureKnown,
        updated: async (update: unknown) => {
          // The result is a one-shot stream: read it once, split by kind.
          const records = await materialiseUpdate(update)
          const reports = await collectAttributeReports(nodeId, records)
          for (const report of reports) handlers.onReport(report)
          const events = await collectEventReports(nodeId, records)
          for (const event of events) handlers.onEvent(event)
        },
      }
      const result: unknown = await Promise.resolve(
        Reflect.apply(subscribe, interaction, [request]),
      )
      return subscriptionFrom(result)
    },
  }
}

/** Re-export so the controller can forward a single report type. */
export type { MatterAttributeReport }
