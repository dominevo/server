/**
 * The hub's WebSocket upgrade branch for `/addon/<id>/<prefix>/...` (D1133).
 *
 * It runs on the hub's single `upgrade` listener AFTER the `/trpc` branch and
 * BEFORE the re-emit fallthrough, and carries an upgrade only for an endpoint
 * that declared `websocket: true` on a data plane the hub can serve. It asks
 * the same questions the HTTP data-plane path asks: the canonical path, the
 * registry, the ONE verifier and `access` (`authorizeAddonBearer`), the same
 * principal headers. The Origin check is the one `/trpc` has (D707), because a
 * CORS policy does not cover a WebSocket. A refusal is a minimal HTTP reply on
 * the raw socket, then the socket is destroyed, and is always logged.
 */
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { TLSSocket } from 'node:tls'
import {
  type DataPlaneRegistry,
  endUpstreamConnection,
  proxyUpgradeToUpstream,
} from '@dominevo/server/system'
import {
  type AddonDataPlaneEndpoint,
  CONNECTION_ID_HEADER,
  type IScopedLogger,
  isAnswerJudgedGate,
  MEDIA_REACH_HEADER,
} from '@dominevo/types'
import { authorizeAddonBearer, gateLiveMediaPlane } from '../../auth/addon-route-auth.js'
import type { RateLimiter } from '../../auth/auth-rate-limit.js'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { CredentialVerifier } from '../../auth/credential-verifier.js'
import type { SocketTicketStore } from '../../auth/socket-ticket-store.js'
import type { Admission, OpenMediaConnections } from '../../auth/open-media-connections.js'
import { requestFacts } from '../trpc/trpc.context.js'
import { refuseForeignWsUpgrade, type CorsPolicy } from '../cors/register-cors-policy.js'
import { callerHeadersOf, NO_CALLER_HEADERS } from './caller-headers.js'
import { canonicalizeDataPlanePath, rawAddonSubPath } from './canonical-path.js'
import { upgradeBearerOf } from './upgrade-credential.js'

export interface AddonWsUpgradeDeps {
  readonly registry: Pick<DataPlaneRegistry, 'match'>
  readonly verifier: CredentialVerifier
  readonly corsPolicy: CorsPolicy
  /** One-shot tickets a web client off the hub's origin opens a socket with (planning#1247). */
  readonly tickets: SocketTicketStore
  readonly logger: IScopedLogger
  /**
   * What a `deviceGate: 'live-media'` endpoint is judged with (planning#1282): the same lookup and
   * bucket the HTTP path uses. Absent, a gated endpoint is refused rather than served ungated.
   */
  readonly liveMedia?: {
    readonly lookup: DeviceScopeLookup
    readonly limiter: RateLimiter
  }
  /**
   * Who a `mediaReach` plane is opened for, and how long (planning#1368). Absent, such a plane is
   * refused rather than served without a stamp.
   */
  readonly mediaConnections?: Pick<OpenMediaConnections, 'admit' | 'follow'>
}

/** `true` when the upgrade is an addon one and this branch took it over. */
export type AddonWsUpgradeHandler = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
) => boolean

const ADDON_PREFIX = '/addon/'

interface RefusalReply {
  /** Whole lines, each ended by CRLF. */
  readonly headers: string
  readonly body: string
}
const EMPTY_REPLY: RefusalReply = { headers: '', body: '' }

/** A plane that carries one person's cameras is served encrypted or not at all. */
const INSECURE_ADDRESS_REPLY: RefusalReply = {
  headers: 'Upgrade: TLS/1.2\r\nCache-Control: no-store\r\nContent-Type: application/json\r\n',
  body: JSON.stringify({ reason: 'insecure-address' }),
}

const ADMISSION_STATUS: Readonly<Record<Extract<Admission, { ok: false }>['status'], string>> = {
  401: '401 Unauthorized',
  403: '403 Forbidden',
  429: '429 Too Many Requests',
  503: '503 Service Unavailable',
}

