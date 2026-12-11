/**
 * Unraid servers as instances of the generic `broker` capability (`brokerKind: 'unraid'`,
 * planning#966). One integration is one broker and `brokerId` is the integration id. Nothing here
 * opens a connection: every call goes through the instance's own manager and client, the ones
 * the devices use. The payload shapes and topic lists are declared in `@dominevo/types`
 * (`brokers/unraid.ts`).
 *
 *   - `getState({ key })`: `host` | `array` | `containers` | `vms` | `ups` | `notifications`,
 *     from the last poll snapshot (`unraid-broker-state.ts`). Unknown key or broker: `null`.
 *   - `publish({ target: { topic }, payload: { id } })`: the workload actions in
 *     `UNRAID_BROKER_ACTION_TOPICS`. Array start/stop and parity are not served.
 *   - `subscribe({ filter: { topic } })`: `host` | `containers` | `vms` | `array`. A change seen
 *     on a poll is one `broker.message` whose `key` is the topic and whose payload is the
 *     `getState` payload of that key. Nothing is sent at subscribe time: the consumer reads
 *     `getState` first.
 *   - `getBrokerConfig`: always `null`. A consumer never opens its own client.
 *
 * Freshness (D224). The broker owns no timer. A server is polled by:
 *   1. the core's state refresh (D1062), while the server has an adopted Host or UPS device:
 *      that registration is per DEVICE, and an integration with no device has none to make;
 *   2. `getState`: it answers from the snapshot it holds, never waiting, and when the last poll
 *      attempt is older than the connection's `pollIntervalMs` it starts one (serve and
 *      revalidate). Every payload carries `polledAt`;
 *   3. `publish`: after an action, and before refusing an id the snapshot does not list.
 * So a subscription is ticked on a schedule only by (1). On a server with NO adopted Host or UPS
 * device it reports what the polls of (2) and (3) see, and `subscribe` says so in one log line
 * (`reason: 'no-refresh-source'`). Closing that gap needs an integration-level member in the
 * core's refresh scheduler, which is keyed per device; a second timer here is not the answer.
 *
 * A call that cannot be served throws an {@link UnraidBrokerError} naming the reason.
 */
import { randomUUID } from 'node:crypto'
import {
  type BrokerSubscribeResultSchema,
  errMsg,
  type IBrokerProvider,
  type IScopedLogger,
  UNRAID_BROKER_ACTION_TOPICS,
  UnraidBrokerActionPayloadSchema,
  type UnraidBrokerActionTopic,
  UnraidBrokerActionTopicSchema,
  type UnraidBrokerPublishResult,
  type UnraidBrokerState,
  UnraidBrokerStateKeySchema,
  type UnraidBrokerWatchTopic,
  UnraidBrokerWatchTopicSchema,
} from '@dominevo/types'
import { z } from 'zod'
import {
  unraidBrokerChangeSignature,
  unraidBrokerState,
  type UnraidBrokerStateSource,
} from './unraid-broker-state.js'
import type { UnraidClientLike, UnraidSnapshot } from './unraid-client-contract.js'
import {
  deviceIdKnownMeta,
  deviceTagsOf,
  type UnraidIntegrationManager,
} from './unraid-integration-manager.js'
import type { UnraidNodeResolver } from './unraid-node-resolver.js'

/** Why the broker refused a call. */
export type UnraidBrokerRefusal =
  | 'unknown-broker'
  | 'not-connected'
  | 'unknown-topic'
  | 'bad-target'
  | 'bad-filter'
  | 'bad-payload'
  | 'unknown-id'
  | 'poll-failed'
  | 'action-failed'

/** A refused `publish` / `subscribe`: `reason` is the machine-readable cause, also in the message. */
export class UnraidBrokerError extends Error {
  readonly reason: UnraidBrokerRefusal
  readonly brokerId: string

  constructor(brokerId: string, operation: string, reason: UnraidBrokerRefusal, detail: string) {
    super(`unraid broker '${brokerId}': ${operation} refused (${reason}): ${detail}`)
    this.name = 'UnraidBrokerError'
    this.reason = reason
    this.brokerId = brokerId
  }
}

/** `publish.target` and `subscribe.filter`: the topic, validated against its own list after. */
const TopicEnvelopeSchema = z.object({ topic: z.string().min(1) })

/** What `subscribe` answers: the cap's own result shape. */
type UnraidBrokerSubscribeResult = z.infer<typeof BrokerSubscribeResultSchema>

