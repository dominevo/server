/**
 * A data channel to a plane that serves many cameras (planning#1368, D1310): the way in for an address
 * where the encrypted socket cannot open.
 *
 * It asks what the upgrade asks (`addon-ws-upgrade.ts`), in the same words: the route, the one-shot
 * ticket, the access of the route, the reach of the person, a place among the followed connections. On
 * top, the ticket must be the caller's own, because here there is a signed-in caller beside it, and
 * the caller must be at home or on the mesh, as the hub's network policy knows it.
 */
import {
  type DataPlaneRegistry,
  endUpstreamConnection,
  offerUpstreamConnection,
  type UpstreamAnswer,
} from '@dominevo/server/system'
import { type AddonDataPlaneEndpoint, type IScopedLogger } from '@dominevo/types'
import { authorizeAddonBearer, planeTarget } from '../../auth/addon-route-auth.js'
import type { AuthNetworkPolicy } from '../../auth/auth-network-policy.js'
import { createRateLimiter, type RateLimiter } from '../../auth/auth-rate-limit.js'
import { personKeyOf, type Principal } from '../../auth/credential-verifier.js'
import {
  type Admission,
  connectionHeadersOf,
  type OpenMediaConnections,
} from '../../auth/open-media-connections.js'
import type { SocketTicketStore } from '../../auth/socket-ticket-store.js'
import { type ClientRequest, describeClientNetwork } from '../trpc/client-ip.js'
import { requestFacts } from '../trpc/trpc.context.js'
import { callerHeadersOf } from './caller-headers.js'

/** Offers one person may send in a minute, whatever became of them. */
const OFFERS_PER_MINUTE = 60

export type MediaChannelRefusal =
  /** The caller is not at home or on the mesh, or the hub cannot tell. */
  | 'address'
  /** No such plane, or it is switched off. */
  | 'not-offered'
  | 'ticket'
  | 'offer'
  /** This person or this credential may not. */
  | 'refused'
  | 'busy'
  | 'unavailable'

export type MediaChannelAnswer =
  | { readonly ok: true; readonly answer: string }
  | { readonly ok: false; readonly reason: MediaChannelRefusal }

export interface MediaChannelRequest {
  readonly principal: Principal
  /** The call the offer came on. */
  readonly request: ClientRequest | undefined
  readonly addonId: string
  readonly prefix: string
  readonly ticket: string
  readonly offer: string
  /** The call itself: aborted before it has its answer, nothing it began stays. */
  readonly signal?: AbortSignal
}

export interface MediaChannelDoorDeps {
  readonly registry: Pick<DataPlaneRegistry, 'match'>
  readonly tickets: SocketTicketStore
  /** `null` until the hub judges open media connections. */
  readonly connections: () => Pick<OpenMediaConnections, 'admit' | 'follow'> | null
  readonly logger: IScopedLogger
  readonly network?: AuthNetworkPolicy
  readonly limiter?: RateLimiter
}

export type MediaChannelDoor = (request: MediaChannelRequest) => Promise<MediaChannelAnswer>

/**
 * At home or on the mesh, and known to be: it dialled the hub itself, from such an address. A caller
 * behind a proxy has another address than the hub sees, so it is not known, whatever it is; and
 * of loopback the policy says that it does not know who that is.
 */
export function isHomeOrMeshCaller(
  request: ClientRequest | undefined,
  network?: AuthNetworkPolicy,
): boolean {
  const client = describeClientNetwork(request, network)
  if (client === null || client.via !== 'direct') return false
  return client.ipClass === 'lan' || client.ipClass === 'vpn'
}

const ADMISSION_REFUSALS: Readonly<
  Record<Extract<Admission, { ok: false }>['status'], MediaChannelRefusal>
> = { 401: 'refused', 403: 'refused', 429: 'busy', 503: 'unavailable' }

/** The plane's own refusals, by status. */
function refusalOf(answer: Extract<UpstreamAnswer, { ok: false }>): MediaChannelRefusal {
  if (answer.status === 404) return 'not-offered'
  if (answer.status === 400) return 'offer'
  return answer.status === 429 ? 'busy' : 'unavailable'
}

