import { createHash } from 'node:crypto'
import { callerCredentialKeyOf, dataPlaneCallerOf } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { callerHeadersOf, NO_CALLER_HEADERS, type VerifiedCaller } from '../caller-headers.js'

const ALICE: VerifiedCaller = {
  username: 'al ice',
  subjectId: 'u/alice',
  credentialId: 'session-1',
  isAdmin: false,
  interactive: true,
  scopes: [
    { type: 'grants', items: [{ kind: 'feature', featureId: 'ai.assist', effect: 'grant' }] },
  ],
}

describe('callerHeadersOf', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('names the feature of the plane only for a person’s own session that holds it', () => {
    const featureOf = (caller: Partial<VerifiedCaller>, declared: string | undefined) => {
      const read = dataPlaneCallerOf({
        headers: callerHeadersOf(null, { ...ALICE, ...caller }, declared),
      })
      return read.kind === 'person' ? read.feature : 'nobody'
    }
    expect(featureOf({}, 'ai.assist')).toBe('ai.assist')
    expect(featureOf({}, undefined)).toBeNull()
    expect(featureOf({ interactive: false }, 'ai.assist')).toBeNull()
    expect(featureOf({ scopes: [] }, 'ai.assist')).toBeNull()
    expect(featureOf({ isAdmin: true }, 'ai.assist')).toBeNull()
  })

  it('writes the verified caller, and the addon reads the same person back', () => {
    const headers = callerHeadersOf(null, ALICE, undefined)
    expect(headers).toEqual({
      'x-dominevo-user': 'al%20ice',
      'x-dominevo-user-id': 'u%2Falice',
      'x-dominevo-user-admin': '0',
      'x-dominevo-user-credential': expect.any(String),
      'x-dominevo-user-session': '1',
    })
    expect(dataPlaneCallerOf({ headers })).toEqual({
      kind: 'person',
      userId: 'u/alice',
      username: 'al ice',
      isAdmin: false,
      deviceBinding: null,
      ownSession: true,
      feature: null,
      ticket: null,
    })
  })

  it('says it is their own session for a person and an administrator, and for nobody else', () => {
    const own = (caller: Partial<VerifiedCaller>, share: Record<string, string> | null = null) =>
      callerHeadersOf(share, { ...ALICE, ...caller }, 'ai.assist')['x-dominevo-user-session']
    expect(own({})).toBe('1')
    expect(own({ isAdmin: true })).toBe('1')
    expect(own({ interactive: false })).toBeUndefined()
    expect(own({ interactive: false, isAdmin: true })).toBeUndefined()
    expect(own({ deviceBinding: 31 })).toBeUndefined()
    expect(own({ subjectId: '' })).toBeUndefined()
    expect(own({}, { 'x-dominevo-share-kind': 'grid-view' })).toBeUndefined()
  })

  it('tells one login of a person from another, and says nothing about either', () => {
    const keyOf = (caller: Partial<VerifiedCaller> = {}) =>
      callerCredentialKeyOf({ headers: callerHeadersOf(null, { ...ALICE, ...caller }, undefined) })
    const key = keyOf()
    expect(key).toMatch(/^[\w-]{43}$/)
    // A renewed session keeps its row; its name and its rights may be other ones by then.
    expect(keyOf({ username: 'alice b', isAdmin: true, scopes: [] })).toBe(key)
    expect(keyOf({ credentialId: 'session-2' })).not.toBe(key)
    expect(keyOf({ subjectId: 'bob' })).not.toBe(key)
    const plain = createHash('sha256').update('session-1').digest('base64url')
    expect(key).not.toBe(plain)
    expect(key).not.toContain('session-1')
  })

  it.each([
    'session:u/alice',
    'oauth:u/alice',
  ])('gives no key to a token without a row: %s', (id) => {
    const headers = callerHeadersOf(null, { ...ALICE, credentialId: id }, undefined)
    expect(callerCredentialKeyOf({ headers })).toBeNull()
    expect(dataPlaneCallerOf({ headers })).toMatchObject({ kind: 'person', userId: 'u/alice' })
  })

  it('a device credential keeps its key when it is renewed under a new row', () => {
    const keyOf = (caller: Partial<VerifiedCaller>) =>
      callerCredentialKeyOf({ headers: callerHeadersOf(null, { ...ALICE, ...caller }, undefined) })
    const key = keyOf({ deviceBinding: 31, credentialId: 'row-1' })
    expect(keyOf({ deviceBinding: 31, credentialId: 'row-2' })).toBe(key)
    expect(keyOf({ deviceBinding: 32, credentialId: 'row-1' })).not.toBe(key)
    expect(keyOf({ credentialId: '31' })).not.toBe(key)
  })

  it('writes the device binding of a device credential (planning#1285)', () => {
    const headers = callerHeadersOf(null, { ...ALICE, deviceBinding: 31 }, undefined)
    expect(dataPlaneCallerOf({ headers })).toMatchObject({ kind: 'person', deviceBinding: 31 })
  })

  it('a share link reads back as a link, never as the user who minted it', () => {
    const headers = callerHeadersOf(
      { 'x-dominevo-share-kind': 'grid-view', 'x-dominevo-share-devices': '7' },
      { ...ALICE, isAdmin: true },
      undefined,
    )
    expect(dataPlaneCallerOf({ headers })).toEqual({
      kind: 'link',
      share: 'grid-view',
      deviceIds: [7],
    })
  })

  it('a caller with no subject id is written as nobody, whatever else it holds', () => {
    const headers = callerHeadersOf(
      null,
      { ...ALICE, username: '', subjectId: '', isAdmin: true },
      'ai.assist',
    )
    expect(headers).toEqual({})
    expect(dataPlaneCallerOf({ headers })).toEqual({ kind: 'unknown' })
    expect(dataPlaneCallerOf({ headers: { ...NO_CALLER_HEADERS } })).toEqual({ kind: 'unknown' })
  })
})
