import type { IUserPasskeysProvider } from '@dominevo/types'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { HandoffCodeService, pkceChallenge } from '../../core/auth/handoff-code.service.js'
import { DEFAULT_AUTH_NETWORK_POLICY } from '../auth-network-policy.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import { SIGNIN_APPROVAL_CSP } from '../signin-approval-page.js'
import { registerSignInApprovalRoutes } from '../signin-approval-routes.js'
import { SIGNIN_APPROVAL_TTL_MS, SignInApprovals } from '../signin-approvals.js'

/** The hub page that approves a sign-in started on another screen (planning#895). */

const VERIFIER = 'p'.repeat(64)
const CHALLENGE = pkceChallenge(VERIFIER)

interface Options {
  /** Who the passkey on the approving device belongs to. */
  readonly passkeyUser?: string | null
  readonly verified?: boolean
  readonly noProvider?: boolean
  readonly max?: number
}

let open: FastifyInstance[] = []
afterEach(async () => {
  await Promise.all(open.map((f) => f.close()))
  open = []
})

function boot(opts: Options = {}) {
  const fastify = Fastify()
  open.push(fastify)
  let at = 5_000_000
  const approvals = new SignInApprovals(() => at)
  const handoffs = new HandoffCodeService(() => at)
  const logs: string[] = []
  const provider = {
    beginDiscoverableAuthentication: async () => ({
      optionsJSON: { challenge: 'Y2hhbGxlbmdl', allowCredentials: [] },
    }),
    finishDiscoverableAuthentication: async () => ({
      verified: opts.verified ?? true,
      userId: opts.passkeyUser === undefined ? 'u-alice' : opts.passkeyUser,
    }),
  } as unknown as IUserPasskeysProvider
  registerSignInApprovalRoutes(fastify, {
    approvals,
    passkeys: () => (opts.noProvider === true ? null : provider),
    handoffCodes: handoffs,
    network: DEFAULT_AUTH_NETWORK_POLICY,
    limiter: createRateLimiter({ windowMs: 60_000, max: opts.max ?? 1_000 }),
    logger: {
      warn: (m, o) => void logs.push(`warn ${m} ${JSON.stringify(o?.meta ?? {})}`),
      info: (m, o) => void logs.push(`info ${m} ${JSON.stringify(o?.meta ?? {})}`),
    },
  })
  // The code the asking screen shows; the approver types it (default: the right one).
  let shown = ''
  const ask = () => {
    const made = approvals.create({
      userId: 'u-alice',
      username: 'alice',
      challengeToken: 'login-challenge',
      codeChallenge: CHALLENGE,
      clientIp: '192.168.1.20',
      userAgent: 'Firefox on Linux',
    })
    shown = made.matchCode
    return made
  }
  const post = (path: string, approve: string, extra: Record<string, unknown> = {}) =>
    fastify.inject({
      method: 'POST',
      url: `/auth/signin-approval${path}`,
      payload: { approve, code: shown, ...extra },
    })
  return {
    fastify,
    approvals,
    handoffs,
    logs,
    ask,
    post,
    advance: (ms: number) => {
      at += ms
    },
  }
}

