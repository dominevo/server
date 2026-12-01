/**
 * "A PERSON is signed in" — expressed through the ONE verifier (planning#857).
 *
 * A few surfaces turn a credential into something longer-lived or more
 * personal: the browser session cookie (`/api/auth/session`, `/api/embed-auth`),
 * the OAuth consent page, the detailed health surface. Each must accept a
 * person's LOGIN session and refuse a minted token, an account link and a
 * share link — a minted credential must not be able to grant consent or a
 * cookie on a person's behalf. That is a property of the PRINCIPAL
 * (`interactive`: the credential's provenance), so the surfaces ask the
 * verifier and read it; none parses a JWT of its own.
 */
import type { CredentialVerifier, Principal } from './credential-verifier.js'

/** A verified login session. `expiresAt` is the JWT's `exp` (epoch seconds). */
export interface PersonSession {
  readonly principal: Principal
  readonly expiresAt: number
}

/** The login session behind `token`, or `null` for anything else (no credential, minted token, link). */
export async function verifyPersonSession(
  verifier: CredentialVerifier,
  token: string | null | undefined,
): Promise<PersonSession | null> {
  const principal = await verifier.verify(token)
  if (principal === null || !principal.interactive) return null
  return { principal, expiresAt: principal.expiresAt ?? 0 }
}

/** Seconds a cookie minted from `session` may live for. */
export function remainingSeconds(session: PersonSession, nowMs: number = Date.now()): number {
  return Math.max(0, session.expiresAt - Math.floor(nowMs / 1000))
}
