/**
 * Unraid servers as instances of the generic `broker` capability (`brokerKind: 'unraid'`,
 * planning#966). One integration is one broker and `brokerId` is the integration id. Nothing here
 * opens a connection: every call goes through the instance's own manager and client, the ones
 * the devices use.
 *
 *   - `getState({ key })`: `host` | `array` | `containers` | `vms` | `ups` | `notifications`,
 *     from the last poll snapshot (`unraid-broker-state.ts`). Unknown key or broker: `null`.
 *   - `publish({ target: { topic }, payload: { id } })`: the workload actions in
 *     {@link UNRAID_BROKER_ACTION_TOPICS}. Array start/stop and parity are not served.
 *   - `subscribe({ filter: { topic } })`: `containers` | `vms` | `array`. A change seen on a poll
 *     tick is one `broker.message` whose `key` is the topic and whose payload is the `getState`
 *     payload of that key. No poll loop of its own: the ticks are the core's state refresh
 *     (D1062) and the re-poll after an action. Nothing is sent at subscribe time: the consumer
 *     reads `getState` first.
 *   - `getBrokerConfig`: always `null`. A consumer never opens its own client.
 *
 * A call that cannot be served throws an {@link UnraidBrokerError} naming the reason.
 */
import { randomUUID } from 'node:crypto'
import type { IBrokerProvider, IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import {
  unraidBrokerChangeSignature,
  unraidBrokerState,
  UnraidBrokerStateKeySchema,
  type UnraidBrokerState,
  type UnraidBrokerStateSource,
  type UnraidBrokerWatchTopic,
  UnraidBrokerWatchTopicSchema,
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

/** The topics `publish` serves. */
export const UnraidBrokerActionTopicSchema = z.enum([
  'container.start',
  'container.stop',
  'container.pause',
  'container.unpause',
  'vm.start',
  'vm.stop',
  'vm.pause',
  'vm.resume',
  'vm.forceStop',
  'vm.reboot',
])
export type UnraidBrokerActionTopic = z.infer<typeof UnraidBrokerActionTopicSchema>
export const UNRAID_BROKER_ACTION_TOPICS: readonly UnraidBrokerActionTopic[] =
  UnraidBrokerActionTopicSchema.options

/** `publish.target` and `subscribe.filter`: the topic, validated against its own list after. */
const TopicEnvelopeSchema = z.object({ topic: z.string().min(1) })

/** `publish.payload` of every action: the id of the container or VM, as `getState` lists it. */
export const UnraidBrokerActionPayloadSchema = z.object({
  id: z.string().min(1),
})
export type UnraidBrokerActionPayload = z.infer<typeof UnraidBrokerActionPayloadSchema>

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

/** What a served `publish` answers. */
export interface UnraidBrokerPublishResult {
  readonly topic: UnraidBrokerActionTopic
  readonly id: string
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
  readonly instances: Pick<UnraidNodeResolver, 'getManager' | 'onSnapshot'>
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
    const state = unraidBrokerState(parsed.data, sourceOf(manager))
    if (state === null) this.#logNoState(brokerId, key, 'no-snapshot')
    return state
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
    const client = manager.client
    const snapshot = manager.getSnapshot()
    if (client === null || snapshot === null) {
      throw this.#refuse(brokerId, 'publish', 'not-connected', 'the server is not connected')
    }
    const action = ACTIONS[topic.data]
    const id = body.data.id
    // A list the last poll could not read cannot vouch for the id: the server decides then.
    const known = action.knownIds(snapshot)
    if (known !== null && !known.includes(id)) {
      throw this.#refuse(
        brokerId,
        'publish',
        'unknown-id',
        `'${id}' is not listed by the server for '${topic.data}'`,
      )
    }
    await action.run(client, id)
    this.#deps.logger.info('unraid broker: action sent', {
      tags: deviceTagsOf(brokerId),
      meta: { brokerId, topic: topic.data, id, ...deviceIdKnownMeta(brokerId) },
    })
    await manager.poll()
    return { topic: topic.data, id }
  }

  #subscribe(brokerId: string, filter: Record<string, unknown>): { subscriptionId: string } {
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
    let last = unraidBrokerChangeSignature(topic, sourceOf(manager))
    const off = this.#deps.instances.onSnapshot(brokerId, () => {
      // The manager is replaced on a settings change: always the one published now.
      const current = this.#deps.instances.getManager(brokerId)
      if (current === null) return
      const source = sourceOf(current)
      const signature = unraidBrokerChangeSignature(topic, source)
      // No snapshot (disconnected) is unknown, not a change: the baseline stands.
      if (signature === null || signature === last) return
      const first = last === null
      last = signature
      // The first snapshot after a subscribe made while disconnected is the baseline.
      if (first) return
      const payload = unraidBrokerState(topic, source)
      if (payload === null) return
      this.#deps.emit({ brokerId, subscriptionId, key: topic, payload })
    })
    this.#subscriptions.set(subscriptionId, { brokerId, off })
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
