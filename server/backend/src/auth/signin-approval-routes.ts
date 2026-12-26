/**
 * `/auth/signin-approval` - approve, on the PUBLIC origin, a sign-in that was
 * started on another screen (planning#895).
 *
 *  - `GET  /auth/signin-approval?approve=<token>` - the page (`signin-approval-page.ts`)
 *  - `POST …/begin`  - assertion options (discoverable credentials)
 *  - `POST …/finish` - the assertion; the passkey must belong to the user the
 *    pending login challenge belongs to, else the request is refused and burned
 *  - `POST …/deny`   - the Deny button
 *
 * The link carries ONLY the one-shot token. An approval mints a handoff code
 * bound to the PKCE challenge the asking screen sent; the code is parked in the
 * store and handed to that screen's poll (`auth.pollSignInApproval`), which then
 * redeems it with its verifier through `auth.redeemHandoffCode`. Nothing here
 * opens a session, reads a cookie, or redirects anywhere.
 */
import type { IUserPasskeysProvider } from '@dominevo/types'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import type { HandoffCodeService } from '../core/auth/handoff-code.service.js'
import { signInOriginOf } from './sign-in-audit.js'
import { resolveAppPageLang } from './app-page-strings.js'
import type { AuthNetworkPolicy } from './auth-network-policy.js'
import { clientKeyFromRequest, type RateLimiter } from './auth-rate-limit.js'
import {
  SIGNIN_APPROVAL_CSP,
  SIGNIN_APPROVAL_GONE_CSP,
  signInApprovalGonePage,
  signInApprovalPage,
} from './signin-approval-page.js'
import type { SignInApprovals } from './signin-approvals.js'

export const SIGNIN_APPROVAL_PATH = '/auth/signin-approval'
/** The query parameter carrying the token. */
export const SIGNIN_APPROVAL_PARAM = 'approve'

export interface SignInApprovalLogger {
  warn(message: string, options?: { meta?: Record<string, unknown> }): void
  info(message: string, options?: { meta?: Record<string, unknown> }): void
}

export interface SignInApprovalDeps {
  readonly approvals: SignInApprovals
  /** The `user-passkeys` provider, or `null` when none is up. */
  readonly passkeys: () => IUserPasskeysProvider | null
  readonly handoffCodes: Pick<HandoffCodeService, 'create'>
  readonly network: AuthNetworkPolicy
  readonly limiter: RateLimiter
  readonly logger: SignInApprovalLogger
}

const TokenBodySchema = z.object({ approve: z.string().min(1).max(256) })
/** The approver also types the match code read off the asking screen. */
const CodeBodySchema = TokenBodySchema.extend({ code: z.string().min(1).max(16) })
const FinishBodySchema = CodeBodySchema.extend({ response: z.record(z.string(), z.unknown()) })

function noStore(reply: FastifyReply): void {
  reply.header('Cache-Control', 'no-store')
  reply.header('Referrer-Policy', 'no-referrer')
}

