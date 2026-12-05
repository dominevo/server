import type { SafeUser } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  createDraftReady,
  createInput,
  disableSwitchLock,
  profilePatch,
  userLabel,
} from '../user-row-model'

function user(over: Partial<SafeUser> & { id: string }): SafeUser {
  return {
    username: over.id,
    isAdmin: false,
    allowedProviders: '*',
    allowedDevices: {},
    scopes: [],
    totpEnabled: false,
    hasPassword: true,
    email: null,
    displayName: null,
    disabled: false,
    breakGlass: false,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  }
}

describe('disableSwitchLock', () => {
  const admin = user({ id: 'a', breakGlass: true, isAdmin: true })
  const other = user({ id: 'b' })

  it('locks the signed-in operator own row', () => {
    expect(disableSwitchLock(other, [admin, other], 'b')).toBe('self')
  })

  it('locks the only enabled break-glass admin', () => {
    expect(disableSwitchLock(admin, [admin, other], 'b')).toBe('last-break-glass')
  })

  it('frees a break-glass admin when another enabled break-glass admin exists', () => {
    const second = user({ id: 'c', breakGlass: true, isAdmin: true })
    expect(disableSwitchLock(admin, [admin, second], 'b')).toBeNull()
  })

  it('does not count a disabled or non-admin break-glass account as a spare', () => {
    const off = user({ id: 'c', breakGlass: true, isAdmin: true, disabled: true })
    const notAdmin = user({ id: 'd', breakGlass: true, isAdmin: false })
    expect(disableSwitchLock(admin, [admin, off, notAdmin], 'b')).toBe('last-break-glass')
  })

  it('never locks re-enabling a disabled account', () => {
    const off = user({ id: 'c', breakGlass: true, isAdmin: true, disabled: true })
    expect(disableSwitchLock(off, [off], 'b')).toBeNull()
  })

  it('locks the last enabled password admin even without the break-glass flag', () => {
    const only = user({ id: 'a', isAdmin: true })
    const idpAdmin = user({ id: 'c', isAdmin: true, hasPassword: false })
    expect(disableSwitchLock(only, [only, other, idpAdmin], 'b')).toBe('last-admin')
  })

  it('frees a password admin when another enabled password admin exists', () => {
    const only = user({ id: 'a', isAdmin: true })
    const second = user({ id: 'c', isAdmin: true })
    expect(disableSwitchLock(only, [only, second], 'b')).toBeNull()
  })

  it('leaves an ordinary row free', () => {
    expect(disableSwitchLock(other, [admin, other], 'a')).toBeNull()
  })
})

describe('userLabel', () => {
  it('falls back to the username when the display name is empty', () => {
    expect(userLabel({ username: 'ops', displayName: '  ' })).toBe('ops')
    expect(userLabel({ username: 'ops', displayName: null })).toBe('ops')
    expect(userLabel({ username: 'ops', displayName: 'Ops Bot' })).toBe('Ops Bot')
  })
})

describe('create payload', () => {
  const base = {
    username: ' ann ',
    password: '',
    isAdmin: true,
    email: ' ann@example.com ',
    displayName: '',
    forIdpLinking: false,
  }

  it('needs a password unless the account is for identity-provider linking', () => {
    expect(createDraftReady(base)).toBe(false)
    expect(createDraftReady({ ...base, password: '12345678' })).toBe(true)
    expect(createDraftReady({ ...base, forIdpLinking: true })).toBe(true)
    expect(createDraftReady({ ...base, username: ' ', forIdpLinking: true })).toBe(false)
  })

  it('sends forIdpLinking without a password and never as admin', () => {
    expect(createInput({ ...base, password: 'ignored-secret', forIdpLinking: true })).toEqual({
      username: 'ann',
      forIdpLinking: true,
      email: 'ann@example.com',
      isAdmin: false,
    })
  })

  it('sends the password otherwise, omitting blank optional fields', () => {
    expect(createInput({ ...base, password: '12345678' })).toEqual({
      username: 'ann',
      password: '12345678',
      email: 'ann@example.com',
      isAdmin: true,
    })
  })
})

describe('profilePatch', () => {
  const u = user({ id: 'u', email: 'a@example.com', displayName: 'Ann' })

  it('is null when nothing changed', () => {
    expect(profilePatch(u, 'a@example.com ', 'Ann')).toBeNull()
  })

  it('carries only the changed field, and null clears it', () => {
    expect(profilePatch(u, 'b@example.com', 'Ann')).toEqual({ id: 'u', email: 'b@example.com' })
    expect(profilePatch(u, 'a@example.com', '')).toEqual({ id: 'u', displayName: null })
  })
})
