/**
 * `GET /api/hub-proof` and `GET /api/hub-identity` (D1313): the hub proves which hub it is, before an
 * app sends a credential. The contract is `packages/types/src/auth/hub-proof.ts`.
 *
 * Both are public, so everything is bounded: requests per client, signatures per second, the length
 * of what is read, how often the address book is read. Every refusal has one shape and says nothing
 * of the hub. The signature is made last, for a request that passed everything else.
 */
import type { HubIdentityState } from '@dominevo/server/system'
import {
  errMsg,
  HUB_IDENTITY_PATH,
  HUB_PROOF_PATH,
  type HubAddressBook,
  type HubProof,
  HubProofQuerySchema,
  type HubProofRefusal,
  type HubProofRefusalReason,
  type HubProofVia,
  hubProofText,
  type HubPublicIdentity,
} from '@dominevo/types'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AuthNetworkPolicy } from '../../auth/auth-network-policy.js'
import {
  clientKeyFromRequest,
  createRateLimiter,
  type RateLimiter,
} from '../../auth/auth-rate-limit.js'
import { publicHubIdentity } from '../../auth/hub-public-identity.js'
import { extractClientIp } from '../trpc/client-ip.js'
import { createBoundedReader } from './bounded-reader.js'
import type { HubArrivals } from './hub-arrivals.js'
import { type Arrival, type HubProofVerdict, judgeHubProof } from './hub-proof-judge.js'

/** Requests of one client in 10 s, on each of the two routes: a race of all its addresses, several times. */
const PER_CLIENT = { windowMs: 10_000, max: 30 } as const
/** The same for one address that stands for many clients: the gateway, or the hub itself. */
const PER_SHARED_ADDRESS = { windowMs: 10_000, max: 600 } as const
/** Signatures a second, counted apart for callers at home or on the mesh and for all the others. */
const PER_HUB = { windowMs: 1_000, max: 2_000 } as const
/**
 * How often the address book of the hub is read, and how old it may be. A proof is given from a book
 * younger than `maxAgeMs`; a refusal only from one younger than `ttlMs`.
 */
const BOOK_READS = { ttlMs: 2_000, retryMs: 2_000, maxAgeMs: 60_000, timeoutMs: 2_000 } as const
const isNear = (via: HubProofVia | null): boolean => via === 'lan' || via === 'vpn'

const STATUS: Readonly<Record<HubProofRefusalReason, number>> = {
  'bad-request': 400,
  'not-my-address': 400,
  'wrong-way-in': 403,
  'rate-limited': 429,
  'not-ready': 503,
  'identity-unavailable': 503,
}

export interface HubProofLogger {
  debug(message: string, options?: { meta?: Record<string, unknown> }): void
  warn(message: string, options?: { meta?: Record<string, unknown> }): void
}

export interface HubProofRouteDeps {
  readonly identity: () => HubIdentityState
  /** The hub's addresses, or `null` while `local-network` is not up. */
  readonly readBook: () => Promise<HubAddressBook | null>
  /** False until the hub serves its API: an app must not choose a hub that does not. */
  readonly isReady: () => boolean
  /** How callers reach the hub. */
  readonly arrivals: HubArrivals
  /** Who the client is; the hub's own policy when absent. */
  readonly network?: AuthNetworkPolicy
  readonly logger: HubProofLogger
  /** The time that is signed. */
  readonly now?: () => number
  /** What the limits and the ages are counted by: a clock that only goes forward. */
  readonly monotonic?: () => number
}

/** The requests of one client, and those of an address that stands for many. */
interface ClientLimit {
  readonly ofOne: RateLimiter
  readonly ofShared: RateLimiter
}

export interface HubProofRoutes {
  /** Reads the address book behind, so that the first caller finds one. */
  readBookAhead(): void
}

