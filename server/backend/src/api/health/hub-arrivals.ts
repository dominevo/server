/**
 * How callers reach this hub (D1313). One object for the process: it keeps the addresses of the hub and
 * of its default gateways at hand, places each request with them, and remembers how calls from home
 * were seen to arrive.
 *
 * The addresses are read at start and then in the background. No request waits for them: while there is
 * no reading yet, nobody is near.
 */
import { errMsg } from '@dominevo/types'
import type { AuthNetworkPolicy } from '../../auth/auth-network-policy.js'
import type { ClientRequest } from '../trpc/client-ip.js'
import { createBoundedReader } from './bounded-reader.js'
import { type Arrival, arrivalOf, type HubPlaces } from './hub-proof-judge.js'

export type { HubPlaces } from './hub-proof-judge.js'

const PLACE_READS = {
  ttlMs: 30_000,
  retryMs: 10_000,
  maxAgeMs: 5 * 60_000,
  timeoutMs: 2_000,
} as const

export interface HubArrivalsDeps {
  /** `readHubPlaces`. */
  readonly readPlaces: () => Promise<HubPlaces>
  readonly network: AuthNetworkPolicy
  readonly logger: {
    warn(message: string, options?: { meta?: Record<string, unknown> }): void
  }
}

export interface HubArrivals {
  /** How this request arrived. It counts for {@link homeThroughGateway}. */
  of(request: ClientRequest | undefined): Arrival
  /**
   * Do calls from home reach this hub through its gateway, as far as it saw since it started?
   * `false` as soon as one came directly; `undefined` while it saw neither. It describes the network
   * of the hub and is no proof of anything.
   */
  homeThroughGateway(): boolean | undefined
  stop(): void
}

export function createHubArrivals(deps: HubArrivalsDeps): HubArrivals {
  let hasFailed = false
  const places = createBoundedReader({
    ...PLACE_READS,
    read: async () => {
      const read = await deps.readPlaces()
      hasFailed = false
      return read
    },
    now: () => performance.now(),
    onError: (err) => {
      if (hasFailed) return
      hasFailed = true
      deps.logger.warn('hub proof: the default gateway could not be read; nobody counts as home', {
        meta: { error: errMsg(err) },
      })
    },
  })
  places.latest()
  const timer = setInterval(() => places.latest(), PLACE_READS.ttlMs)
  timer.unref()

  let cameDirectly = false
  let cameThroughGateway = false
  return {
    of(request) {
      const { via, sharedBy } = arrivalOf(request, places.latest(), deps.network)
      cameDirectly ||= via === 'lan'
      cameThroughGateway ||= sharedBy === 'gateway'
      return { via, sharedBy }
    },
    homeThroughGateway() {
      if (cameDirectly) return false
      return cameThroughGateway ? true : undefined
    },
    stop: () => clearInterval(timer),
  }
}