function refuse(
  logger: IScopedLogger,
  socket: Duplex,
  status: string,
  reason: string,
  addonId: string | null,
  reply: RefusalReply = EMPTY_REPLY,
): void {
  logger.warn('addon websocket upgrade refused', {
    ...(addonId !== null ? { tags: { addonId } } : {}),
    meta: { status, reason },
  })
  if (socket.writable) {
    socket.write(
      `HTTP/1.1 ${status}\r\n${reply.headers}Connection: close\r\nContent-Length: ${Buffer.byteLength(reply.body)}\r\n\r\n${reply.body}`,
    )
  }
  socket.destroy()
}

const TICKET_PARAM = 'ticket'

/**
 * The query without its `ticket` pair, and the ticket's value. Only that pair is spliced out: every other
 * byte of the query reaches the addon as it was sent.
 */
function splitTicket(query: string): {
  readonly query: string
  readonly ticket: string | null
} {
  if (query === '') return { query, ticket: null }
  const pairs = query.slice(1).split('&')
  const index = pairs.findIndex(
    (pair) => pair === TICKET_PARAM || pair.startsWith(`${TICKET_PARAM}=`),
  )
  if (index < 0) return { query, ticket: null }
  const pair = pairs[index] ?? ''
  const raw = pair.slice(TICKET_PARAM.length + 1)
  let ticket = raw
  try {
    ticket = decodeURIComponent(raw)
  } catch {
    // keep the raw value: it will not redeem
  }
  const rest = pairs.filter((_, i) => i !== index).join('&')
  return { query: rest === '' ? '' : `?${rest}`, ticket }
}

function addonIdOf(rawPath: string): string | null {
  const id = rawPath.slice(ADDON_PREFIX.length).split('/')[0] ?? ''
  if (id === '') return null
  try {
    return decodeURIComponent(id)
  } catch {
    return id
  }
}