export function registerSignInApprovalRoutes(
  fastify: FastifyInstance,
  deps: SignInApprovalDeps,
): void {
  const limited = (bucket: string, request: unknown, reply: FastifyReply): boolean => {
    const client = clientKeyFromRequest(request, deps.network)
    if (client === null) return false
    const verdict = deps.limiter.check(`${bucket}:${client}`)
    if (verdict.allowed) return false
    reply.header('retry-after', String(verdict.retryAfterSeconds))
    void reply.status(429).send({ error: 'Too many attempts' })
    return true
  }

  fastify.get<{ Querystring: Record<string, string | undefined> }>(
    SIGNIN_APPROVAL_PATH,
    async (request, reply) => {
      noStore(reply)
      reply.type('text/html; charset=utf-8')
      if (limited('signin-approval-page', request, reply)) return reply
      const lang = resolveAppPageLang({ acceptLanguage: request.headers['accept-language'] })
      const token = request.query[SIGNIN_APPROVAL_PARAM]
      const view = token === undefined ? null : deps.approvals.view(token)
      if (token === undefined || view === null) {
        deps.logger.warn('Sign-in approval page refused', {
          meta: { reason: 'unknown-expired-or-answered' },
        })
        reply.header('Content-Security-Policy', SIGNIN_APPROVAL_GONE_CSP)
        return reply.status(400).send(signInApprovalGonePage(lang))
      }
      reply.header('Content-Security-Policy', SIGNIN_APPROVAL_CSP)
      return reply.send(signInApprovalPage({ lang, token, request: view }))
    },
  )

  fastify.post(`${SIGNIN_APPROVAL_PATH}/begin`, async (request, reply) => {
    noStore(reply)
    if (limited('signin-approval-begin', request, reply)) return reply
    const body = CodeBodySchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ error: 'Malformed request.' })
    const requesterIp = deps.network.clientAddress(request).ip
    const match = deps.approvals.checkMatch(body.data.approve, body.data.code)
    if (match === 'wrong-code') {
      deps.logger.warn('Sign-in approval refused', {
        meta: { reason: 'wrong match code', approverIp: requesterIp },
      })
      return reply.status(403).send({ error: 'wrong-code' })
    }
    if (match === 'unknown') {
      deps.logger.warn('Sign-in approval begin refused', { meta: { reason: 'gone' } })
      return reply.status(400).send({ error: 'This request expired.' })
    }
    const provider = deps.passkeys()
    if (provider === null) return reply.status(503).send({ error: 'Passkeys are not available.' })
    try {
      return await reply.send(await provider.beginDiscoverableAuthentication({}))
    } catch (error: unknown) {
      deps.logger.warn('Sign-in approval begin failed', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return reply.status(500).send({ error: 'Passkeys are not available.' })
    }
  })

  fastify.post(`${SIGNIN_APPROVAL_PATH}/finish`, async (request, reply) => {
    noStore(reply)
    if (limited('signin-approval-finish', request, reply)) return reply
    const body = FinishBodySchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ error: 'Malformed request.' })
    const token = body.data.approve
    if (deps.approvals.view(token) === null) {
      deps.logger.warn('Sign-in approval refused', { meta: { reason: 'gone' } })
      return reply.status(400).send({ error: 'This request expired.' })
    }
    const provider = deps.passkeys()
    if (provider === null) return reply.status(503).send({ error: 'Passkeys are not available.' })
    try {
      const result = await provider.finishDiscoverableAuthentication({
        response: body.data.response,
      })
      if (!result.verified || result.userId === null) {
        deps.logger.warn('Sign-in approval refused', { meta: { reason: 'passkey-failed' } })
        return reply.status(401).send({ error: 'Passkey verification failed.' })
      }
      const approverId = result.userId
      const approverIp = deps.network.clientAddress(request).ip
      const outcome = deps.approvals.approve(
        token,
        approverId,
        body.data.code,
        (codeChallenge) =>
          deps.handoffCodes.create(approverId, {
            purpose: 'new-session',
            codeChallenge,
            authMethod: 'passkey',
            origin: signInOriginOf(request, request.headers, deps.network),
          }).code,
      )
      if (outcome === 'wrong-code') {
        deps.logger.warn('Sign-in approval refused', {
          meta: { reason: 'wrong match code', userId: approverId, approverIp },
        })
        return reply.status(403).send({ error: 'wrong-code' })
      }
      if (outcome === 'wrong-user') {
        deps.logger.warn('Sign-in approval refused', {
          meta: { reason: 'wrong user', userId: approverId, approverIp },
        })
        return reply.status(403).send({ error: 'wrong-user' })
      }
      if (outcome === 'unknown') {
        deps.logger.warn('Sign-in approval refused', { meta: { reason: 'gone' } })
        return reply.status(400).send({ error: 'This request expired.' })
      }
      deps.logger.info('Sign-in approved from another device', {
        meta: { userId: approverId, approverIp },
      })
      return reply.send({ ok: true })
    } catch (error: unknown) {
      deps.logger.warn('Sign-in approval failed', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return reply.status(500).send({ error: 'Approval failed.' })
    }
  })

  fastify.post(`${SIGNIN_APPROVAL_PATH}/deny`, async (request, reply) => {
    noStore(reply)
    if (limited('signin-approval-deny', request, reply)) return reply
    const body = TokenBodySchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ error: 'Malformed request.' })
    if (!deps.approvals.refuse(body.data.approve)) {
      deps.logger.warn('Sign-in denial refused', { meta: { reason: 'gone' } })
      return reply.status(400).send({ error: 'This request expired.' })
    }
    deps.logger.info('Sign-in denied from another device', {
      meta: { approverIp: deps.network.clientAddress(request).ip },
    })
    return reply.send({ ok: true })
  })
}