describe('GET /auth/signin-approval', () => {
  it('shows the account, address, device and match code under a tight CSP, and carries only the token', async () => {
    const { fastify, ask } = boot()
    const { token, matchCode } = ask()
    const res = await fastify.inject({
      method: 'GET',
      url: `/auth/signin-approval?approve=${token}`,
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-security-policy']).toBe(SIGNIN_APPROVAL_CSP)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toContain('alice')
    expect(res.body).toContain('192.168.1.20')
    expect(res.body).toContain('Firefox on Linux')
    // The page must NOT show the match code: the approver types what the PC shows.
    expect(res.body).not.toContain(matchCode)
    expect(res.body).toContain('id="code"')
    expect(res.body).toContain(`data-approve="${token}"`)
    expect(res.body).not.toContain(CHALLENGE)
    expect(res.body).not.toMatch(/<script src|<link /)
  })

  it('is a sentence, with no script, for an unknown or expired request - and logs it', async () => {
    const { fastify, ask, advance, logs } = boot()
    const { token } = ask()
    advance(SIGNIN_APPROVAL_TTL_MS + 1)
    for (const url of [
      `/auth/signin-approval?approve=${token}`,
      '/auth/signin-approval?approve=nope',
      '/auth/signin-approval',
    ]) {
      const res = await fastify.inject({ method: 'GET', url })
      expect(res.statusCode).toBe(400)
      expect(res.body).not.toContain('<script')
    }
    expect(logs.filter((l) => l.includes('page refused'))).toHaveLength(3)
  })
})

describe('approving from the public origin', () => {
  it('the right user approves: a PKCE-bound handoff code reaches only the asker, who redeems it with the verifier', async () => {
    const { ask, post, approvals, handoffs } = boot()
    const { token } = ask()
    expect((await post('/begin', token)).statusCode).toBe(200)
    const done = await post('/finish', token, { response: { id: 'cred' } })
    expect(done.statusCode).toBe(200)
    const polled = approvals.poll(token, CHALLENGE)
    expect(polled.state).toBe('approved')
    if (polled.state !== 'approved') return
    // The token alone (no verifier) never yields a session:
    expect(handoffs.redeem(polled.code, {})).toBeNull()
  })

  it('the code redeems with the verifier, as a new session for the right user', async () => {
    const { ask, post, approvals, handoffs } = boot()
    const { token } = ask()
    await post('/finish', token, { response: { id: 'cred' } })
    const polled = approvals.poll(token, CHALLENGE)
    if (polled.state !== 'approved') throw new Error('not approved')
    expect(handoffs.redeem(polled.code, { codeVerifier: VERIFIER })).toMatchObject({
      userId: 'u-alice',
      purpose: 'new-session',
      authMethod: 'passkey',
    })
  })

  it('a passkey of ANOTHER user is refused: 403, no code, the asker is told `refused`', async () => {
    const { ask, post, approvals, handoffs, logs } = boot({ passkeyUser: 'u-mallory' })
    const { token } = ask()
    const res = await post('/finish', token, { response: { id: 'cred' } })
    expect(res.statusCode).toBe(403)
    expect(handoffs.pendingCount).toBe(0)
    expect(approvals.poll(token, CHALLENGE)).toEqual({ state: 'refused' })
    expect(logs.some((l) => l.includes('wrong user'))).toBe(true)
  })

  it('a wrong match code at /begin is refused, burns the request and is logged', async () => {
    const { ask, post, approvals, handoffs, logs } = boot()
    const { token } = ask()
    const res = await post('/begin', token, { code: 'ZZZZZZ' })
    expect(res.statusCode).toBe(403)
    expect(approvals.poll(token, CHALLENGE)).toEqual({ state: 'refused' })
    expect(handoffs.pendingCount).toBe(0)
    expect(logs.some((l) => l.includes('wrong match code'))).toBe(true)
  })

  it('a wrong match code cannot be skipped by going straight to /finish', async () => {
    const { ask, post, approvals, handoffs, logs } = boot()
    const { token } = ask()
    const res = await post('/finish', token, { code: 'ZZZZZZ', response: { id: 'cred' } })
    expect(res.statusCode).toBe(403)
    expect(handoffs.pendingCount).toBe(0)
    expect(approvals.poll(token, CHALLENGE)).toEqual({ state: 'refused' })
    expect(logs.some((l) => l.includes('wrong match code'))).toBe(true)
  })

  it('logs who approved: the user id and the approving address', async () => {
    const { ask, post, logs } = boot()
    const { token } = ask()
    await post('/finish', token, { response: { id: 'cred' } })
    const line = logs.find((l) => l.startsWith('info Sign-in approved'))
    expect(line).toContain('u-alice')
    expect(line).toContain('approverIp')
  })

  it('a second approval is refused and mints nothing more', async () => {
    const { ask, post, handoffs } = boot()
    const { token } = ask()
    expect((await post('/finish', token, { response: { id: 'cred' } })).statusCode).toBe(200)
    expect((await post('/finish', token, { response: { id: 'cred' } })).statusCode).toBe(400)
    expect(handoffs.pendingCount).toBe(1)
  })

  it('an expired request cannot be approved', async () => {
    const { ask, post, advance, handoffs } = boot()
    const { token } = ask()
    advance(SIGNIN_APPROVAL_TTL_MS + 1)
    expect((await post('/begin', token)).statusCode).toBe(400)
    expect((await post('/finish', token, { response: { id: 'cred' } })).statusCode).toBe(400)
    expect(handoffs.pendingCount).toBe(0)
  })

  it('a failed assertion approves nothing and leaves the request open', async () => {
    const { ask, post, approvals } = boot({ verified: false })
    const { token } = ask()
    expect((await post('/finish', token, { response: { id: 'cred' } })).statusCode).toBe(401)
    expect(approvals.poll(token, CHALLENGE)).toEqual({ state: 'pending' })
  })

  it('Deny tells the asker `refused`, once', async () => {
    const { ask, post, approvals } = boot()
    const { token } = ask()
    expect((await post('/deny', token)).statusCode).toBe(200)
    expect(approvals.poll(token, CHALLENGE)).toEqual({ state: 'refused' })
    expect((await post('/deny', token)).statusCode).toBe(400)
  })

  it('answers 503 when no passkey provider is up', async () => {
    const { ask, post } = boot({ noProvider: true })
    const { token } = ask()
    expect((await post('/begin', token)).statusCode).toBe(503)
  })

  it('is rate limited per client', async () => {
    const { ask, post } = boot({ max: 2 })
    const { token } = ask()
    await post('/deny', 'x')
    await post('/deny', 'x')
    expect((await post('/deny', token)).statusCode).toBe(429)
  })
})
