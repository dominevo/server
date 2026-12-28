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
  materialiseAnswer,
  nextAnswerOrder,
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

/** The device tag of a log line, present once the node is adopted. */
function deviceTags(deviceId: number | null): { deviceId?: number } {
  return deviceId === null ? {} : { deviceId }
}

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
  deviceId: number | null,
): Promise<void> {
  const setStateOf = peer['setStateOf']
  if (typeof setStateOf !== 'function') return
  try {
    await Promise.resolve(Reflect.apply(setStateOf, peer, ['network', { autoSubscribe: false }]))
  } catch (err: unknown) {
    logger?.warn('Matter: could not turn off the library auto-subscribe', {
      tags: { addonId: 'matter-broker', ...deviceTags(deviceId) },
      meta: { nodeId, error: errMsg(err) },
    })
  }
}

/**
 * Actively dial a peer: the library `Peer.connect` runs operational discovery
 * and a CASE handshake to the last known address. Resolves true only when a dial
 * ran or was joined; false names, through `skipped`, the lookup that failed.
 *
 * Never `kick`: it restarts matter.js's own handshake, and a new CASE session per
 * attempt is what keeps a battery lock deaf (planning#793). One dial per peer is in
 * flight; a second caller joins it (`joined` is called) and waits under its own signal.
 */
export async function dialPeer(
  peer: Record<string, unknown>,
  signal: AbortSignal,
  skipped: (reason: string) => void,
  joined: () => void = () => undefined,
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
  const running = dialsInFlight.get(protocolPeer)
  if (running !== undefined) {
    joined()
    await raceAbort(running, signal)
    return true
  }
  // Without `kick`, matter.js subtracts the time the peer has been offline from the
  // timeout, so a peer offline for over 90 s would abort at once without dialling.
  // Adding that time back leaves the full per-attempt budget, with no kick.
  const timeOffline = protocolPeer['timeOffline']
  const offlineMs = typeof timeOffline === 'number' && timeOffline > 0 ? timeOffline : 0
  const dial = Promise.resolve(
    Reflect.apply(connect, protocolPeer, [
      { abort: signal, connectionTimeout: SUBSCRIBE_ATTEMPT_TIMEOUT_MS + offlineMs },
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

/** Wait for `work`, but give up with the signal's reason when `signal` aborts first. */
function raceAbort(work: Promise<unknown>, signal: AbortSignal): Promise<unknown> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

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
  const order = nextAnswerOrder()
  const reports = await readAllPeerAttributes(peer, nodeId, handlers.onRefused)
  for (const report of reports) handlers.onReport(report, order)
  handlers.onAnswered?.(nodeId, order)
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
  resolveDeviceId: () => number | null = () => null,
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
    connect: (signal, skipped) =>
      dialPeer(peer, signal, skipped, () => {
        logger?.debug('Matter: dial already in flight, joining it', {
          tags: deviceTags(resolveDeviceId()),
          meta: { nodeId },
        })
      }),
    refresh: (handlers) => refreshPeer(peer, nodeId, handlers),
    subscribe: async (handlers) => {
      await disableAutoSubscribe(peer, nodeId, logger, resolveDeviceId())
      // `Subscribe()` builds the `attributeRequests` / `eventRequests` lists the
      // library counts; the raw `attributes` / `events` options are not read.
      let result: unknown = null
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
          // Asked before anything is awaited: the subscription is established right after.
          const pushed = isEstablished(result)
          const order = nextAnswerOrder()
          const origin = pushed ? {} : { origin: 'read' as const }
          // The result is a one-shot stream: read it once, split by kind.
          const records = await materialiseAnswer(nodeId, update, handlers.onRefused)
          const reports = await collectAttributeReports(nodeId, records)
          const events = await collectEventReports(nodeId, records)
          // Events first: a LockOperation says WHO, the LockState it caused follows, so a
          // reader reacting to the state change already finds the operation (planning#1234).
          for (const event of events) handlers.onEvent({ ...event, ...origin })
          for (const report of reports) handlers.onReport({ ...report, ...origin }, order)
          // A stream that broke off has thrown above: here the answer is complete.
          if (!pushed) handlers.onAnswered?.(nodeId, order)
        },
      }
      result = await Promise.resolve(Reflect.apply(subscribe, interaction, [request]))
      return subscriptionFrom(result)
    },
  }
}

/**
 * True while the node pushes changes on an established subscription. The library re-opens a
 * sustained subscription by itself and hands its priming report (every value the node holds)
 * to the same `updated` callback; its `active` flag is what tells the two apart. A result
 * without the flag is a plain subscription: established once `subscribe` returned it.
 */
function isEstablished(result: unknown): boolean {
  if (!isRecord(result)) return false
  const active = result['active']
  return isRecord(active) ? active['value'] === true : true
}

/** Re-export so the controller can forward a single report type. */
export type { MatterAttributeReport }