/** One action: the ids it accepts (null: the list is unknown this poll) and the client call. */
interface UnraidBrokerAction {
  readonly knownIds: (snapshot: UnraidSnapshot) => readonly string[] | null
  readonly run: (client: UnraidClientLike, id: string) => Promise<void>
}

const containerIds = (snapshot: UnraidSnapshot): readonly string[] | null =>
  snapshot.dockers?.map((c) => c.id) ?? null
const vmIds = (snapshot: UnraidSnapshot): readonly string[] | null =>
  snapshot.vms?.map((vm) => vm.id) ?? null

const ACTIONS: Readonly<Record<UnraidBrokerActionTopic, UnraidBrokerAction>> = {
  'container.start': {
    knownIds: containerIds,
    run: (c, id) => c.docker.start(id),
  },
  'container.stop': {
    knownIds: containerIds,
    run: (c, id) => c.docker.stop(id),
  },
  'container.pause': {
    knownIds: containerIds,
    run: (c, id) => c.docker.pause(id),
  },
  'container.unpause': {
    knownIds: containerIds,
    run: (c, id) => c.docker.unpause(id),
  },
  'vm.start': { knownIds: vmIds, run: (c, id) => c.vms.start(id) },
  'vm.stop': { knownIds: vmIds, run: (c, id) => c.vms.stop(id) },
  'vm.pause': { knownIds: vmIds, run: (c, id) => c.vms.pause(id) },
  'vm.resume': { knownIds: vmIds, run: (c, id) => c.vms.resume(id) },
  'vm.forceStop': { knownIds: vmIds, run: (c, id) => c.vms.forceStop(id) },
  'vm.reboot': { knownIds: vmIds, run: (c, id) => c.vms.reboot(id) },
}

/** The data of one `broker.message` event. */
export interface UnraidBrokerMessage {
  readonly brokerId: string
  readonly subscriptionId: string
  /** The watched topic, which is also the `getState` key of the payload. */
  readonly key: UnraidBrokerWatchTopic
  readonly payload: UnraidBrokerState
}

export interface UnraidBrokerDeps {
  readonly logger: IScopedLogger
  /** The per-instance managers and their poll ticks. */
  readonly instances: Pick<UnraidNodeResolver, 'getManager' | 'onSnapshot' | 'hasRefreshSource'>
  /** Every instance the addon runs a client for, connected or not. */
  readonly listBrokerIds: () => readonly string[]
  /** Put one `broker.message` on the event bus. */
  readonly emit: (message: UnraidBrokerMessage) => void
}

interface UnraidBrokerSubscription {
  readonly brokerId: string
  readonly off: () => void
}

function sourceOf(manager: UnraidIntegrationManager): UnraidBrokerStateSource {
  return {
    name: manager.name,
    status: manager.status,
    error: manager.error,
    snapshot: manager.getSnapshot(),
    polledAt: manager.polledAt,
  }
}

export class UnraidBroker {
  readonly #deps: UnraidBrokerDeps
  readonly #subscriptions = new Map<string, UnraidBrokerSubscription>()

  constructor(deps: UnraidBrokerDeps) {
    this.#deps = deps
  }

  toProvider(): IBrokerProvider {
    return {
      getBrokerConfig: async () => null,
      publish: async ({ brokerId, target, payload }) => this.#publish(brokerId, target, payload),
      subscribe: async ({ brokerId, filter }) => this.#subscribe(brokerId, filter),
      unsubscribe: async ({ brokerId, subscriptionId }) => {
        this.#unsubscribe(brokerId, subscriptionId)
      },
      getState: async ({ brokerId, key }) => this.#getState(brokerId, key),
      getStatus: async () => {
        const ids = this.#deps.listBrokerIds()
        return {
          brokerCount: ids.length,
          connectedCount: ids.filter(
            (id) => this.#deps.instances.getManager(id)?.status === 'connected',
          ).length,
        }
      },
    }
  }

