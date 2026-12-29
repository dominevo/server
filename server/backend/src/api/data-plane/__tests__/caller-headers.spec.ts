import { dataPlaneCallerOf } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { callerHeadersOf, NO_CALLER_HEADERS, type VerifiedCaller } from '../caller-headers.js'

const ALICE: VerifiedCaller = {
  username: 'al ice',
  subjectId: 'u/alice',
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
