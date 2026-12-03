import { describe, expect, it } from 'vitest'
import { findRawAuthReads } from '../check-auth-single-verifier.js'

const file = (rel: string, content: string) => ({ rel, content })

describe('check-auth-single-verifier', () => {
  it('flags a raw JWT verify in a route', () => {
    const found = findRawAuthReads([
      file('server/backend/src/api/x-route.ts', 'const p = verifier.verifyToken(token)'),
    ])
    expect(found).toHaveLength(1)
  })

  it('flags a read of the isAdmin claim of a JWT payload', () => {
    const found = findRawAuthReads([
      file('server/backend/src/api/x-route.ts', 'if (!payload.isAdmin) return deny()'),
    ])
    expect(found).toHaveLength(1)
  })

  it('does not flag a Principal or a user record reading its own isAdmin', () => {
    const found = findRawAuthReads([
      file('server/backend/src/api/x-route.ts', 'if (!principal.isAdmin || user.isAdmin) return'),
    ])
    expect(found).toEqual([])
  })

  it('skips comment lines and the allowlisted verifier', () => {
    const found = findRawAuthReads([
      file('server/backend/src/api/x-route.ts', ' * verifyToken( is gone'),
      file('server/backend/src/auth/credential-verifier.ts', 'deps.verifyToken(token)'),
    ])
    expect(found).toEqual([])
  })

  it('flags an old matcher name or scopesGrantAdmin outside authorize.ts, in any package', () => {
    const names = [
      'authorizeProcedure(',
      'authorizeAddonRoute(',
      'authorizeHubAdminRoute(',
      'authorizeCustomAction(',
      'passesAdminTier(',
      'viewerPassesAdminTier(',
      'scopesGrantAdmin(',
      'isAdminScopeSet(',
    ]
    for (const name of names) {
      expect(
        findRawAuthReads([file('server/backend/src/api/x.ts', `if (${name}scopes)) return`)]),
      ).toHaveLength(1)
      expect(
        findRawAuthReads([file('packages/addon-x/src/y.ts', `import { ${name} } from 'z'`)]),
      ).toHaveLength(1)
    }
  })

  it('flags the isAdminScopeSet alias in the verifier and in a UI package', () => {
    for (const rel of [
      'server/backend/src/auth/credential-verifier.ts',
      'packages/addon-admin-ui/src/x.tsx',
      'packages/ui-library/src/y.ts',
    ]) {
      expect(findRawAuthReads([file(rel, 'isAdmin: isAdminScopeSet(scopes),')])).toHaveLength(1)
    }
  })

  it('lets authorize.ts name them, and a package outside the backend keep its own verifyToken', () => {
    expect(
      findRawAuthReads([
        file('packages/system/src/auth/authorize.ts', 'return scopesGrantAdmin(scopes)'),
        file('packages/system/src/auth/auth-manager.ts', 'const p = jwt.verify(token, key)'),
      ]),
    ).toEqual([])
  })
})
