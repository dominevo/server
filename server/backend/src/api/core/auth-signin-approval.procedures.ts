/**
 * The asking side of a cross-device sign-in approval (planning#895).
 *
 * A passkey registered on the public domain cannot run at a LAN address, so the
 * second-factor screen can ask the person to approve on the public origin
 * instead. Three PUBLIC procedures, no new Moleculer action:
 *
 *  - `signInApprovalInfo`   - may this hub offer it at all (a public endpoint exists)
 *  - `startSignInApproval`  - password-passed `challengeToken` + the screen's PKCE
 *    challenge -> a one-shot link on the public origin, and the match code
 *  - `pollSignInApproval`   - pending | approved(code) | refused | expired
 *
 * The approval itself happens on a hub page (`auth/signin-approval-routes.ts`).
 * `approved` carries a handoff code bound to the PKCE challenge: the screen
 * redeems it through the existing `auth.redeemHandoffCode` with its verifier, so
 * the link, the token and the code together never yield a session.
 */
import type { CapabilityRegistry } from '@dominevo/server/system'
import type { IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import { approvalOrigin } from '../../auth/signin-approval-origin.js'
import { SIGNIN_APPROVAL_PARAM, SIGNIN_APPROVAL_PATH } from '../../auth/signin-approval-routes.js'
import type { SignInApprovals } from '../../auth/signin-approvals.js'
import type { AuthService } from '../../core/auth/auth.service.js'
import type { TrpcRequest } from '../trpc/trpc.context.js'
import type { publicProcedure } from '../trpc/trpc.middleware.js'
import { trpcUserError } from '../trpc/user-error.js'

const CodeChallengeInput = z.string().min(43).max(128)

const StartOutputSchema = z.object({
  token: z.string(),
  approvalUrl: z.string(),
  matchCode: z.string(),
  expiresAt: z.number(),
})

const PollOutputSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('pending') }),
  z.object({ state: z.literal('approved'), code: z.string() }),
  z.object({ state: z.literal('refused') }),
  z.object({ state: z.literal('expired') }),
])

export interface SignInApprovalProcedureDeps {
  readonly approvals: SignInApprovals
  readonly auth: Pick<AuthService, 'verifyTotpChallengeToken'>
  readonly registry: CapabilityRegistry | null
  /** Info: public, loose. */
  readonly infoProcedure: typeof publicProcedure
  /** Start: opens an entry - tight. */
  readonly startProcedure: typeof publicProcedure
  /** Poll: every few seconds while the screen waits. */
  readonly pollProcedure: typeof publicProcedure
  readonly logger?: IScopedLogger
  /** The requester as the hub sees it. */
  readonly requesterOf: (req: TrpcRequest | undefined) => {
    readonly ip: string | null
    readonly userAgent: string | null
  }
}

const publicOrigin = approvalOrigin

export function createSignInApprovalProcedures(deps: SignInApprovalProcedureDeps) {
  return {
    /** PUBLIC - whether the second-factor screen may offer "approve from another device". */
    signInApprovalInfo: deps.infoProcedure
      .input(z.void())
      .output(z.object({ available: z.boolean() }))
      .query(async () => ({ available: (await publicOrigin(deps.registry)) !== null })),

    /** PUBLIC - open an approval request for a password-passed login challenge. */
    startSignInApproval: deps.startProcedure
      .input(z.object({ challengeToken: z.string().min(1), codeChallenge: CodeChallengeInput }))
      .output(StartOutputSchema)
      .mutation(async ({ input, ctx }) => {
        const claims = deps.auth.verifyTotpChallengeToken(input.challengeToken)
        if (!claims) {
          throw trpcUserError(
            'UNAUTHORIZED',
            'auth.login-challenge-expired',
            undefined,
            'Invalid or expired login challenge — please re-enter your password',
          )
        }
        const origin = await publicOrigin(deps.registry)
        if (origin === null) {
          throw trpcUserError(
            'PRECONDITION_FAILED',
            'auth.signin-approval-unavailable',
            undefined,
            'Sign-in approval needs the hub to have a public endpoint',
          )
        }
        const requester = deps.requesterOf(ctx.req)
        const made = deps.approvals.create({
          userId: claims.userId,
          username: claims.username,
          challengeToken: input.challengeToken,
          codeChallenge: input.codeChallenge,
          clientIp: requester.ip,
          userAgent: requester.userAgent,
        })
        const url = new URL(SIGNIN_APPROVAL_PATH, origin)
        url.searchParams.set(SIGNIN_APPROVAL_PARAM, made.token)
        return {
          token: made.token,
          approvalUrl: url.toString(),
          matchCode: made.matchCode,
          expiresAt: made.expiresAt,
        }
      }),

    /** PUBLIC - the asking screen's bounded poll. Needs the PKCE challenge it started with. */
    pollSignInApproval: deps.pollProcedure
      .input(z.object({ token: z.string().min(1).max(256), codeChallenge: CodeChallengeInput }))
      .output(PollOutputSchema)
      .mutation(({ input }) => {
        const polled = deps.approvals.poll(input.token, input.codeChallenge)
        if (polled.state === 'approved') {
          deps.logger?.info('Sign-in approval approved', {
            meta: { state: 'approved', userId: polled.userId },
          })
          return { state: 'approved' as const, code: polled.code }
        }
        if (polled.state === 'refused' || polled.state === 'expired') {
          deps.logger?.info(`Sign-in approval ${polled.state}`, { meta: { state: polled.state } })
        }
        return polled
      }),
  }
}
