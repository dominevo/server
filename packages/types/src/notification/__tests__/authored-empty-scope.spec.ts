import { describe, expect, it } from 'vitest'
import { isAuthoredEmptyScope, isAuthoredEmptyScopeKey } from '../authored-empty-scope.js'

describe('isAuthoredEmptyScope — the exception the save path consults', () => {
  it('is true only for an EMPTY identities / plates value', () => {
    expect(isAuthoredEmptyScope('identities', [])).toBe(true)
    expect(isAuthoredEmptyScope('plates', { values: [], maxDistance: 1 })).toBe(true)
    expect(isAuthoredEmptyScope('identities', ['uuid-1'])).toBe(false)
    expect(isAuthoredEmptyScope('plates', { values: ['AB'], maxDistance: 1 })).toBe(false)
  })

  it('is false for every other key, empty or not', () => {
    expect(isAuthoredEmptyScope('classes', [])).toBe(false)
    // Empty and absent genuinely agree for the exclude list ("exclude nobody"),
    // so it is NOT an authored-empty key.
    expect(isAuthoredEmptyScope('identitiesExclude', [])).toBe(false)
    expect(isAuthoredEmptyScopeKey('identitiesExclude')).toBe(false)
    expect(isAuthoredEmptyScopeKey('identities')).toBe(true)
  })

  it('is false for a malformed value, so it falls through to the ordinary prune', () => {
    expect(isAuthoredEmptyScope('identities', undefined)).toBe(false)
    expect(isAuthoredEmptyScope('plates', undefined)).toBe(false)
    expect(isAuthoredEmptyScope('plates', null)).toBe(false)
    expect(isAuthoredEmptyScope('plates', {})).toBe(false)
    expect(isAuthoredEmptyScope('plates', { values: 'AB' })).toBe(false)
  })
})
