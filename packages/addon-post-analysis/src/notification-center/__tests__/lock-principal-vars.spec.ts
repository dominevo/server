/** `{{lockUserName}}`: the name, else "User N" from the slot, never an opaque id (planning#1683). */
import type { DevicePrincipal } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { frozenLockPrincipal, lockPrincipalVars } from '../lock-principal-vars.js'
import { shippedNcTextCatalog } from '../text-catalog.js'

const principal = (over: Partial<DevicePrincipal>): DevicePrincipal => ({
  kind: 'lock-user',
  userRef: '3',
  name: null,
  method: 'rfid',
  source: 'lock',
  ...over,
})
const nameIn = (language: 'en' | 'it', who: DevicePrincipal | null): string =>
  lockPrincipalVars(shippedNcTextCatalog(language), frozenLockPrincipal(who).lockPrincipal)
    .lockUserName

describe('{{lockUserName}}', () => {
  it('a user with a slot and no name reads "User 3" / "Utente 3"', () => {
    expect(nameIn('en', principal({}))).toBe('User 3')
    expect(nameIn('it', principal({ name: '  ' }))).toBe('Utente 3')
  })

  it('the name wins, and the slot is then not frozen at all', () => {
    expect(nameIn('en', principal({ name: 'Anna' }))).toBe('Anna')
    expect(frozenLockPrincipal(principal({ name: 'Anna' })).lockPrincipal).toEqual({
      name: 'Anna',
      method: 'rfid',
    })
  })

  it('an opaque reference, no reference, or nobody prints nothing', () => {
    expect(nameIn('en', principal({ userRef: 'a81f-token' }))).toBe('')
    expect(nameIn('en', principal({ userRef: null }))).toBe('')
    expect(nameIn('en', null)).toBe('')
  })
})
