/**
 * The decisions the raw routes and the custom-action tier now ask the ONE
 * matcher (planning#857): an admin-only HTTP route, a custom action's level,
 * and the admin tier of a path.
 *
 * Disarm: make `authorizeHubAdminRoute` read the grant list instead of
 * `scopesGrantAdmin` and the viewer case below passes; drop the share check
 * and the share-view case passes.
 */
import { describe, expect, it } from 'vitest'
import { verifyPersonSession } from '../../../auth/person-session.js'
import {
  adminSession,
  fakeVerifier,
  mintedToken,
  personSession,
} from '../../../auth/__tests__/fake-credential-verifier.js'
import {
  authorizeCustomAction,
  authorizeHubAdminRoute,
  passesAdminTier,
} from '../principal-authorization.js'

const ADMIN = ['*'] as const
const VIEWER = [{ type: 'viewer' as const, allow: '*' as const, block: [], features: [] }]
const SHARE = [
  { type: 'share-view' as const, grant: { kind: 'grid-view' as const, deviceIds: [5] } },
]

describe('authorizeHubAdminRoute', () => {
  it('serves the admin scope and refuses a viewer, a share link and nothing', () => {
    expect(authorizeHubAdminRoute(ADMIN)).toBe(true)
    expect(authorizeHubAdminRoute(VIEWER)).toBe(false)
    expect(authorizeHubAdminRoute(SHARE)).toBe(false)
    expect(authorizeHubAdminRoute([])).toBe(false)
  })
})

describe('authorizeCustomAction', () => {
  it('public and protected are open to any scope set, admin needs the admin scope', () => {
    expect(authorizeCustomAction(VIEWER, 'public')).toBe(true)
    expect(authorizeCustomAction(VIEWER, 'protected')).toBe(true)
    expect(authorizeCustomAction(VIEWER, 'admin')).toBe(false)
    expect(authorizeCustomAction(ADMIN, 'admin')).toBe(true)
  })
})

describe('passesAdminTier', () => {
  it('the admin scope passes any path, a viewer without the feature passes none', () => {
    expect(passesAdminTier(ADMIN, 'auth.listSessions')).toBe(true)
    expect(passesAdminTier(VIEWER, 'auth.listSessions')).toBe(false)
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
