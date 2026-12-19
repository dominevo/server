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
import { intersectScopes, scopesWithin as within } from '../scope-escalation.js'

// The shipped list is empty; the reach rules run with a list naming the caps tried.
const LISTED: ReadonlySet<string> = new Set([
  'apps',
  'actions',
  'face-gallery',
  'no-such-cap',
  'accessories',
])
const scopesWithin = (
  requested: readonly CredentialScope[],
  held: readonly CredentialScope[],
): ReturnType<typeof within> => within(requested, held, undefined, LISTED)
const recut = (token: readonly CredentialScope[], held: readonly UserScope[]): CredentialScope[] =>
  intersectScopes(token, held, undefined, LISTED)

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

describe('the closed allowlist', () => {
  it('refuses apps and addon-pages at mint with the shipped list', () => {
    for (const target of ['apps', 'addon-pages']) {
      const v = within([cap(target, ['view'])], person(ALL))
      expect(v.ok).toBe(false)
      if (!v.ok) expect(v.reason).toContain('not one a person may narrow')
    }
  })

  it('mints notification-buckets at every access with the shipped list (planning#1042)', () => {
    for (const access of ['view', 'create', 'delete'] as const) {
      expect(within([cap('notification-buckets', [access])], person(ALL)).ok).toBe(true)
    }
  })

  it('mints calendars-read for a person who holds calendars.view (default) and not for one revoked it, with the shipped list (planning#1364)', () => {
    const CALENDARS: GrantItem = { kind: 'feature', featureId: 'calendars.view', effect: 'grant' }
    const REVOKED: GrantItem = { kind: 'feature', featureId: 'calendars.view', effect: 'revoke' }
    // A plain person holds it by default (a viewer default); an explicit revoke removes it.
    expect(within([cap('calendars-read', ['view'])], person(ALL)).ok).toBe(true)
    const lacking = within([cap('calendars-read', ['view'])], person(ALL, REVOKED))
    expect(lacking.ok).toBe(false)
    if (!lacking.ok) expect(lacking.reason).toContain('calendars.view')
    expect(within([cap('calendars-read', ['view'])], person(ALL, CALENDARS)).ok).toBe(true)
    // The aggregator itself stays administrators-only.
    expect(within([cap('calendars', ['view'])], person(ALL, CALENDARS)).ok).toBe(false)
  })

  it('mints notification-own-history, and not notification-rules, with the shipped list (planning#1344)', () => {
    expect(within([cap('notification-own-history', ['view'])], person(ALL)).ok).toBe(true)
    // Its sibling holds admin reads: a person never carries that cap.
    const rules = within([cap('notification-rules', ['view'])], person(ALL))
    expect(rules.ok).toBe(false)
    if (!rules.ok) expect(rules.reason).toContain('not one a person may narrow')
  })

  it('a listed cap passes; the same cap off the list is refused', () => {
    expect(within([cap('apps', ['view'])], person(ALL), undefined, new Set(['apps'])).ok).toBe(true)
    expect(within([cap('apps', ['view'])], person(ALL), undefined, new Set()).ok).toBe(false)
  })

  it('verify drops a scope whose cap left the list', () => {
    const scope = cap('apps', ['view'])
    expect(intersectScopes([scope], person(ALL), undefined, new Set(['apps']))).toEqual([scope])
    expect(intersectScopes([scope], person(ALL), undefined, new Set())).toEqual([])
  })
})

describe('verify re-cuts the token to the person', () => {
  it('keeps the scope while reachable, drops it entirely once the feature is revoked', () => {
    const scope = cap('face-gallery', ['create'])
    expect(recut([scope], person(ALL, FACES))).toEqual([scope])
    expect(recut([scope], person(ALL))).toEqual([])
  })

  it('keeps a baseline cap scope and drops an admin-reaching one', () => {
    expect(recut([cap('apps', ['view'])], person(ALL))).toHaveLength(1)
    expect(recut([cap('actions', ['view'])], person(ALL))).toEqual([])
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
