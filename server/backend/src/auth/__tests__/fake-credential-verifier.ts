/**
 * A `CredentialVerifier` stand-in for route specs: a bearer maps to the
 * Principal the real verifier would return for that kind of credential, and
 * anything else authenticates nobody. Route specs never parse a JWT.
 */
import type { CredentialScope } from '@dominevo/types'
import type { CredentialVerifier, Principal } from '../credential-verifier.js'

const BASE: Principal = {
  subjectId: 'u-1',
  username: 'person',
  scopes: [],
  isAdmin: false,
  credentialId: 'session-1',
  auditTag: 'session',
  interactive: true,
  userDelegated: true,
  expiresAt: 4_102_444_800,
}

/** An admin person's login session: scope `'*'`. */
export function adminSession(overrides: Partial<Principal> = {}): Principal {
  return { ...BASE, scopes: ['*'], isAdmin: true, ...overrides }
}

/** A person's login session holding `scopes` (default: nothing). */
export function personSession(
  scopes: readonly CredentialScope[] = [],
  overrides: Partial<Principal> = {},
): Principal {
  return { ...BASE, scopes, ...overrides }
}

/** A token minted with `auth.mintToken`: not a login session, not user-delegated. */
export function mintedToken(
  scopes: readonly CredentialScope[],
  overrides: Partial<Principal> = {},
): Principal {
  return {
    ...BASE,
    username: 'token:nightly',
    scopes,
    isAdmin: scopes.includes('*'),
    credentialId: 'tok-1',
    auditTag: 'token',
    interactive: false,
    userDelegated: false,
    ...overrides,
  }
}

/** Bearer → principal; an unknown bearer authenticates nobody (`null`). */
export function fakeVerifier(principals: Readonly<Record<string, Principal>>): CredentialVerifier {
  return {
    verify: async (bearer) =>
      bearer === null || bearer === undefined ? null : (principals[bearer] ?? null),
    refusalOf: async () => null,
  }
}
