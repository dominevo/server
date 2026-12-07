import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { createAuthLimiters } from '../../api/core/auth-limits.js'
import { HandoffCodeService, pkceChallenge } from '../../core/auth/handoff-code.service.js'
import { APP_SIGNIN_CSP } from '../app-signin-page.js'
import { type AppSignInPasskeys, registerAppSignInRoutes } from '../app-signin-routes.js'
import { DEFAULT_AUTH_NETWORK_POLICY } from '../auth-network-policy.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import type { SecondFactor } from '../second-factors.js'

/** The hub-served app sign-in: web viewer origins and the native scheme (D1114). */

const VERIFIER = 'v'.repeat(64)
const STATE = 'viewer-state-0123456789'
const WEB = 'https://viewer.dominevo.app/auth/callback'
const NATIVE = 'dominevo://auth-callback'
const FLOW = {
  code_challenge: pkceChallenge(VERIFIER),
  code_challenge_method: 'S256',
  state: STATE,
  purpose: 'new-session',
}

interface Options {
  readonly factors?: readonly SecondFactor[]
  readonly totpValid?: boolean
  readonly passkeyVerified?: boolean
  /** Failed secrets one account may spend before the lockout (the product default is 20). */
  readonly accountFailureMax?: number
  /** Calls one client may make per route before the 429 (the spec default never trips). */
  readonly clientMax?: number
}

let open: FastifyInstance[] = []
afterEach(async () => {
  await Promise.all(open.map((f) => f.close()))
  open = []
})

function boot(opts: Options = {}) {
  const fastify = Fastify()
  open.push(fastify)
  const handoffs = new HandoffCodeService()
  const logs: string[] = []
  const log = (m: string, o?: { meta?: Record<string, unknown> }) =>
    void logs.push(`${m} ${JSON.stringify(o?.meta ?? {})}`)
  const provider: AppSignInPasskeys = {
    beginAuthentication: async () => ({ optionsJSON: { challenge: 'Y2hhbGxlbmdl' } }),
    finishAuthentication: async () => ({ verified: opts.passkeyVerified ?? true }),
  }
  registerAppSignInRoutes(fastify, {
    directory: () => ({
      validateCredentials: async ({ username, password }) =>
        username === 'alice' && password === 'right'
          ? { id: 'u-alice', username: 'alice', isAdmin: false }
          : null,
      verifyTotp: async () => ({ valid: opts.totpValid ?? true }),
    }),
    challenges: {
      signTotpChallengeToken: (claims) => `challenge:${claims.userId}:${claims.username}`,
      verifyTotpChallengeToken: (token) => {
        const [kind, userId, username] = token.split(':')
        return kind === 'challenge' && userId !== undefined && username !== undefined
          ? { userId, username, isAdmin: false }
          : null
      },
    },
    passkeys: () => provider,
    factorsOwed: async () => [...(opts.factors ?? [])],
    limiters: {
      ...createAuthLimiters(),
      accountFailures: createRateLimiter({ windowMs: 60_000, max: opts.accountFailureMax ?? 20 }),
    },
    handoffCodes: handoffs,
    ssoMethods: async () => [
      { id: 'auth-oidc/acme', label: 'Acme', startPath: '/addon/auth-oidc/acme/start' },
    ],
    webOrigins: () => ['https://viewer.dominevo.app', 'http://localhost:8099'],
    network: DEFAULT_AUTH_NETWORK_POLICY,
    limiter: createRateLimiter({ windowMs: 60_000, max: opts.clientMax ?? 1_000 }),
    logger: { info: log, warn: log, error: log },
  })
  const post = (path: string, body: Record<string, unknown>) =>
    fastify.inject({ method: 'POST', url: `/auth/app/signin/${path}`, payload: body })
  const redeem = (code: string) =>
    handoffs.redeemWithReason(code, { codeVerifier: VERIFIER, state: STATE })
  return { fastify, post, redeem, logs, handoffs }
}

const codeOf = (location: string): string => new URL(location).searchParams.get('code') ?? ''

