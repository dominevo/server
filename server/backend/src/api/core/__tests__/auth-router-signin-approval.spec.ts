/* eslint-disable @typescript-eslint/no-unsafe-assignment -- mock factories cross typed boundaries */
import { staticJwtSigningKey } from '@dominevo/server/system'
import { beforeEach, describe, expect, it } from 'vitest'
import { SignInApprovals } from '../../../auth/signin-approvals.js'
import { AuthService } from '../../../core/auth/auth.service.js'
import { HandoffCodeService, pkceChallenge } from '../../../core/auth/handoff-code.service.js'
import type { TrpcContext } from '../../trpc/trpc.context.js'
import { createAuthLimiters } from '../auth-limits.js'
import { createAuthRouter } from '../auth.router.js'

/** Cross-device sign-in approval, the asking side (planning#895). */

const ALICE = {
  id: 'u-1',
  username: 'alice',
  isAdmin: false,
  allowedProviders: '*',
  allowedDevices: {},
  scopes: [],
}
const VERIFIER = 'v'.repeat(64)
const CHALLENGE = pkceChallenge(VERIFIER)
const PUBLIC = 'https://hub.example.test'

function boot(
  publicEndpoint: string | null,
  options: { readonly rpId?: string; readonly source?: string } = {},
) {
  const auth = new AuthService(
    { get: () => undefined, update: () => undefined } as never,
    undefined,
    staticJwtSigningKey('unit-test-secret'),
  )
  const approvals = new SignInApprovals()
  const handoffs = new HandoffCodeService()
  const logs: string[] = []
  const logger = {
    info: (m: string, o?: { meta?: unknown }) => logs.push(`${m} ${JSON.stringify(o?.meta ?? {})}`),
    warn: (m: string, o?: { meta?: unknown }) => logs.push(`${m} ${JSON.stringify(o?.meta ?? {})}`),
    error: () => undefined,
    debug: () => undefined,
  }
  const registry = {
    getSingleton: (n: string) => {
      if (n === 'user-management') return { listUsers: async () => [ALICE] }
      if (n === 'local-network') {
        return {
          getAddresses: async () => ({
            roles: {
              publicEndpoint: {
                resolved: publicEndpoint,
                source: options.source ?? (publicEndpoint === null ? 'none' : 'flagged'),
              },
              appConnections: { resolved: [] },
            },
            endpoints: [],
          }),
        }
      }
      return null
    },
    getCollection: () => [],
    isProviderDisabled: () => false,
    getCollectionEntries: (cap: string) =>
      cap === 'login-method'
        ? [
            [
              'auth-webauthn',
              {
                getLoginMethods: async () => [
                  {
                    kind: 'passkey',
                    id: 'auth-webauthn/passkey-login',
                    label: 'Passkey',
                    stage: 'second-factor',
                    rpId: options.rpId ?? 'example.test',
                    origin: null,
                  },
                ],
              },
            ],
          ]
        : [],
  }
  const router = createAuthRouter(auth, registry as never, null, handoffs, undefined, null, {
    signInApprovals: approvals,
    limiters: createAuthLimiters(),
    logger: logger as never,
  })
  const ctx: TrpcContext = {
    user: null,
    req: {
      headers: { 'user-agent': 'Firefox on Linux' },
      socket: { remoteAddress: '127.0.0.1' },
    } as never,
  }
  const caller = router.createCaller(ctx)
  const challengeToken = auth.signTotpChallengeToken({
    userId: 'u-1',
    username: 'alice',
    isAdmin: false,
    method: 'password',
  })
  return { auth, approvals, handoffs, caller, challengeToken, logs }
}

