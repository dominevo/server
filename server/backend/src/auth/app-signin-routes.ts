/**
 * The hub-served sign-in of the app flow (D1114), for a viewer on an origin
 * that is not the hub's:
 *
 *  - `GET  /auth/app/signin`                  the page (`app-signin-page.ts`)
 *  - `POST /auth/app/signin/password`         username + password -> a code, or the factors still owed
 *  - `POST /auth/app/signin/totp`             the challenge + a TOTP code -> a code
 *  - `POST /auth/app/signin/passkey-begin`    the challenge -> assertion options (strict user)
 *  - `POST /auth/app/signin/passkey-verify`   the challenge + the assertion -> a code
 *
 * Passkey-first and OIDC are NOT re-implemented: the page calls
 * `/auth/app/passkey/*` and the addon's start route with the same flow query.
 *
 * The legs reuse what the tRPC login legs use: `validateCredentials`, the
 * account lockout, `createFactorsOwed` (trusted-network skip, audited), the
 * 5-minute TOTP/passkey challenge token, `verifyTotp`, the passkey provider.
 * They mint no session and set no cookie: the only product is the one-shot
 * handoff code, bound to the viewer's PKCE challenge and state, delivered at an
 * allow-listed return (a native scheme or a listed viewer origin's
 * `/auth/callback`). The viewer redeems it at `auth.redeemHandoffCode`.
 * The app's parameters and every credential stay out of the log.
 */
import {
  APP_FLOW_REFUSAL_MESSAGES,
  type AppFlowRequest,
  appFlowLocation,
  type IUserPasskeysProvider,
  parseAppFlowRequest,
} from '@dominevo/types'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  assertAccountNotLocked,
  type AuthLimiters,
  recordAccountFailure,
} from '../api/core/auth-limits.js'
import type { HandoffCodeService } from '../core/auth/handoff-code.service.js'
import { APP_SIGNIN_CSP, type AppSignInSsoMethod, appSignInPage } from './app-signin-page.js'
import { APP_PASSKEY_REFUSAL_CSP, appPasskeyRefusalPage } from './app-passkey-page.js'
import { appStrings, resolveAppPageLang } from './app-page-strings.js'
import type { AuthNetworkPolicy } from './auth-network-policy.js'
import { clientKeyFromRequest, type RateLimiter } from './auth-rate-limit.js'
import type { FactorsOwed } from './second-factors-owed.js'
import type { SecondFactor } from './second-factors.js'
import { signInOriginOf } from './sign-in-audit.js'

export const APP_SIGNIN_PATH = '/auth/app/signin'

/** The `user-management` surface a password sign-in needs. */
export interface AppSignInDirectory {
  validateCredentials(input: {
    username: string
    password: string
  }): Promise<{ readonly id: string; readonly username: string; readonly isAdmin: boolean } | null>
  verifyTotp?(input: { userId: string; code: string }): Promise<{ readonly valid: boolean }>
}

/** The challenge token of the second-factor legs (`AuthService`). */
export interface AppSignInChallenges {
  signTotpChallengeToken(claims: {
    userId: string
    username: string
    isAdmin: boolean
    method?: 'password' | 'passkey'
  }): string
  verifyTotpChallengeToken(
    token: string,
  ): { userId: string; username: string; isAdmin: boolean } | null
}

export interface AppSignInLogger {
  info(
    message: string,
    options?: { meta?: Record<string, unknown>; tags?: Record<string, unknown> },
  ): void
  warn(
    message: string,
    options?: { meta?: Record<string, unknown>; tags?: Record<string, unknown> },
  ): void
  error(message: string, options?: { meta?: Record<string, unknown> }): void
}

/** The two WebAuthn legs the page drives (a full provider satisfies it). */
export type AppSignInPasskeys = Pick<
  IUserPasskeysProvider,
  'beginAuthentication' | 'finishAuthentication'
>

export interface AppSignInDeps {
  readonly directory: () => AppSignInDirectory | null
  readonly challenges: AppSignInChallenges
  readonly passkeys: () => AppSignInPasskeys | null
  readonly factorsOwed: FactorsOwed
  readonly limiters: AuthLimiters
  readonly handoffCodes: Pick<HandoffCodeService, 'create'>
  /** The OIDC providers that run an app flow (the page lists them). */
  readonly ssoMethods: () => Promise<readonly AppSignInSsoMethod[]>
  /** The viewer origins a web return may go to (the CORS allow-list). */
  readonly webOrigins: () => readonly string[]
  readonly network: AuthNetworkPolicy
  readonly limiter: RateLimiter
  readonly logger: AppSignInLogger
}

interface AppFlowBodyFields {
  readonly code_challenge?: string | undefined
  readonly code_challenge_method?: string | undefined
  readonly state?: string | undefined
  readonly purpose?: string | undefined
  readonly redirect?: string | undefined
  readonly lang?: string | undefined
}