  /** Drop every subscription (addon shutdown). */
  dispose(): void {
    for (const subscription of this.#subscriptions.values()) subscription.off()
    this.#subscriptions.clear()
  }

  /** Drop the subscriptions of one server: its integration was deleted, nothing will tick them. */
  forget(brokerId: string): void {
    let dropped = 0
    for (const [subscriptionId, subscription] of this.#subscriptions) {
      if (subscription.brokerId !== brokerId) continue
      subscription.off()
      this.#subscriptions.delete(subscriptionId)
      dropped += 1
    }
    // A consumer stops hearing from this server: said at info. Nothing held: debug.
    const message = 'unraid broker: subscriptions of a deleted server dropped'
    const extras = {
      tags: deviceTagsOf(brokerId),
      meta: { brokerId, dropped, ...deviceIdKnownMeta(brokerId) },
    }
    if (dropped > 0) this.#deps.logger.info(message, extras)
    else this.#deps.logger.debug(message, extras)
  }

  #getState(brokerId: string, key: string): UnraidBrokerState | null {
    const manager = this.#deps.instances.getManager(brokerId)
    if (manager === null) {
      this.#logNoState(brokerId, key, 'unknown-broker')
      return null
    }
    const parsed = UnraidBrokerStateKeySchema.safeParse(key)
    if (!parsed.success) {
      this.#logNoState(brokerId, key, 'unknown-key')
      return null
    }
    // Answer from what is held, now; the refresh, if one is due, lands for the next read.
    const state = unraidBrokerState(parsed.data, sourceOf(manager))
    this.#revalidateIfStale(manager)
    if (state === null) this.#logNoState(brokerId, key, 'no-snapshot')
    return state
  }

