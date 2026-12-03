/**
 * The decisions the raw routes and the custom-action tier now ask the ONE
 * matcher (planning#857): an admin-only HTTP route, a custom action's level,
 * and the admin tier of a path.
 *
 * Disarm: make the hub-route target read the grant list instead of
 * the admin-scope test and the viewer case below passes; drop the share check
 * and the share-view case passes.
 */
import type { CredentialScope } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { verifyPersonSession } from '../../../auth/person-session.js'
import {
  adminSession,
  fakeVerifier,
  mintedToken,
  personSession,
} from '../../../auth/__tests__/fake-credential-verifier.js'
import { authorize, type CustomActionLevel } from '@dominevo/server/system'

const asPrincipal = (scopes: readonly CredentialScope[], interactive: boolean) => ({
  subjectId: 'u',
  scopes,
  isAdmin: scopes.includes('*'),
  interactive,
})
const hubAdminRoute = (scopes: readonly CredentialScope[]): boolean =>
  authorize(asPrincipal(scopes, false), { kind: 'hub-route', tier: 'admin' }).ok
const adminTier = (scopes: readonly CredentialScope[], path: string): boolean =>
  authorize(asPrincipal(scopes, false), { kind: 'admin-tier', path }).ok

const ADMIN = ['*'] as const
const VIEWER = [{ type: 'viewer' as const, allow: '*' as const, block: [], features: [] }]
const SHARE = [
  { type: 'share-view' as const, grant: { kind: 'grid-view' as const, deviceIds: [5] } },
]

describe('authorize hub-route admin', () => {
  it('serves the admin scope and refuses a viewer, a share link and nothing', () => {
    expect(hubAdminRoute(ADMIN)).toBe(true)
    expect(hubAdminRoute(VIEWER)).toBe(false)
    expect(hubAdminRoute(SHARE)).toBe(false)
    expect(hubAdminRoute([])).toBe(false)
  })
})

describe('authorize custom-action', () => {
  const run = (
    scopes: readonly CredentialScope[],
    level: CustomActionLevel,
    personSession: boolean,
  ) =>
    authorize(asPrincipal(scopes, personSession), {
      kind: 'custom-action',
      addonId: 'x',
      level,
    }).ok

  it('public and viewer are open to a person session, admin needs the admin scope', () => {
    expect(run(VIEWER, 'public', true)).toBe(true)
    expect(run(VIEWER, 'viewer', true)).toBe(true)
    expect(run(VIEWER, 'admin', true)).toBe(false)
    expect(run(ADMIN, 'admin', false)).toBe(true)
  })

  it('protected is refused a non-admin person session, kept for admin and every other principal (planning#857)', () => {
    expect(run(VIEWER, 'protected', true)).toBe(false)
    expect(run([], 'protected', true)).toBe(false)
    expect(run(ADMIN, 'protected', false)).toBe(true)
    // a token or agent with its own scopes is not a person session
    expect(run(VIEWER, 'protected', false)).toBe(true)
  })
})

describe('authorize admin-tier', () => {
  it('the admin scope passes any path, a viewer without the feature passes none', () => {
    expect(adminTier(ADMIN, 'auth.listSessions')).toBe(true)
    expect(adminTier(VIEWER, 'auth.listSessions')).toBe(false)
  })
})

describe('verifyPersonSession', () => {
  const verifier = fakeVerifier({
    admin: adminSession(),
    viewer: personSession(),
    minted: mintedToken(['*']),
  })

  it('accepts a login session, whatever its role', async () => {
    expect((await verifyPersonSession(verifier, 'admin'))?.principal.isAdmin).toBe(true)
    expect(await verifyPersonSession(verifier, 'viewer')).not.toBeNull()
  })

  it('refuses a minted admin token, an unknown bearer and no bearer', async () => {
    expect(await verifyPersonSession(verifier, 'minted')).toBeNull()
    expect(await verifyPersonSession(verifier, 'nope')).toBeNull()
    expect(await verifyPersonSession(verifier, undefined)).toBeNull()
  })
})
