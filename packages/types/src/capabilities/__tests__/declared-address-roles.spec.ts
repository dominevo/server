import { describe, expect, it } from 'vitest'
import type { AddressRoleDecl } from '../address-role-source.cap.js'
import {
  checkDeclaredRoleAddress,
  resolveDeclaredRole,
  resolveDeclaredRoles,
  withDeclaredRoleFlag,
} from '../declared-address-roles.js'
import type { HubAddressRoles } from '../hub-address.js'

const FIXED: HubAddressRoles = {
  appConnections: {
    flagged: [],
    resolved: ['https://192.0.2.10:4443'],
    source: 'auto',
  },
  notificationTaps: {
    flagged: null,
    resolved: 'https://viewer.dominevo.app',
    source: 'auto',
  },
  internal: {
    flagged: null,
    resolved: 'https://192.0.2.10:4443',
    source: 'auto',
  },
  publicEndpoint: {
    flagged: null,
    resolved: 'https://cams.example.com',
    source: 'auto',
  },
}
const EMPTY: HubAddressRoles = {
  ...FIXED,
  appConnections: { flagged: [], resolved: [], source: 'none' },
  publicEndpoint: { flagged: null, resolved: null, source: 'none' },
}
const ROWS = new Set([
  'https://192.0.2.10:4443',
  'https://cams.example.com',
  'https://10.8.0.1:4443',
])

function decl(over: Partial<AddressRoleDecl> = {}): AddressRoleDecl {
  return {
    id: 'media-library:media',
    owner: 'media-library',
    labelKey: 'k',
    label: 'Media playback',
    cardinality: 'many',
    default: { follow: 'connection' },
    ...over,
  }
}

describe('resolveDeclaredRole', () => {
  it('flagged: the flagged rows win over the default', () => {
    const r = resolveDeclaredRole(
      'media-library:media',
      decl(),
      ['https://10.8.0.1:4443'],
      ROWS,
      FIXED,
    )
    expect(r).toMatchObject({
      source: 'flagged',
      resolved: ['https://10.8.0.1:4443'],
      orphaned: false,
    })
  })

  it('default follow connection resolves to nothing: the client uses its own', () => {
    const r = resolveDeclaredRole('media-library:media', decl(), [], ROWS, FIXED)
    expect(r).toMatchObject({ source: 'default', resolved: [] })
  })

  it('default follow a fixed role reads that role', () => {
    const pub = resolveDeclaredRole(
      'a:b',
      decl({ default: { follow: 'publicEndpoint' } }),
      [],
      ROWS,
      FIXED,
    )
    expect(pub.resolved).toEqual(['https://cams.example.com'])
    const app = resolveDeclaredRole(
      'a:b',
      decl({ default: { follow: 'appConnections' } }),
      [],
      ROWS,
      FIXED,
    )
    expect(app.resolved).toEqual(['https://192.0.2.10:4443'])
    const none = resolveDeclaredRole(
      'a:b',
      decl({ default: { follow: 'publicEndpoint' } }),
      [],
      ROWS,
      EMPTY,
    )
    expect(none).toMatchObject({ source: 'none', resolved: [] })
  })

  it('a flagged set none of which is a current row falls back to the default', () => {
    const r = resolveDeclaredRole(
      'a:b',
      decl({ default: { follow: 'internal' } }),
      ['https://203.0.113.9:4443'],
      ROWS,
      FIXED,
    )
    expect(r).toMatchObject({
      source: 'default',
      resolved: ['https://192.0.2.10:4443'],
    })
    expect(r.flagged).toEqual(['https://203.0.113.9:4443'])
  })

  it('a flag whose declarer is gone is kept and listed orphaned', () => {
    const all = resolveDeclaredRoles([], { 'gone:kind': ['https://10.8.0.1:4443'] }, ROWS, FIXED)
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({
      decl: null,
      roleId: 'gone:kind',
      orphaned: true,
      source: 'flagged',
      flagged: ['https://10.8.0.1:4443'],
    })
  })

  it('a single role uses at most one flagged address', () => {
    const r = resolveDeclaredRole(
      'a:b',
      decl({ cardinality: 'single' }),
      ['https://10.8.0.1:4443', 'https://cams.example.com'],
      ROWS,
      FIXED,
    )
    expect(r.resolved).toEqual(['https://10.8.0.1:4443'])
  })
})

describe('withDeclaredRoleFlag', () => {
  it('single moves the flag, many accumulates, unflagging the last returns to automatic', () => {
    const single = decl({ cardinality: 'single' })
    const a = withDeclaredRoleFlag({}, single, 'https://a.example', true)
    const b = withDeclaredRoleFlag(a, single, 'https://b.example', true)
    expect(b[single.id]).toEqual(['https://b.example'])
    const many = decl()
    const m = withDeclaredRoleFlag(
      withDeclaredRoleFlag({}, many, 'https://a.example', true),
      many,
      'https://b.example',
      true,
    )
    expect(m[many.id]).toEqual(['https://a.example', 'https://b.example'])
    expect(withDeclaredRoleFlag(b, single, 'https://b.example', false)).toEqual({})
    expect(a[single.id]).toEqual(['https://a.example'])
  })
})

describe('checkDeclaredRoleAddress', () => {
  it('refuses loopback and the app link', () => {
    expect(checkDeclaredRoleAddress('https://127.0.0.1:4443').ok).toBe(false)
    expect(checkDeclaredRoleAddress('https://viewer.dominevo.app').ok).toBe(false)
    expect(checkDeclaredRoleAddress('https://192.0.2.10:4443').ok).toBe(true)
  })
})