describe('GET /auth/app/signin (redirect allow-list)', () => {
  const page = (redirect: string | undefined, extra: Record<string, string> = {}) => {
    const { fastify } = boot()
    const query = new URLSearchParams({ ...FLOW, ...(redirect ? { redirect } : {}), ...extra })
    return fastify.inject({ method: 'GET', url: `/auth/app/signin?${query.toString()}` })
  }

  it('serves the page for a listed viewer origin, with the strict CSP', async () => {
    const res = await page(WEB)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-security-policy']).toBe(APP_SIGNIN_CSP)
    expect(res.headers['content-security-policy']).toContain("connect-src 'self'")
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'")
  })

  it('serves the page for the native scheme too', async () => {
    expect((await page(NATIVE)).statusCode).toBe(200)
  })

  it.each([
    'https://evil.example/auth/callback',
    'https://viewer.dominevo.app/other',
    'https://viewer.dominevo.app/auth/callback?x=1',
    'https://*.dominevo.app/auth/callback',
  ])('refuses %s with a page that says why', async (redirect) => {
    const res = await page(redirect)
    expect(res.statusCode).toBe(400)
    expect(res.body).toContain('return address this hub does not accept')
    expect(res.body).not.toContain('data-start="/addon')
  })

  it('logs the refused redirect ORIGIN with the reason, never the full URL', async () => {
    const { fastify, logs } = boot()
    const query = new URLSearchParams({
      ...FLOW,
      redirect: 'dominevo-viewer://app/auth/callback?code=SECRET',
    })
    const res = await fastify.inject({ method: 'GET', url: `/auth/app/signin?${query.toString()}` })
    expect(res.statusCode).toBe(400)
    const line = logs.find((l) => l.startsWith('App sign-in page refused')) ?? ''
    expect(line).toContain('"reason":"bad-redirect"')
    expect(line).toContain('"redirectOrigin":"dominevo-viewer://app"')
    expect(line).not.toContain('SECRET')
    expect(line).not.toContain('/auth/callback')
  })

  it('a web redirect shows no OIDC button (that leg refuses it today); the native one keeps it', async () => {
    const web = await page(WEB)
    expect(web.statusCode).toBe(200)
    expect(web.body).not.toContain('data-start="/addon')
    expect((await page(NATIVE)).body).toContain('data-start="/addon/auth-oidc/acme/start"')
  })

  it('refuses a step-up (a device proof is native-only)', async () => {
    expect((await page(WEB, { purpose: 'step-up' })).statusCode).toBe(400)
  })
})

describe('password sign-in -> a handoff code', () => {
  it.each([
    WEB,
    NATIVE,
  ])('no factor owed: the code lands at %s and redeems with the verifier', async (redirect) => {
    const { post, redeem } = boot()
    const res = await post('password', { ...FLOW, redirect, username: 'alice', password: 'right' })
    expect(res.statusCode).toBe(200)
    const { location } = res.json<{ location: string }>()
    expect(location.startsWith(`${redirect}?`)).toBe(true)
    expect(new URL(location).searchParams.get('state')).toBe(STATE)
    expect(redeem(codeOf(location)).grant?.userId).toBe('u-alice')
  })

  it('a factor owed returns the factors and NO code', async () => {
    const { post, handoffs } = boot({ factors: ['totp', 'passkey'] })
    const res = await post('password', {
      ...FLOW,
      redirect: WEB,
      username: 'alice',
      password: 'right',
    })
    expect(res.statusCode).toBe(200)
    const body = res.json<Record<string, unknown>>()
    expect(body['factors']).toEqual(['totp', 'passkey'])
    expect(body['challenge']).toEqual(expect.any(String))
    expect(JSON.stringify(body)).not.toMatch(/code=|location/)
    expect(
      handoffs.redeemWithReason('anything', { codeVerifier: VERIFIER, state: STATE }).grant,
    ).toBeNull()
  })

  it('a wrong password mints nothing', async () => {
    const { post, logs } = boot()
    const res = await post('password', {
      ...FLOW,
      redirect: WEB,
      username: 'alice',
      password: 'nope',
    })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toEqual({ error: 'invalid-credentials' })
    expect(logs.join('\n')).not.toContain('nope')
  })

  it('an unlisted redirect is refused before any credential is checked', async () => {
    const { post } = boot()
    const res = await post('password', {
      ...FLOW,
      redirect: 'https://evil.example/auth/callback',
      username: 'alice',
      password: 'right',
    })
    expect(res.statusCode).toBe(400)
    expect(JSON.stringify(res.json())).not.toContain('code=')
  })

  it.each([
    WEB,
    NATIVE,
  ])('TOTP owed: no code until the factor is verified (%s)', async (redirect) => {
    const { post, redeem } = boot({ factors: ['totp'] })
    const first = await post('password', {
      ...FLOW,
      redirect,
      username: 'alice',
      password: 'right',
    })
    const body = first.json<{ factors: string[]; challenge: string; location?: string }>()
    expect(body.factors).toEqual(['totp'])
    expect(body.location).toBeUndefined()
    const done = await post('totp', {
      ...FLOW,
      redirect,
      challenge: body.challenge,
      code: '123456',
    })
    const { location } = done.json<{ location: string }>()
    expect(location.startsWith(`${redirect}?`)).toBe(true)
    expect(redeem(codeOf(location)).grant?.userId).toBe('u-alice')
  })

  it('a wrong TOTP code mints nothing', async () => {
    const { post } = boot({ factors: ['totp'], totpValid: false })
    const first = await post('password', {
      ...FLOW,
      redirect: WEB,
      username: 'alice',
      password: 'right',
    })
    const { challenge } = first.json<{ challenge: string }>()
    const res = await post('totp', { ...FLOW, redirect: WEB, challenge, code: '000000' })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toEqual({ error: 'invalid-code' })
  })

  it('a forged challenge is refused', async () => {
    const { post } = boot({ factors: ['totp'] })
    const res = await post('totp', { ...FLOW, redirect: WEB, challenge: 'forged', code: '123456' })
    expect(res.statusCode).toBe(401)
  })

  it.each([WEB, NATIVE])('a passkey second factor completes at %s', async (redirect) => {
    const { post, redeem } = boot({ factors: ['passkey'] })
    const first = await post('password', {
      ...FLOW,
      redirect,
      username: 'alice',
      password: 'right',
    })
    const { challenge, factors } = first.json<{ challenge: string; factors: string[] }>()
    expect(factors).toEqual(['passkey'])
    const begin = await post('passkey-begin', { challenge })
    expect(begin.json()).toHaveProperty('optionsJSON')
    const done = await post('passkey-verify', {
      ...FLOW,
      redirect,
      challenge,
      response: { id: 'cred' },
    })
    const { location } = done.json<{ location: string }>()
    expect(location.startsWith(`${redirect}?`)).toBe(true)
    expect(redeem(codeOf(location)).grant?.userId).toBe('u-alice')
  })

  it('an unverified passkey assertion mints nothing', async () => {
    const { post } = boot({ factors: ['passkey'], passkeyVerified: false })
    const first = await post('password', {
      ...FLOW,
      redirect: WEB,
      username: 'alice',
      password: 'right',
    })
    const { challenge } = first.json<{ challenge: string }>()
    const res = await post('passkey-verify', {
      ...FLOW,
      redirect: WEB,
      challenge,
      response: { id: 'c' },
    })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toEqual({ error: 'passkey-failed' })
  })
})

