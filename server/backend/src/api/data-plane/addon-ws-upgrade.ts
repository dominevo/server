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
import { type DataPlaneRegistry, proxyUpgradeToUpstream } from '@dominevo/server/system'
import {
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_USERNAME_HEADER,
  type IScopedLogger,
} from '@dominevo/types'
import { authorizeAddonBearer, gateLiveMediaPlane } from '../../auth/addon-route-auth.js'
import type { RateLimiter } from '../../auth/auth-rate-limit.js'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { CredentialVerifier } from '../../auth/credential-verifier.js'
import type { SocketTicketStore } from '../../auth/socket-ticket-store.js'
import { SESSION_COOKIE } from '../../auth/session-cookie.js'
import { requestFacts } from '../trpc/trpc.context.js'
import { refuseForeignWsUpgrade, type CorsPolicy } from '../cors/register-cors-policy.js'
import { canonicalizeDataPlanePath, rawAddonSubPath } from './canonical-path.js'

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
}

/** `true` when the upgrade is an addon one and this branch took it over. */
export type AddonWsUpgradeHandler = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
) => boolean

const ADDON_PREFIX = '/addon/'

function refuse(
  logger: IScopedLogger,
  socket: Duplex,
  status: string,
  reason: string,
  addonId: string | null,
): void {
  logger.warn('addon websocket upgrade refused', {
    ...(addonId !== null ? { tags: { addonId } } : {}),
    meta: { status, reason },
  })
  if (socket.writable) {
    socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  }
  socket.destroy()
}

function cookieValue(header: string | undefined, name: string): string | null {
  if (header === undefined) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue
    const raw = part.slice(eq + 1).trim()
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }
  return null
}

function bearerOf(request: IncomingMessage): string | null {
  const authorization = request.headers.authorization
  if (authorization !== undefined && authorization.length > 0) {
    return authorization.replace('Bearer ', '')
  }
  return cookieValue(request.headers.cookie, SESSION_COOKIE)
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
    const principalHeaders: Record<string, string> = {}
    if (endpoint.access !== 'public') {
      let bearer = bearerOf(request)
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
          deps.liveMedia === undefined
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
            live.status === 429 ? '429 Too Many Requests' : '404 Not Found',
            'live media gate refused the upgrade',
            addonId,
          )
          return
        }
      }
      if (auth.shareHeaders !== null) Object.assign(principalHeaders, auth.shareHeaders)
      if (auth.principal.username !== '') {
        principalHeaders[CALLER_USERNAME_HEADER] = encodeURIComponent(auth.principal.username)
      }
      if (auth.principal.subjectId !== '') {
        principalHeaders[CALLER_USER_ID_HEADER] = encodeURIComponent(auth.principal.subjectId)
        principalHeaders[CALLER_IS_ADMIN_HEADER] = auth.principal.isAdmin ? '1' : '0'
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
