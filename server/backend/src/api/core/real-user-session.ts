/**
 * The one gate in front of everything that yields a login session, or a proof
 * or credential that leads to one: handoff codes, terminal sign-in approval,
 * re-authentication, device enrollment, sign-in factors and linked sign-in
 * accounts, and the management of the caller's own sessions (D895).
 *
 * It asks `interactive`, never `userDelegated`: an account link is
 * `userDelegated` too, and with that question a link could hand itself a code
 * and redeem it for a full session of the person who linked it. What a link may
 * do on purpose (mint and manage a lone share view) is decided in
 * `auth-tokens.procedures.ts`, not here.
 */
import type { IScopedLogger } from '@dominevo/types'
import type { AuthenticatedAgent } from '../trpc/trpc.context.js'
import { trpcUserError } from '../trpc/user-error.js'

export type SessionGateCaller = Pick<AuthenticatedAgent, 'id' | 'interactive' | 'auditTag'>

/** Throws FORBIDDEN unless `user` is a person signed in through a login session. */
export type AssertRealUserSession = (user: SessionGateCaller, what: string) => void

export function createRealUserSessionGate(
  logger: Pick<IScopedLogger, 'warn'> | undefined,
): AssertRealUserSession {
  return (user, what) => {
    if (user.interactive === true) return
    logger?.warn(`${what} refused: the caller is not a login session`, {
      tags: { userId: user.id },
      meta: { reason: 'not-a-login-session', credential: user.auditTag ?? 'unknown' },
    })
    throw trpcUserError(
      'FORBIDDEN',
      'auth.session-required',
      undefined,
      'Requires a signed-in user session',
    )
  }
}
