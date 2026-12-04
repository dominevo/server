import { ADMIN_SCOPE, type CredentialScope } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { personSessionScopes } from '../person-session-scopes.js'

const GRANTS: CredentialScope = { type: 'grants', items: [{ kind: 'all-devices' }] }
const ADDON_ROUTES: CredentialScope = { type: 'addon-routes', access: ['view'] }

describe('personSessionScopes', () => {
  it('keeps only the grants row and the session extras', () => {
    const scopes = personSessionScopes([
      { type: 'device', selector: { kind: 'all' }, access: ['view'], includeLinked: true },
      GRANTS,
      ADDON_ROUTES,
    ])
    expect(scopes).toEqual([GRANTS, ADDON_ROUTES])
  })

  it('never lets a stored wildcard through for a non-admin person', () => {
    expect(personSessionScopes([ADMIN_SCOPE, ADDON_ROUTES])).toEqual([ADDON_ROUTES])
    expect(personSessionScopes([ADMIN_SCOPE, GRANTS])).toEqual([GRANTS])
  })
})