describe('auth.router - cross-device sign-in approval', () => {
  let t: ReturnType<typeof boot>
  beforeEach(() => {
    t = boot(PUBLIC)
  })

  it('is available only when the hub has a public endpoint', async () => {
    expect(await t.caller.signInApprovalInfo()).toEqual({ available: true })
    expect(await boot(null).caller.signInApprovalInfo()).toEqual({ available: false })
  })

  it('is NOT available when the public endpoint is a LAN address the passkey cannot run on', async () => {
    for (const lan of [
      'https://192.168.1.9:4443',
      'https://[fd00::1]:4443',
      'http://hub.local:4443',
    ]) {
      expect(await boot(lan, { source: 'auto' }).caller.signInApprovalInfo()).toEqual({
        available: false,
      })
    }
  })

  it('is NOT available when the public domain is outside the passkey rpId', async () => {
    const other = boot('https://hub.other.example', { source: 'flagged' })
    expect(await other.caller.signInApprovalInfo()).toEqual({ available: false })
    await expect(
      other.caller.startSignInApproval({
        challengeToken: other.challengeToken,
        codeChallenge: CHALLENGE,
      }),
    ).rejects.toThrow()
    expect(other.approvals.pendingCount).toBe(0)
  })

  it('is available on the rpId itself and on a subdomain of it', async () => {
    expect(await boot('https://example.test').caller.signInApprovalInfo()).toEqual({
      available: true,
    })
    expect(await boot(PUBLIC).caller.signInApprovalInfo()).toEqual({ available: true })
  })

  it('starts a request: a link on the PUBLIC origin carrying only the token, plus the match code', async () => {
    const started = await t.caller.startSignInApproval({
      challengeToken: t.challengeToken,
      codeChallenge: CHALLENGE,
    })
    const url = new URL(started.approvalUrl)
    expect(url.origin).toBe(PUBLIC)
    expect(url.pathname).toBe('/auth/signin-approval')
    expect([...url.searchParams.keys()]).toEqual(['approve'])
    expect(started.approvalUrl).not.toContain(t.challengeToken)
    expect(started.approvalUrl).not.toContain(CHALLENGE)
    expect(started.matchCode).toMatch(/^[A-Z2-9]{6}$/)
    expect(t.approvals.view(url.searchParams.get('approve') ?? '')).toMatchObject({
      username: 'alice',
      clientIp: '127.0.0.1',
      userAgent: 'Firefox on Linux',
    })
  })

  it('refuses to start without a public endpoint, and with a bad login challenge', async () => {
    const bare = boot(null)
    await expect(
      bare.caller.startSignInApproval({
        challengeToken: bare.challengeToken,
        codeChallenge: CHALLENGE,
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining('public') })
    await expect(
      t.caller.startSignInApproval({ challengeToken: 'garbage', codeChallenge: CHALLENGE }),
    ).rejects.toThrow()
  })

  it('poll: pending, then approved hands over a code that redeems ONLY with the verifier', async () => {
    const started = await t.caller.startSignInApproval({
      challengeToken: t.challengeToken,
      codeChallenge: CHALLENGE,
    })
    const token = new URL(started.approvalUrl).searchParams.get('approve') ?? ''
    expect(await t.caller.pollSignInApproval({ token, codeChallenge: CHALLENGE })).toEqual({
      state: 'pending',
    })
    t.approvals.approve(
      token,
      'u-1',
      started.matchCode,
      (codeChallenge) =>
        t.handoffs.create('u-1', { purpose: 'new-session', codeChallenge, authMethod: 'passkey' })
          .code,
    )
    const polled = await t.caller.pollSignInApproval({ token, codeChallenge: CHALLENGE })
    if (polled.state !== 'approved') throw new Error('not approved')
    // The token alone - no verifier - never yields a session.
    await expect(t.caller.redeemHandoffCode({ code: polled.code })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    })
  })

  it('poll then redeem with the verifier opens the session of the approved user', async () => {
    const started = await t.caller.startSignInApproval({
      challengeToken: t.challengeToken,
      codeChallenge: CHALLENGE,
    })
    const token = new URL(started.approvalUrl).searchParams.get('approve') ?? ''
    t.approvals.approve(
      token,
      'u-1',
      started.matchCode,
      (codeChallenge) =>
        t.handoffs.create('u-1', { purpose: 'new-session', codeChallenge, authMethod: 'passkey' })
          .code,
    )
    const polled = await t.caller.pollSignInApproval({ token, codeChallenge: CHALLENGE })
    if (polled.state !== 'approved') throw new Error('not approved')
    const session = await t.caller.redeemHandoffCode({ code: polled.code, codeVerifier: VERIFIER })
    expect(session.user.id).toBe('u-1')
    expect(t.logs.some((l) => l.includes('approved') && l.includes('u-1'))).toBe(true)
  })

  it('a poll that does not hold the PKCE challenge is told `expired`', async () => {
    const started = await t.caller.startSignInApproval({
      challengeToken: t.challengeToken,
      codeChallenge: CHALLENGE,
    })
    const token = new URL(started.approvalUrl).searchParams.get('approve') ?? ''
    expect(
      await t.caller.pollSignInApproval({ token, codeChallenge: pkceChallenge('w'.repeat(64)) }),
    ).toEqual({ state: 'expired' })
  })

  it('a denied request is `refused` and logged; a vanished one is `expired` and logged', async () => {
    const started = await t.caller.startSignInApproval({
      challengeToken: t.challengeToken,
      codeChallenge: CHALLENGE,
    })
    const token = new URL(started.approvalUrl).searchParams.get('approve') ?? ''
    t.approvals.refuse(token)
    expect(await t.caller.pollSignInApproval({ token, codeChallenge: CHALLENGE })).toEqual({
      state: 'refused',
    })
    expect(await t.caller.pollSignInApproval({ token, codeChallenge: CHALLENGE })).toEqual({
      state: 'expired',
    })
    expect(t.logs.some((l) => l.includes('refused'))).toBe(true)
    expect(t.logs.some((l) => l.includes('expired'))).toBe(true)
  })
})