export function createAddonWsUpgradeHandler(deps: AddonWsUpgradeDeps): AddonWsUpgradeHandler {
  const { registry, verifier, corsPolicy, tickets, logger } = deps

  /**
   * Follows the connection from before the addon knows it, so a sign-out in between ends it too. Answers
   * how to drop it when the addon does not take it, or `null` when there is no place for it.
   */
  const followMediaConnection = (
    connections: Pick<OpenMediaConnections, 'follow'>,
    endpoint: AddonDataPlaneEndpoint,
    admission: Extract<Admission, { ok: true }>,
    addonId: string,
    socket: Duplex,
  ): (() => void) | null =>
    connections.follow({
      admission,
      addonId,
      socket,
      end: (reason) => endUpstreamConnection(endpoint, admission.connectionId, reason),
    })

  const serve = async (request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> => {
    const url = request.url ?? ''
    const qIdx = url.indexOf('?')
    const rawPath = qIdx >= 0 ? url.slice(0, qIdx) : url
    const split = splitTicket(qIdx >= 0 ? url.slice(qIdx) : '')
    const query = split.query
    const addonId = addonIdOf(rawPath)
    if (addonId === null) {
      refuse(logger, socket, '404 Not Found', 'no addon id in the path', null)
      return
    }
    const canonical = canonicalizeDataPlanePath(rawAddonSubPath(url))
    if (!canonical.ok) {
      refuse(logger, socket, '400 Bad Request', `non-canonical path: ${canonical.reason}`, addonId)
      return
    }
    const match = registry.match(addonId, canonical.subPath)
    if (match === null || match.endpoint.websocket !== true) {
      refuse(logger, socket, '404 Not Found', 'no websocket endpoint for this path', addonId)
      return
    }
    const { endpoint } = match
    // Before the credential and the ticket are read, so the ticket is still good on the right address.
    if (endpoint.mediaReach === true && !(request.socket instanceof TLSSocket)) {
      refuse(
        logger,
        socket,
        '426 Upgrade Required',
        'insecure-address',
        addonId,
        INSECURE_ADDRESS_REPLY,
      )
      return
    }
    let principalHeaders = NO_CALLER_HEADERS
    let onRefused = (): void => {}
    if (endpoint.access !== 'public') {
      let bearer = upgradeBearerOf(
        request,
        corsPolicy.judge(request.headers),
        endpoint.mediaReach === true,
      )
      let effectiveVerifier = verifier
      if (split.ticket !== null) {
        const redeemed = tickets.redeem(split.ticket, {
          addonId,
          prefix: endpoint.prefix,
        })
        if (!redeemed.ok) {
          refuse(
            logger,
            socket,
            '401 Unauthorized',
            `socket ticket refused: ${redeemed.reason}`,
            addonId,
          )
          return
        }
        const { principal } = redeemed
        bearer = split.ticket
        effectiveVerifier = { verify: async () => principal, refusalOf: async () => null }
      }
      if (bearer === null) {
        refuse(logger, socket, '401 Unauthorized', 'no credential', addonId)
        return
      }
      const auth = await authorizeAddonBearer({
        bearer,
        verifier: effectiveVerifier,
        target: {
          addonId,
          method: 'GET',
          access: endpoint.access,
          share: endpoint.share ?? [],
          ...(endpoint.feature !== undefined ? { feature: endpoint.feature } : {}),
          ...(endpoint.deviceExtension === true ? { deviceExtension: true } : {}),
        },
        facts: requestFacts(request),
        logger,
      })
      if (!auth.ok) {
        const line = auth.status === 401 ? '401 Unauthorized' : '403 Forbidden'
        refuse(logger, socket, line, auth.error, addonId)
        return
      }
      if (endpoint.deviceGate !== undefined) {
        // The same per-request device check as the HTTP path: 404 for a refusal and for an
        // unknown camera alike, a 429 when the credential's bucket is spent.
        const live =
          deps.liveMedia === undefined || isAnswerJudgedGate(endpoint.deviceGate)
            ? ({ ok: false, status: 404 } as const)
            : gateLiveMediaPlane({
                deviceGate: endpoint.deviceGate,
                principal: auth.principal,
                rest: match.rest,
                lookup: deps.liveMedia.lookup,
                limiter: deps.liveMedia.limiter,
                logger,
                addonId,
              })
        if (live !== null && !live.ok) {
          refuse(
            logger,
            socket,
            live.status === 429
              ? '429 Too Many Requests'
              : live.status === 403
                ? '403 Forbidden'
                : '404 Not Found',
            'live media gate refused the upgrade',
            addonId,
          )
          return
        }
      }
      principalHeaders = callerHeadersOf(auth.shareHeaders, auth.principal, endpoint.feature)
      if (endpoint.mediaReach === true) {
        const { mediaConnections } = deps
        if (mediaConnections === undefined) {
          refuse(logger, socket, ADMISSION_STATUS[503], 'no reach is computed here', addonId)
          return
        }
        const admission = await mediaConnections.admit(auth.principal)
        if (!admission.ok) {
          refuse(logger, socket, ADMISSION_STATUS[admission.status], admission.reason, addonId)
          return
        }
        // The client left while it was judged: nothing to open, and no close event left to wait for.
        if (socket.destroyed) return
        const drop = followMediaConnection(mediaConnections, endpoint, admission, addonId, socket)
        if (drop === null) {
          refuse(logger, socket, ADMISSION_STATUS[429], 'too many media connections', addonId)
          return
        }
        onRefused = drop
        principalHeaders = {
          ...callerHeadersOf(null, admission.principal, endpoint.feature),
          [CONNECTION_ID_HEADER]: admission.connectionId,
          [MEDIA_REACH_HEADER]: admission.stamp,
        }
      }
    }
    proxyUpgradeToUpstream({
      baseUrl: endpoint.baseUrl,
      secret: endpoint.secret,
      upstreamPath: `/${canonical.forwardPath}${query}`,
      clientReq: request,
      socket,
      head,
      principalHeaders,
      logger,
      addonId,
      onRefused,
    })
  }

  return (request, socket, head) => {
    const rawPath = (request.url ?? '').split('?')[0] ?? ''
    if (!rawPath.startsWith(ADDON_PREFIX)) return false
    // CORS does not cover a WebSocket: refuse a foreign page here (D707).
    if (refuseForeignWsUpgrade(corsPolicy, request.headers, socket)) return true
    // The async gate must not leave the socket without an error listener.
    const onError = (): void => {}
    socket.on('error', onError)
    serve(request, socket, head)
      .catch((err: unknown) => {
        refuse(
          logger,
          socket,
          '500 Internal Server Error',
          err instanceof Error ? err.message : String(err),
          null,
        )
      })
      .finally(() => socket.off('error', onError))
    return true
  }
}