const CALLER_LEFT = 'the caller left'

/** Read through a call: it changes while something is awaited. */
const hasLeft = (signal: AbortSignal | undefined): boolean => signal?.aborted === true

const isSamePerson = (a: Principal, b: Principal): boolean =>
  a.subjectId === b.subjectId && a.credentialId === b.credentialId

export function createMediaChannelDoor(deps: MediaChannelDoorDeps): MediaChannelDoor {
  const { registry, tickets, logger } = deps
  const limiter = deps.limiter ?? createRateLimiter({ windowMs: 60_000, max: OFFERS_PER_MINUTE })

  const mayPass = async (
    request: MediaChannelRequest,
    endpoint: AddonDataPlaneEndpoint,
  ): Promise<boolean> => {
    const { access } = endpoint
    // A plane of many cameras is never public; one that says so is not believed.
    if (access === 'public') return false
    const auth = await authorizeAddonBearer({
      bearer: 'media-channel',
      verifier: { verify: async () => request.principal, refusalOf: async () => null },
      target: planeTarget(request.addonId, 'GET', { ...endpoint, access }),
      facts: requestFacts(request.request),
      logger,
    })
    return auth.ok
  }

  return async (request) => {
    const { principal, addonId, signal } = request
    const refuse = (reason: MediaChannelRefusal, detail: string): MediaChannelAnswer => {
      logger.info('media channel refused', {
        tags: { addonId },
        meta: { reason, detail, userId: principal.subjectId },
      })
      return { ok: false, reason }
    }
    // Before the ticket is read, so it is still good for the right way in.
    if (!isHomeOrMeshCaller(request.request, deps.network)) {
      return refuse('address', 'not known to be at home or on the mesh')
    }
    if (!limiter.check(personKeyOf(principal)).allowed) return refuse('busy', 'too many offers')
    const match = registry.match(addonId, request.prefix)
    if (match === null || match.endpoint.mediaReach !== true || match.rest !== '/') {
      return refuse('not-offered', 'no plane of many cameras at this path')
    }
    const { endpoint } = match
    const redeemed = tickets.redeem(request.ticket, { addonId, prefix: endpoint.prefix })
    if (!redeemed.ok) return refuse('ticket', redeemed.reason)
    if (!isSamePerson(redeemed.principal, principal)) return refuse('ticket', 'of another caller')
    if (!(await mayPass(request, endpoint))) return refuse('refused', 'the route is not for them')
    const connections = deps.connections()
    if (connections === null) return refuse('unavailable', 'no reach is computed here yet')
    const admission = await connections.admit(principal)
    if (!admission.ok) return refuse(ADMISSION_REFUSALS[admission.status], admission.reason)
    if (hasLeft(signal)) return refuse('unavailable', CALLER_LEFT)

    const upstream = offerUpstreamConnection(endpoint, {
      ...callerHeadersOf(null, admission.principal, endpoint.feature),
      ...connectionHeadersOf(admission),
    })
    // Followed from before the addon knows it, so a sign-out in between ends it too.
    const drop = connections.follow({
      admission,
      addonId,
      socket: upstream.line,
      end: (reason) => endUpstreamConnection(endpoint, admission.connectionId, reason),
    })
    if (drop === null) {
      upstream.line.destroy()
      return refuse('busy', 'too many media connections')
    }
    // The plane ends what it sets up when the line goes.
    const leave = (): void => void upstream.line.destroy()
    signal?.addEventListener('abort', leave, { once: true })
    const answered = await upstream.send(request.offer)
    // The signal fires after the answer too, when the response is done.
    signal?.removeEventListener('abort', leave)
    const left = hasLeft(signal)
    if (answered.ok && !left) return answered
    if (left) leave()
    drop()
    if (left || answered.ok) return refuse('unavailable', CALLER_LEFT)
    return refuse(refusalOf(answered), answered.reason)
  }
}