describe('lockout and rate limits', () => {
  const wrong = { ...FLOW, redirect: WEB, username: 'alice', password: 'nope' }

  it('the password leg locks the account after too many failures, even for the right password', async () => {
    const { post } = boot({ accountFailureMax: 2 })
    expect((await post('password', wrong)).statusCode).toBe(401)
    expect((await post('password', wrong)).statusCode).toBe(401)
    const locked = await post('password', { ...wrong, password: 'right' })
    expect(locked.statusCode).toBe(429)
    expect(locked.json()).toEqual({ error: 'too-many-attempts' })
  })

  it('the TOTP leg locks the account after too many wrong codes', async () => {
    const { post } = boot({ factors: ['totp'], totpValid: false, accountFailureMax: 2 })
    const first = await post('password', {
      ...FLOW,
      redirect: WEB,
      username: 'alice',
      password: 'right',
    })
    const { challenge } = first.json<{ challenge: string }>()
    const attempt = { ...FLOW, redirect: WEB, challenge, code: '000000' }
    expect((await post('totp', attempt)).statusCode).toBe(401)
    expect((await post('totp', attempt)).statusCode).toBe(401)
    expect((await post('totp', attempt)).statusCode).toBe(429)
  })

  it('the passkey leg locks the account after too many failed assertions', async () => {
    const { post } = boot({ factors: ['passkey'], passkeyVerified: false, accountFailureMax: 2 })
    const first = await post('password', {
      ...FLOW,
      redirect: WEB,
      username: 'alice',
      password: 'right',
    })
    const { challenge } = first.json<{ challenge: string }>()
    const attempt = { ...FLOW, redirect: WEB, challenge, response: { id: 'c' } }
    expect((await post('passkey-verify', attempt)).statusCode).toBe(401)
    expect((await post('passkey-verify', attempt)).statusCode).toBe(401)
    expect((await post('passkey-verify', attempt)).statusCode).toBe(429)
  })

  it('the per-client route limiter answers 429 with Retry-After and mints nothing', async () => {
    const { post } = boot({ clientMax: 2 })
    const ok = { ...FLOW, redirect: WEB, username: 'alice', password: 'right' }
    expect((await post('password', ok)).statusCode).toBe(200)
    expect((await post('password', ok)).statusCode).toBe(200)
    const limited = await post('password', ok)
    expect(limited.statusCode).toBe(429)
    expect(limited.headers['retry-after']).toBeDefined()
    expect(limited.json()).toEqual({ error: 'too-many-attempts' })
  })
})

describe('the minted code', () => {
  it('carries no token, a wrong verifier burns it, and it redeems only once', async () => {
    const { post, handoffs } = boot()
    const mint = async (): Promise<string> => {
      const res = await post('password', {
        ...FLOW,
        redirect: WEB,
        username: 'alice',
        password: 'right',
      })
      expect(res.body).not.toMatch(/token|refresh/i)
      return codeOf(res.json<{ location: string }>().location)
    }
    const burned = await mint()
    expect(
      handoffs.redeemWithReason(burned, { codeVerifier: 'x'.repeat(64), state: STATE }).grant,
    ).toBeNull()
    expect(
      handoffs.redeemWithReason(burned, { codeVerifier: VERIFIER, state: STATE }).grant,
    ).toBeNull()
    const code = await mint()
    const ok = handoffs.redeemWithReason(code, { codeVerifier: VERIFIER, state: STATE })
    expect(ok.grant?.purpose).toBe('new-session')
    expect(
      handoffs.redeemWithReason(code, { codeVerifier: VERIFIER, state: STATE }).grant,
    ).toBeNull()
  })
})