export function registerHubProofRoutes(
  fastify: FastifyInstance,
  deps: HubProofRouteDeps,
): HubProofRoutes {
  const wallClock = deps.now ?? Date.now
  const now = deps.monotonic ?? (() => performance.now())
  const book = createBoundedReader({
    ...BOOK_READS,
    read: deps.readBook,
    now,
    onError: (err) =>
      deps.logger.warn('hub proof: the addresses of the hub could not be read', {
        meta: { error: errMsg(err) },
      }),
  })
  const createClientLimit = (): ClientLimit => ({
    ofOne: createRateLimiter({ ...PER_CLIENT, now }),
    ofShared: createRateLimiter({ ...PER_SHARED_ADDRESS, now }),
  })
  const proofsOfClient = createClientLimit()
  const identitiesOfClient = createClientLimit()
  const signatures = createRateLimiter({ ...PER_HUB, now })

  const refuse = (reply: FastifyReply, error: HubProofRefusalReason): HubProofRefusal => {
    deps.logger.debug('hub proof refused', { meta: { reason: error } })
    reply.status(STATUS[error])
    return { v: 1, error }
  }
  /**
   * What the request counts against. Who dials directly from home or the mesh counts on the whole
   * address: there an IPv6 /64 is everybody, not one client.
   */
  const limitKeyOf = (request: FastifyRequest, via: HubProofVia | null): string | null =>
    isNear(via)
      ? extractClientIp(request, deps.network)
      : clientKeyFromRequest(request, deps.network)
  /** Counts the request, and answers the refusal when it is one too many or has no address. */
  const overLimit = (
    request: FastifyRequest,
    reply: FastifyReply,
    limit: ClientLimit,
    arrival: Arrival,
  ): HubProofRefusal | null => {
    const key = limitKeyOf(request, arrival.via)
    if (key === null) return refuse(reply, 'wrong-way-in')
    const verdict = (arrival.sharedBy === null ? limit.ofOne : limit.ofShared).check(key)
    if (verdict.allowed) return null
    reply.header('retry-after', String(verdict.retryAfterSeconds))
    return refuse(reply, 'rate-limited')
  }

  /**
   * The book at hand is enough to prove an address of the hub. Every other verdict waits for a fresh
   * one, whatever the address: an address may be new, and a read that failed says nothing of it.
   */
  const verdictOn = async (
    origin: string,
    via: HubProofVia,
  ): Promise<HubProofVerdict | 'not-ready'> => {
    const atHand = book.latest()
    if (atHand !== null && judgeHubProof(atHand, origin, via) === 'prove') return 'prove'
    const fresh = await book.fresh()
    return fresh === null ? 'not-ready' : judgeHubProof(fresh, origin, via)
  }

  fastify.get(HUB_PROOF_PATH, async (request, reply): Promise<HubProof | HubProofRefusal> => {
    reply.header('cache-control', 'no-store')
    const arrival = deps.arrivals.of(request)
    const limited = overLimit(request, reply, proofsOfClient, arrival)
    if (limited !== null) return limited
    const query = HubProofQuerySchema.safeParse(request.query)
    if (!query.success) return refuse(reply, 'bad-request')
    if (!deps.isReady()) return refuse(reply, 'not-ready')

    const { via } = arrival
    if (via === null) return refuse(reply, 'wrong-way-in')
    const { o: origin, n: nonce } = query.data
    const verdict = await verdictOn(origin, via)
    if (verdict !== 'prove') return refuse(reply, verdict)

    const state = deps.identity()
    if (state.state !== 'ready') return refuse(reply, 'identity-unavailable')
    const ceiling = signatures.check(isNear(via) ? 'near' : 'far')
    if (!ceiling.allowed) {
      reply.header('retry-after', String(ceiling.retryAfterSeconds))
      return refuse(reply, 'rate-limited')
    }
    const { keyId, sign } = state.identity
    const ts = wallClock()
    const sig = sign(hubProofText({ origin, nonce, keyId, ts, via }))
    return { v: 1, keyId, alg: 'ES256', ts, via, sig }
  })

  fastify.get(
    HUB_IDENTITY_PATH,
    async (request, reply): Promise<HubPublicIdentity | HubProofRefusal> => {
      reply.header('cache-control', 'no-store')
      const arrival = deps.arrivals.of(request)
      const limited = overLimit(request, reply, identitiesOfClient, arrival)
      if (limited !== null) return limited
      return (
        publicHubIdentity(deps.identity(), isNear(arrival.via)) ??
        refuse(reply, 'identity-unavailable')
      )
    },
  )

  return { readBookAhead: () => void book.latest() }
}