  /**
   * Start a poll when the last attempt is older than the connection's poll interval. Never
   * awaited: the read that found the snapshot stale is not held for it. A server the core
   * already refreshes on that interval never gets here stale.
   */
  #revalidateIfStale(manager: UnraidIntegrationManager): void {
    // No client: nothing to read through. Reconnecting is the client registry's.
    if (manager.client === null) return
    const attemptedAt = manager.pollAttemptedAt
    const windowMs = manager.getConnection().pollIntervalMs
    if (attemptedAt !== null && Date.now() - attemptedAt < windowMs) return
    void manager.poll()
  }

  #logNoState(brokerId: string, key: string, reason: string): void {
    this.#deps.logger.debug('unraid broker: getState answered null', {
      tags: deviceTagsOf(brokerId),
      meta: { brokerId, key, reason, ...deviceIdKnownMeta(brokerId) },
    })
  }

  /** Log the refusal, then hand back the error to throw. */
  #refuse(
    brokerId: string,
    operation: string,
    reason: UnraidBrokerRefusal,
    detail: string,
  ): UnraidBrokerError {
    this.#deps.logger.warn(`unraid broker: ${operation} refused`, {
      tags: deviceTagsOf(brokerId),
      meta: { brokerId, reason, detail, ...deviceIdKnownMeta(brokerId) },
    })
    return new UnraidBrokerError(brokerId, operation, reason, detail)
  }

  #requireManager(brokerId: string, operation: string): UnraidIntegrationManager {
    const manager = this.#deps.instances.getManager(brokerId)
    if (manager === null) {
      throw this.#refuse(brokerId, operation, 'unknown-broker', 'no Unraid server has this id')
    }
    return manager
  }

  /**
   * Whether the server lists `id` for the action. `null`: the list could not be read, so it
   * cannot vouch for the id and the server decides.
   */
  #lists(
    manager: UnraidIntegrationManager,
    action: UnraidBrokerAction,
    id: string,
  ): boolean | null {
    const snapshot = manager.getSnapshot()
    if (snapshot === null) return null
    const known = action.knownIds(snapshot)
    return known === null ? null : known.includes(id)
  }

  async #publish(
    brokerId: string,
    target: Record<string, unknown>,
    payload: unknown,
  ): Promise<UnraidBrokerPublishResult> {
    const manager = this.#requireManager(brokerId, 'publish')
    const envelope = TopicEnvelopeSchema.safeParse(target)
    if (!envelope.success) {
      throw this.#refuse(brokerId, 'publish', 'bad-target', 'target must be { topic: string }')
    }
    const topic = UnraidBrokerActionTopicSchema.safeParse(envelope.data.topic)
    if (!topic.success) {
      throw this.#refuse(
        brokerId,
        'publish',
        'unknown-topic',
        `topic '${envelope.data.topic}' is not one of ${UNRAID_BROKER_ACTION_TOPICS.join(', ')}`,
      )
    }
    const body = UnraidBrokerActionPayloadSchema.safeParse(payload)
    if (!body.success) {
      throw this.#refuse(
        brokerId,
        'publish',
        'bad-payload',
        `topic '${topic.data}' takes the payload { id: string }`,
      )
    }
    const notConnected = (): UnraidBrokerError =>
      this.#refuse(brokerId, 'publish', 'not-connected', 'the server is not connected')
    if (manager.client === null || manager.getSnapshot() === null) throw notConnected()
    const action = ACTIONS[topic.data]
    const id = body.data.id
    // The snapshot may predate the container or VM (created, or re-created under a new id,
    // since the last poll): one fresh read before the id is refused.
    if (this.#lists(manager, action, id) === false) {
      await manager.pollFresh()
      // Stopped while the re-read was out: there is no server to ask.
      if (manager.client === null || manager.getSnapshot() === null) throw notConnected()
      // The re-read did not answer: the list in hand is the old one and cannot say the id is
      // unknown.
      if (manager.status !== 'connected') {
        throw this.#refuse(
          brokerId,
          'publish',
          'poll-failed',
          `'${id}' is not in the last list and the server did not answer the re-read: ${manager.error ?? 'no error recorded'}`,
        )
      }
      if (this.#lists(manager, action, id) === false) {
        throw this.#refuse(
          brokerId,
          'publish',
          'unknown-id',
          `'${id}' is not listed by the server for '${topic.data}'`,
        )
      }
    }
    const client = manager.client
    if (client === null) throw notConnected()
    try {
      await action.run(client, id)
    } catch (err) {
      throw this.#refuse(
        brokerId,
        'publish',
        'action-failed',
        `'${topic.data}' on '${id}' failed: ${errMsg(err)}`,
      )
    }
    this.#deps.logger.info('unraid broker: action sent', {
      tags: deviceTagsOf(brokerId),
      meta: { brokerId, topic: topic.data, id, ...deviceIdKnownMeta(brokerId) },
    })
    await manager.pollFresh()
    return { topic: topic.data, id }
  }

  #subscribe(brokerId: string, filter: Record<string, unknown>): UnraidBrokerSubscribeResult {
    const manager = this.#requireManager(brokerId, 'subscribe')
    const envelope = TopicEnvelopeSchema.safeParse(filter)
    if (!envelope.success) {
      throw this.#refuse(brokerId, 'subscribe', 'bad-filter', 'filter must be { topic: string }')
    }
    const parsed = UnraidBrokerWatchTopicSchema.safeParse(envelope.data.topic)
    if (!parsed.success) {
      throw this.#refuse(
        brokerId,
        'subscribe',
        'unknown-topic',
        `topic '${envelope.data.topic}' is not one of ${UnraidBrokerWatchTopicSchema.options.join(', ')}`,
      )
    }
    const topic = parsed.data
    const subscriptionId = randomUUID()
    // What the consumer could read when it subscribed; null: nothing (no snapshot).
    let last = unraidBrokerChangeSignature(topic, sourceOf(manager))
    const off = this.#deps.instances.onSnapshot(brokerId, () => {
      // The manager is replaced on a settings change: always the one published now.
      const current = this.#deps.instances.getManager(brokerId)
      if (current === null) {
        this.#deps.logger.debug('unraid broker: tick with no manager, nothing compared', {
          tags: deviceTagsOf(brokerId),
          meta: { brokerId, subscriptionId, topic, ...deviceIdKnownMeta(brokerId) },
        })
        return
      }
      const source = sourceOf(current)
      const signature = unraidBrokerChangeSignature(topic, source)
      // No snapshot (disconnected) is unknown, not a change: what was last reported stands.
      // `host` is the topic that reports the disconnect.
      if (signature === null || signature === last) return
      last = signature
      const payload = unraidBrokerState(topic, source)
      if (payload === null) return
      this.#deps.emit({ brokerId, subscriptionId, key: topic, payload })
    })
    this.#subscriptions.set(subscriptionId, { brokerId, off })
    // Accepted, yet nothing ticks it on a schedule (D391): it reports only what a `getState`
    // revalidation or a `publish` polls.
    if (!this.#deps.instances.hasRefreshSource(brokerId)) {
      this.#deps.logger.info(
        'unraid broker: subscription accepted on a server nothing polls on a schedule',
        {
          tags: deviceTagsOf(brokerId),
          meta: {
            brokerId,
            subscriptionId,
            topic,
            reason: 'no-refresh-source',
            ...deviceIdKnownMeta(brokerId),
          },
        },
      )
    }
    return { subscriptionId }
  }

  #unsubscribe(brokerId: string, subscriptionId: string): void {
    const subscription = this.#subscriptions.get(subscriptionId)
    if (subscription === undefined || subscription.brokerId !== brokerId) {
      this.#deps.logger.debug('unraid broker: unsubscribe of an unknown subscription', {
        tags: deviceTagsOf(brokerId),
        meta: { brokerId, subscriptionId, ...deviceIdKnownMeta(brokerId) },
      })
      return
    }
    subscription.off()
    this.#subscriptions.delete(subscriptionId)
  }
}