const FlowFields = {
  code_challenge: z.string().optional(),
  code_challenge_method: z.string().optional(),
  state: z.string().optional(),
  purpose: z.string().optional(),
  redirect: z.string().optional(),
  lang: z.string().optional(),
}
const PasswordBody = z.object({
  ...FlowFields,
  username: z.string().min(1).max(256),
  password: z.string().min(1).max(1024),
})
const TotpBody = z.object({
  ...FlowFields,
  challenge: z.string().min(1).max(4096),
  code: z.string().min(1).max(32),
})
const PasskeyBeginBody = z.object({ challenge: z.string().min(1).max(4096) })
const PasskeyVerifyBody = z.object({
  ...FlowFields,
  challenge: z.string().min(1).max(4096),
  response: z.record(z.string(), z.unknown()),
})

/** `scheme://host` of a refused return address — never its path, query or any code. */
function redirectOriginOf(raw: string | undefined): string {
  if (raw === undefined) return 'none'
  try {
    const url = new URL(raw)
    return `${url.protocol}//${url.host}`
  } catch {
    return 'unparseable'
  }
}

function noStore(reply: FastifyReply): void {
  reply.header('Cache-Control', 'no-store')
  reply.header('Referrer-Policy', 'no-referrer')
}

export function registerAppSignInRoutes(fastify: FastifyInstance, deps: AppSignInDeps): void {
  const limited = (bucket: string, request: unknown, reply: FastifyReply): boolean => {
    const client = clientKeyFromRequest(request, deps.network)
    if (client === null) return false
    const verdict = deps.limiter.check(`${bucket}:${client}`)
    if (verdict.allowed) return false
    reply.header('retry-after', String(verdict.retryAfterSeconds))
    void reply.status(429).send({ error: 'too-many-attempts' })
    return true
  }

  /** The flow of a POST body, or a 400 reply. Only `new-session` is served here. */
  const flowOf = (body: AppFlowBodyFields, reply: FastifyReply): AppFlowRequest | null => {
    const parsed = parseAppFlowRequest(
      {
        code_challenge: body.code_challenge,
        code_challenge_method: body.code_challenge_method,
        state: body.state,
        purpose: body.purpose,
        redirect: body.redirect,
        lang: body.lang,
      },
      { webOrigins: deps.webOrigins() },
    )
    if (!parsed.ok) {
      void reply.status(400).send({ error: APP_FLOW_REFUSAL_MESSAGES[parsed.reason] })
      return null
    }
    if (parsed.request.purpose !== 'new-session') {
      void reply.status(400).send({ error: APP_FLOW_REFUSAL_MESSAGES['bad-purpose'] })
      return null
    }
    return parsed.request
  }

  /** Mints the one-shot code and answers where the window goes. */
  const arrive = (
    request: FastifyRequest,
    reply: FastifyReply,
    app: AppFlowRequest,
    user: { readonly id: string },
    method: string,
  ): FastifyReply => {
    const minted = deps.handoffCodes.create(user.id, {
      purpose: 'new-session',
      codeChallenge: app.codeChallenge,
      state: app.state,
      origin: signInOriginOf(request, request.headers, deps.network),
    })
    deps.logger.info('App sign-in code minted', {
      tags: { userId: user.id },
      meta: { method, web: app.redirect.startsWith('http') },
    })
    return reply.send({ location: appFlowLocation(app.redirect, { code: minted.code }, app.state) })
  }

  /** Account lockout, as a reply. */
  const lockedOut = (username: string, reply: FastifyReply): boolean => {
    try {
      assertAccountNotLocked(deps.limiters, username)
      return false
    } catch {
      void reply.status(429).send({ error: 'too-many-attempts' })
      return true
    }
  }

  fastify.get<{ Querystring: Record<string, string | undefined> }>(
    APP_SIGNIN_PATH,
    async (request, reply) => {
      noStore(reply)
      reply.type('text/html; charset=utf-8')
      const parsed = parseAppFlowRequest(request.query, { webOrigins: deps.webOrigins() })
      const lang = resolveAppPageLang({
        lang: parsed.ok ? parsed.request.lang : request.query['lang'],
        acceptLanguage: request.headers['accept-language'],
      })
      const refusal = !parsed.ok
        ? parsed.reason
        : parsed.request.purpose !== 'new-session'
          ? 'bad-purpose'
          : null
      if (refusal !== null || !parsed.ok) {
        deps.logger.warn('App sign-in page refused', {
          meta: { reason: refusal, redirectOrigin: redirectOriginOf(request.query['redirect']) },
        })
        reply.header('Content-Security-Policy', APP_PASSKEY_REFUSAL_CSP)
        return reply
          .status(400)
          .send(
            appPasskeyRefusalPage(appStrings(lang).refused.reasons[refusal ?? 'bad-purpose'], lang),
          )
      }
      let sso: readonly AppSignInSsoMethod[] = []
      try {
        sso = await deps.ssoMethods()
      } catch (error: unknown) {
        deps.logger.warn('App sign-in page: OIDC methods unavailable', {
          meta: { error: error instanceof Error ? error.message : String(error) },
        })
      }
      reply.header('Content-Security-Policy', APP_SIGNIN_CSP)
      return reply.send(
        appSignInPage({
          lang,
          cancelHref: appFlowLocation(
            parsed.request.redirect,
            { error: 'cancelled' },
            parsed.request.state,
          ),
          sso,
          redirect: parsed.request.redirect,
          passkeys: deps.passkeys() !== null,
        }),
      )
    },
  )

  fastify.post(`${APP_SIGNIN_PATH}/password`, async (request, reply) => {
    noStore(reply)
    if (limited('app-signin-password', request, reply)) return reply
    const body = PasswordBody.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ error: 'Malformed sign-in request.' })
    const app = flowOf(body.data, reply)
    if (app === null) return reply
    const directory = deps.directory()
    if (directory === null) return reply.status(503).send({ error: 'failed' })
    if (lockedOut(body.data.username, reply)) return reply
    try {
      const user = await directory.validateCredentials({
        username: body.data.username,
        password: body.data.password,
      })
      if (user === null) {
        recordAccountFailure(deps.limiters, body.data.username)
        deps.logger.warn('App sign-in refused', { meta: { error: 'invalid-credentials' } })
        return reply.status(401).send({ error: 'invalid-credentials' })
      }
      const factors: readonly SecondFactor[] = await deps.factorsOwed(user.id, 'password', request)
      if (factors.length > 0) {
        const challenge = deps.challenges.signTotpChallengeToken({
          userId: user.id,
          username: user.username,
          isAdmin: user.isAdmin,
          method: 'password',
        })
        return reply.send({ factors, challenge })
      }
      return arrive(request, reply, app, user, 'password')
    } catch (error: unknown) {
      deps.logger.error('App sign-in failed', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return reply.status(500).send({ error: 'failed' })
    }
  })

  fastify.post(`${APP_SIGNIN_PATH}/totp`, async (request, reply) => {
    noStore(reply)
    if (limited('app-signin-totp', request, reply)) return reply
    const body = TotpBody.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ error: 'Malformed sign-in request.' })
    const app = flowOf(body.data, reply)
    if (app === null) return reply
    const claims = deps.challenges.verifyTotpChallengeToken(body.data.challenge)
    if (claims === null) return reply.status(401).send({ error: 'sign-in-failed' })
    const directory = deps.directory()
    if (directory === null || directory.verifyTotp === undefined) {
      return reply.status(503).send({ error: 'failed' })
    }
    if (lockedOut(claims.username, reply)) return reply
    try {
      const verify = await directory.verifyTotp({
        userId: claims.userId,
        code: body.data.code.trim(),
      })
      if (!verify.valid) {
        recordAccountFailure(deps.limiters, claims.username)
        deps.logger.warn('App sign-in refused', {
          tags: { userId: claims.userId },
          meta: { error: 'invalid-code' },
        })
        return reply.status(401).send({ error: 'invalid-code' })
      }
      return arrive(request, reply, app, { id: claims.userId }, 'password+totp')
    } catch (error: unknown) {
      deps.logger.error('App sign-in failed', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return reply.status(500).send({ error: 'failed' })
    }
  })

  fastify.post(`${APP_SIGNIN_PATH}/passkey-begin`, async (request, reply) => {
    noStore(reply)
    if (limited('app-signin-passkey-begin', request, reply)) return reply
    const body = PasskeyBeginBody.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ error: 'Malformed sign-in request.' })
    const claims = deps.challenges.verifyTotpChallengeToken(body.data.challenge)
    if (claims === null) return reply.status(401).send({ error: 'sign-in-failed' })
    const provider = deps.passkeys()
    if (provider === null) return reply.status(503).send({ error: 'passkey-unavailable' })
    try {
      return await reply.send(await provider.beginAuthentication({ userId: claims.userId }))
    } catch (error: unknown) {
      deps.logger.error('App sign-in passkey begin failed', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return reply.status(500).send({ error: 'passkey-unavailable' })
    }
  })

  fastify.post(`${APP_SIGNIN_PATH}/passkey-verify`, async (request, reply) => {
    noStore(reply)
    if (limited('app-signin-passkey-verify', request, reply)) return reply
    const body = PasskeyVerifyBody.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ error: 'Malformed sign-in request.' })
    const app = flowOf(body.data, reply)
    if (app === null) return reply
    const claims = deps.challenges.verifyTotpChallengeToken(body.data.challenge)
    if (claims === null) return reply.status(401).send({ error: 'sign-in-failed' })
    const provider = deps.passkeys()
    if (provider === null) return reply.status(503).send({ error: 'passkey-unavailable' })
    if (lockedOut(claims.username, reply)) return reply
    try {
      const result = await provider.finishAuthentication({
        userId: claims.userId,
        response: body.data.response,
      })
      if (!result.verified) {
        recordAccountFailure(deps.limiters, claims.username)
        deps.logger.warn('App sign-in refused', {
          tags: { userId: claims.userId },
          meta: { error: 'passkey-failed' },
        })
        return reply.status(401).send({ error: 'passkey-failed' })
      }
      return arrive(request, reply, app, { id: claims.userId }, 'password+passkey')
    } catch (error: unknown) {
      deps.logger.error('App sign-in failed', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return reply.status(500).send({ error: 'failed' })
    }
  })
}
