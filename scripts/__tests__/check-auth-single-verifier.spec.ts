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
})
