/**
 * A stored person carries an empty set (admin, or no grant yet) or one grants
 * row. A device, category, capability or addon row is refused — those belong
 * to tokens, and there is no conversion (D900).
 */
import { describe, expect, it } from 'vitest'
import type { UserScope } from '@dominevo/types'
import { assertPersonScopes } from '../person-scopes.js'

const GRANTS: UserScope = { type: 'grants', items: [{ kind: 'all-devices' }] }

describe('assertPersonScopes', () => {
  it('accepts an empty set and exactly one grants row', () => {
    expect(() => assertPersonScopes([])).not.toThrow()
    expect(() => assertPersonScopes([GRANTS])).not.toThrow()
    expect(() =>
      assertPersonScopes([{ type: 'grants', items: [{ kind: 'device', deviceId: 5 }] }]),
    ).not.toThrow()
  })

  it('refuses a non-grants row, a second row, and two grants rows', () => {
    const rows: readonly (readonly UserScope[])[] = [
      [{ type: 'device', selector: { kind: 'ids', ids: [5] }, access: ['view'] }],
      [{ type: 'category', target: 'device', access: ['view'] }],
      [{ type: 'capability', target: 'user-management', access: ['view'] }],
      [{ type: 'addon', target: 'homeassistant-export', access: ['view'] }],
      [GRANTS, { type: 'category', target: 'device', access: ['view'] }],
      [GRANTS, GRANTS],
    ]
    for (const scopes of rows) {
      expect(() => assertPersonScopes(scopes)).toThrowError(
        expect.objectContaining({ i18nCode: 'auth.person-scopes-refused' }),
      )
    }
  })
})
