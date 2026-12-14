import { describe, expect, it } from 'vitest'
import { haLockPrincipal } from '../ha-lock-principal.js'

const principal = (name: string | null, method: string) => ({
  kind: 'lock-user',
  userRef: null,
  name,
  method,
  source: 'ha:changed_by',
})

describe('haLockPrincipal: changed_by -> principal', () => {
  it.each([
    ['Keypad', null, 'pin'],
    ['Manual', null, 'manual'],
    ['Remote', null, 'remote'],
    ['RF', null, 'remote'],
    ['Fingerprint', null, 'fingerprint'],
    ['Autorelock', null, 'auto'],
    ['Keypad unlock operation', null, 'pin'],
    ['RF lock operation', null, 'remote'],
    ['Manual unlock operation', null, 'manual'],
    ['Auto lock operation', null, 'auto'],
    ['Anna via keypad', 'Anna', 'pin'],
    ['Anna (fingerprint)', 'Anna', 'fingerprint'],
    ['Marco Rossi - app', 'Marco Rossi', 'remote'],
    ['Anna', 'Anna', 'unknown'],
    ['Marco Rossi', 'Marco Rossi', 'unknown'],
  ])('%s', (changedBy, name, method) => {
    expect(haLockPrincipal({ changed_by: changedBy })).toEqual(principal(name, method))
  })

  it.each([
    [{}],
    [{ changed_by: null }],
    [{ changed_by: '' }],
    [{ changed_by: '  ' }],
    [{ changed_by: 4 }],
  ])('no usable changed_by %j is no principal, never an invented one', (attributes) => {
    expect(haLockPrincipal(attributes)).toBeNull()
  })
})
