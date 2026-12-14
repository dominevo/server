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
    ['Anna keypad', 'Anna', 'pin'],
    ["Zoë O'Neil-Smith", "Zoë O'Neil-Smith", 'unknown'],
    // Never a person: a code, an id, a vendor or an assistant.
    ['1234', null, 'unknown'],
    ['Code 1234', null, 'pin'],
    ['Door Code 4321', null, 'pin'],
    ['Tag 04A1B2', null, 'rfid'],
    ['Slot 3', null, 'unknown'],
    ['person.anna', null, 'unknown'],
    ['0b7c6f1e-52d4-4e0a-9d1b-3a8f2c9e7d10', null, 'unknown'],
    ['Nuki Bridge', null, 'remote'],
    ['Nuki', null, 'unknown'],
    ['Google Assistant', null, 'remote'],
    ['Home Assistant', null, 'unknown'],
    ['Anna via code 1234', null, 'pin'],
    ['user_3', null, 'unknown'],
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
