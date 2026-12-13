/**
 * A person (D1130 grants row) mints a token narrowed to ONE capability when
 * every method it reaches is already theirs (planning#1042). All or nothing at
 * mint; re-cut on every verify.
 *
 * Disarm: make the helper's `grantsHoldRole` / admin / device checks pass, or
 * drop the grants branch of `scopesWithin` / `intersectScopes`, and these fail.
 */
import type { CredentialScope, GrantItem, UserScope } from '@dominevo/types'
import { ADMIN_SCOPE } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'
import { intersectScopes, scopesWithin } from '../scope-escalation.js'

const ALL: GrantItem = { kind: 'all-devices' }
const FACES: GrantItem = { kind: 'feature', featureId: 'analytics.faces', effect: 'grant' }

function person(...items: GrantItem[]): readonly UserScope[] {
  return [{ type: 'grants', items }]
}
function cap(target: string, access: ('view' | 'create' | 'delete')[]): CredentialScope {
  return { type: 'capability', target, access }
}

beforeEach(async () => {
  await installPolicy()
})
afterEach(removePolicy)

describe('person mints a one-capability token', () => {
  it('a baseline-only cap scope is allowed', () => {
    expect(scopesWithin([cap('apps', ['view'])], person(ALL)).ok).toBe(true)
  })

  it('a cap reaching an admin method is refused, naming the reason', () => {
    const v = scopesWithin([cap('actions', ['view'])], person(ALL))
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toContain('administrators')
  })

  it('a feature method the person lacks is refused; held, it is allowed', () => {
    const lacking = scopesWithin([cap('face-gallery', ['create'])], person(ALL))
    expect(lacking.ok).toBe(false)
    if (!lacking.ok) expect(lacking.reason).toContain('analytics.faces')
    expect(scopesWithin([cap('face-gallery', ['create'])], person(ALL, FACES)).ok).toBe(true)
  })

  it('an unknown cap, and a cap with no method at that access, are refused', () => {
    const unknown = scopesWithin([cap('no-such-cap', ['view'])], person(ALL))
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) expect(unknown.reason).toContain('no method')
    expect(scopesWithin([cap('apps', ['delete'])], person(ALL)).ok).toBe(false)
  })

  it('a device-scope cap is refused: a capability row is cross-device', () => {
    const v = scopesWithin([cap('accessories', ['view'])], person(ALL))
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toContain('device methods')
  })

  it("'*' and addon-routes stay admin-only", () => {
    expect(scopesWithin([ADMIN_SCOPE], person(ALL)).ok).toBe(false)
    expect(scopesWithin([{ type: 'addon-routes', access: ['view'] }], person(ALL)).ok).toBe(false)
  })
})

describe('verify re-cuts the token to the person', () => {
  it('keeps the scope while reachable, drops it entirely once the feature is revoked', () => {
    const scope = cap('face-gallery', ['create'])
    expect(intersectScopes([scope], person(ALL, FACES))).toEqual([scope])
    expect(intersectScopes([scope], person(ALL))).toEqual([])
  })

  it('keeps a baseline cap scope and drops an admin-reaching one', () => {
    expect(intersectScopes([cap('apps', ['view'])], person(ALL))).toHaveLength(1)
    expect(intersectScopes([cap('actions', ['view'])], person(ALL))).toEqual([])
  })
})

describe('legacy rows keep their behaviour', () => {
  const legacy: UserScope = { type: 'capability', target: 'actions', access: ['view', 'create'] }

  it('a held capability row still covers the same target, and only its access', () => {
    expect(scopesWithin([cap('actions', ['view'])], [legacy]).ok).toBe(true)
    expect(scopesWithin([cap('actions', ['delete'])], [legacy]).ok).toBe(false)
    expect(scopesWithin([cap('apps', ['view'])], [legacy]).ok).toBe(false)
  })

  it('intersect keeps only the flavours the legacy subject holds, and none for another target', () => {
    expect(intersectScopes([cap('actions', ['view', 'delete'])], [legacy])).toEqual([
      cap('actions', ['view']),
    ])
    expect(intersectScopes([cap('apps', ['view'])], [legacy])).toEqual([])
  })

  it('an admin holder may mint anything', () => {
    expect(scopesWithin([cap('actions', ['view'])], [ADMIN_SCOPE]).ok).toBe(true)
  })
})
