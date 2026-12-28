/** A fabric with one scripted node: what the specs of a restart or a lost link drive. */
import type { IScopedLogger } from '@dominevo/types'
import { Lifetime, RetrySchedule, Seconds } from '@matter/general'
import { SustainedSubscription } from '@matter/protocol'
import { MatterAttributeId } from '../matter-attr-decode.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import { MatterJsController } from '../matter-controller-impl.js'

/** One attribute of the scripted node: the lock's word, unless a spec says otherwise. */
export interface ScriptedAttribute {
  readonly clusterId: number
  readonly attributeId: number
  /** The library's names of the behavior and of its state field. */
  readonly behavior: string
  readonly field: string
}

const LOCK_WORD: ScriptedAttribute = {
  clusterId: MatterClusterId.DoorLock,
  attributeId: MatterAttributeId.LockState,
  behavior: 'doorLock',
  field: 'lockState',
}

const attributeValue = (of: ScriptedAttribute, value: number | boolean): unknown[] => [
  [
    {
      kind: 'attr-value',
      path: { endpointId: 1, clusterId: of.clusterId, attributeId: of.attributeId },
      value,
      version: 1,
    },
  ],
]

/** The controller of one fabric whose only node is `peer`. */
export function controllerOf(peer: Record<string, unknown>): MatterJsController {
  return new MatterJsController(
    {
      brokerId: 'b1',
      dataDir: '/tmp/matter-test',
      openServer: async () => ({
        start: async () => undefined,
        close: async () => undefined,
        useRandomNodeIds: async () => undefined,
        listPeers: () => [{ ...peer, peerAddress: { nodeId: '1' } }],
        commission: async () => null,
      }),
    },
    createSilentLogger(),
  )
}

function createSilentLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

export type AnswerBreak = 'after-cluster' | 'after-refusal'

export interface ScriptedNode<V extends number | boolean> {
  readonly peer: Record<string, unknown>
  holds: V
  readonly push: (value: V) => Promise<void>
  readonly lose: () => void
  readonly established: () => number
  /**
   * Where the next answers stop, one each: with the cluster already stored by the library, or with
   * the attribute refused. The answers after them complete.
   */
  breaks: readonly AnswerBreak[]
  /**
   * The next answer gives its value, then waits for this before it ends; the library stores the
   * cluster at that end, over whatever a push stored meanwhile. Taken (`null`) once it waits.
   */
  stalls: Promise<void> | null
}

/** The library's own sustained subscription over a node that is at `start`. */
export function scriptedNode<V extends number | boolean = number>(
  start: V,
  kept?: V,
  of: ScriptedAttribute = LOCK_WORD,
): ScriptedNode<V> {
  let current: { updated?: (d: never) => unknown; closed?: () => void } | null = null
  let established = 0
  /** What the library's store holds; an unchanged cluster is left out of an answer. */
  let store = kept
  const answer = (): unknown[] => {
    const unchanged = store === node.holds
    store = node.holds
    return unchanged ? [] : attributeValue(of, node.holds)
  }
  /** An answer takes a moment: the controller reports the kept values before it. */
  async function* answerOverTheLink(): AsyncGenerator<unknown> {
    await new Promise((resolve) => setTimeout(resolve, 20))
    const stalled = node.stalls
    if (stalled !== null) {
      const value = node.holds
      yield* attributeValue(of, value)
      node.stalls = null
      await stalled
      store = value
      return
    }
    const [broken, ...rest] = node.breaks
    node.breaks = rest
    if (broken === undefined) return yield* answer()
    if (broken === 'after-refusal') {
      yield [
        {
          kind: 'attr-status',
          path: { endpointId: 1, clusterId: of.clusterId, attributeId: of.attributeId },
          status: 1,
        },
      ]
    } else {
      yield* answer()
    }
    throw new Error('the exchange broke off')
  }
  const endpoint = {
    number: 1,
    behaviors: {
      supported: {
        [of.behavior]: class {
          static readonly cluster = { id: of.clusterId }
        },
      },
    },
    parts: [],
    stateOf: (id: string) =>
      id === 'descriptor' || store === undefined ? {} : { [of.field]: store },
    commandsOf: () => ({}),
  }
  const node: ScriptedNode<V> = {
    holds: start,
    breaks: [],
    stalls: null,
    peer: {
      ...endpoint,
      number: 0,
      behaviors: { supported: {} },
      parts: [endpoint],
      lifecycle: { isOnline: true },
      interaction: {
        subscribe: async (request: SustainedSubscription.Configuration['request']) =>
          new SustainedSubscription({
            lifetime: Lifetime('test'),
            peer: Object({ fabricIndex: 1, nodeId: 1n }),
            request,
            closed: () => undefined,
            retries: new RetrySchedule(Object({ entropy: { randomUint32: 0 } }), {
              initialInterval: Seconds(1),
            }),
            read: () => Object(answerOverTheLink()),
            probe: async () => true,
            subscribe: async (inner) => {
              current = Object(inner)
              // The priming report: every value the node holds, before the subscription exists.
              await Reflect.apply(Object(inner).updated, inner, [answerOverTheLink()])
              established += 1
              return Object({ subscriptionId: established, close: () => undefined })
            },
          }),
        read: () => answerOverTheLink(),
      },
    },
    push: async (value: V) => {
      node.holds = value
      store = value
      await Reflect.apply(Object(current).updated, current, [attributeValue(of, value)])
    },
    lose: () => Object(current).closed(),
    established: () => established,
  }
  return node
}
