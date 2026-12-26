/**
 * One request to an addon's data plane, as the hub serves it: the caller is verified, judged by the
 * plane's own tier and device gate, and only then is the request forwarded to the addon's listener.
 * `main.ts` mounts it under `/addon/:addonId/*`; a spec mounts the same function, so what it proves
 * is what the hub runs.
 */
import {
  type AnswerJudge,
  type DataPlaneMatch,
  type DeviceScopeLookup,
  proxyToUpstream,
} from '@dominevo/server/system'
import type { IScopedLogger } from '@dominevo/types'
import type { FastifyReply, FastifyRequest } from 'fastify'
import {
  authorizeAddonBearer,
  deviceLimiterFor,
  gateLiveMediaPlane,
  guardPublicPlane,
  liveMediaRefusalReply,
  mediaLimiterFor,
} from '../../auth/addon-route-auth.js'
import type { RateLimiter } from '../../auth/auth-rate-limit.js'
import type { CredentialVerifier } from '../../auth/credential-verifier.js'
import { answerGateFor, isRecordedMediaGate } from '../../auth/recorded-media-gate.js'
import { SESSION_COOKIE } from '../../auth/session-cookie.js'
import { requestFacts } from '../trpc/trpc.context.js'
import { callerHeadersOf, NO_CALLER_HEADERS } from './caller-headers.js'
import { dataPlaneReplayBody } from './form-body.js'

export interface DataPlaneServerDeps {
  readonly verifier: CredentialVerifier
  /** The device facts of now, read per request. */
  readonly lookup: () => DeviceScopeLookup
  readonly clientOf: (request: FastifyRequest) => string | null
  readonly limiters: {
    readonly publicPlane: RateLimiter
    readonly deviceCredential: RateLimiter
    readonly live: RateLimiter
    readonly talk: RateLimiter
  }
  readonly logger: IScopedLogger
}

export interface DataPlaneTarget {
  readonly addonId: string
  readonly match: DataPlaneMatch
  /** The canonical path the guard accepted, prefix included. */
  readonly forwardSubPath: string
}

export type DataPlaneServer = (
  request: FastifyRequest,
  reply: FastifyReply,
  target: DataPlaneTarget,
) => Promise<FastifyReply | undefined>

export function createDataPlaneServer(deps: DataPlaneServerDeps): DataPlaneServer {
  const { limiters, logger } = deps
  return async (request, reply, { addonId, match, forwardSubPath }) => {
    const access = match.endpoint.access
    let principalHeaders = NO_CALLER_HEADERS
    let judgeAnswer: AnswerJudge | undefined
    const publicRefusal = guardPublicPlane({
      access,
      limiter: limiters.publicPlane,
      plane: `${addonId}/${match.endpoint.prefix}`,
      client: deps.clientOf(request),
      response: reply.raw,
    })
    if (publicRefusal !== null) {
      return reply
        .status(429)
        .header('retry-after', String(publicRefusal.retryAfterSeconds))
        .header('cache-control', 'no-store')
        .header('x-live-refusal', 'rate-limited')
        .send({ error: 'Too many requests' })
    }
    if (access !== 'public') {
      const authHeader = request.headers.authorization
      const cookieToken = request.cookies?.[SESSION_COOKIE]
      if (!authHeader && !cookieToken) {
        return reply.status(401).send({ error: 'Unauthorized' })
      }
      const token = authHeader ? authHeader.replace('Bearer ', '') : cookieToken!
      // The ONE verifier and the ONE scope matcher, as on tRPC (D892). A
      // share principal is admitted only by a plane that opted in to its
      // kind, and its devices travel in headers the HUB sets — whatever
      // the client sent under those names is dropped by the proxy.
      const auth = await authorizeAddonBearer({
        bearer: token,
        verifier: deps.verifier,
        target: {
          addonId,
          method: request.method,
          access,
          share: match.endpoint.share ?? [],
          ...(match.endpoint.feature !== undefined ? { feature: match.endpoint.feature } : {}),
          ...(match.endpoint.deviceExtension === true ? { deviceExtension: true } : {}),
        },
        facts: requestFacts(request),
        logger,
        // A live-media plane has its own bucket below; the 120/min of a device credential
        // would cut a watch at one request per frame.
        ...deviceLimiterFor(match.endpoint.deviceGate, limiters.deviceCredential),
      })
      if (!auth.ok) {
        if (auth.retryAfterSeconds !== undefined) {
          reply.header('retry-after', String(auth.retryAfterSeconds))
        }
        if (match.endpoint.deviceGate !== undefined) {
          // A live-media client acts on the reason: re-pair, refresh, or give up.
          reply.header('cache-control', 'no-store')
          reply.header(
            'x-live-refusal',
            auth.reason ??
              (auth.status === 429 ? 'rate-limited' : auth.status === 403 ? 'scope' : 'invalid'),
          )
        }
        return reply.status(auth.status).send({
          error: auth.error,
          ...(auth.reason !== undefined ? { reason: auth.reason } : {}),
        })
      }
      // The WebRTC check, per request, on the principal the verifier JUST returned.
      const live = gateLiveMediaPlane({
        deviceGate: match.endpoint.deviceGate,
        principal: auth.principal,
        rest: match.rest,
        lookup: deps.lookup(),
        limiter: mediaLimiterFor(match.endpoint.deviceGate, {
          live: limiters.live,
          talk: limiters.talk,
        }),
        logger,
        addonId,
      })
      if (live !== null && !live.ok) {
        const refusal = liveMediaRefusalReply(live)
        for (const [name, value] of Object.entries(refusal.headers)) reply.header(name, value)
        return reply.status(refusal.status).send(refusal.body)
      }
      judgeAnswer = answerGateFor({
        deviceGate: match.endpoint.deviceGate,
        principal: auth.principal,
        shareHeaders: auth.shareHeaders,
        rest: match.rest,
        lookup: deps.lookup(),
        logger,
        addonId,
      })
      principalHeaders = callerHeadersOf(auth.shareHeaders, auth.principal, match.endpoint.feature)
    }
    const qIdx = request.url.indexOf('?')
    const queryString = qIdx >= 0 ? request.url.slice(qIdx) : ''
    // Forward the FULL sub-path INCLUDING the prefix — the addon's facility
    // multiplexes by prefix, so it strips the prefix itself. (`match.rest`
    // is only used to pick the endpoint, not to rewrite the path.)
    const upstreamPath = `/${forwardSubPath}${queryString}`
    const replayBody = dataPlaneReplayBody(request.raw, request.body, logger)
    if (replayBody === null) {
      return reply.status(500).send({ error: 'Request body could not be forwarded' })
    }
    // Take over the socket — `proxyToUpstream` drives the raw response.
    reply.hijack()
    proxyToUpstream({
      baseUrl: match.endpoint.baseUrl,
      secret: match.endpoint.secret,
      principalHeaders,
      upstreamPath,
      clientReq: request.raw,
      clientRes: reply.raw,
      ...(replayBody !== undefined ? { replayBody } : {}),
      ...(match.endpoint.frameable === true ? { frameable: true } : {}),
      ...(judgeAnswer !== undefined ? { judgeAnswer } : {}),
      ...(isRecordedMediaGate(match.endpoint.deviceGate) ? { personal: true } : {}),
      logger,
    })
    return undefined
  }
}
