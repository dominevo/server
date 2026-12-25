import { dataPlaneCallerOf } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { callerHeadersOf, NO_CALLER_HEADERS } from '../caller-headers.js'

const ALICE = { username: 'al ice', subjectId: 'u/alice', isAdmin: false }

describe('callerHeadersOf', () => {
  it('writes the verified caller, and the addon reads the same person back', () => {
    const headers = callerHeadersOf(null, ALICE)
    expect(headers).toEqual({
      'x-dominevo-user': 'al%20ice',
      'x-dominevo-user-id': 'u%2Falice',
      'x-dominevo-user-admin': '0',
    })
    expect(dataPlaneCallerOf({ headers })).toEqual({
      kind: 'person',
      userId: 'u/alice',
      username: 'al ice',
      isAdmin: false,
      deviceBinding: null,
    })
  })

  it('writes the device binding of a device credential (planning#1285)', () => {
    const headers = callerHeadersOf(null, { ...ALICE, deviceBinding: 31 })
    expect(dataPlaneCallerOf({ headers })).toMatchObject({ kind: 'person', deviceBinding: 31 })
  })

  it('a share link reads back as a link, never as the user who minted it', () => {
    const headers = callerHeadersOf(
      { 'x-dominevo-share-kind': 'grid-view', 'x-dominevo-share-devices': '7' },
      { ...ALICE, isAdmin: true },
    )
    expect(dataPlaneCallerOf({ headers })).toEqual({
      kind: 'link',
      share: 'grid-view',
      deviceIds: [7],
    })
  })

  it('a caller with no subject id is written as nobody, whatever else it holds', () => {
    const headers = callerHeadersOf(null, { username: '', subjectId: '', isAdmin: true })
    expect(headers).toEqual({})
    expect(dataPlaneCallerOf({ headers })).toEqual({ kind: 'unknown' })
    expect(dataPlaneCallerOf({ headers: { ...NO_CALLER_HEADERS } })).toEqual({ kind: 'unknown' })
  })
})
