import type { IncomingHttpHeaders } from 'node:http'
import { describe, expect, it } from 'vitest'
import { isHubOwnedRequestHeader } from '../addon-data-plane.js'
import { dataPlaneCallerOf } from '../data-plane-caller.js'

const PERSON: IncomingHttpHeaders = {
  'x-dominevo-user': 'ann%20b',
  'x-dominevo-user-id': 'u%2F1',
  'x-dominevo-user-admin': '0',
}
const of = (headers: IncomingHttpHeaders) => dataPlaneCallerOf({ headers })

describe('dataPlaneCallerOf', () => {
  it('names the person the hub verified, decoded', () => {
    expect(of(PERSON)).toEqual({
      kind: 'person',
      userId: 'u/1',
      username: 'ann b',
      isAdmin: false,
      deviceBinding: null,
      ownSession: false,
      feature: null,
      ticket: null,
    })
    expect(
      of({ ...PERSON, 'x-dominevo-user-admin': '1', 'x-dominevo-device-binding': '31' }),
    ).toMatchObject({ isAdmin: true, deviceBinding: 31 })
  })

  it('says their own session only on the exact word of the hub', () => {
    const own = (value: string | undefined) => {
      const read = of({
        ...PERSON,
        ...(value === undefined ? {} : { 'x-dominevo-user-session': value }),
      })
      return read.kind === 'person' ? read.ownSession : null
    }
    expect(own('1')).toBe(true)
    for (const other of [undefined, '0', '', 'true']) expect(own(other)).toBe(false)
  })

  it('a share link is a link, not the user who minted it, though the hub names both', () => {
    expect(
      of({
        ...PERSON,
        'x-dominevo-user-admin': '1',
        'x-dominevo-share-kind': 'grid-view',
        'x-dominevo-share-devices': '4,9',
      }),
    ).toEqual({ kind: 'link', share: 'grid-view', deviceIds: [4, 9] })
  })

  it.each<[string, IncomingHttpHeaders]>([
    ['nothing was written', {}],
    ['an empty user id', { ...PERSON, 'x-dominevo-user-id': '' }],
    ['a user id that does not decode', { ...PERSON, 'x-dominevo-user-id': '%E0%A4%A' }],
    ['a name without an id', { 'x-dominevo-user': 'ann', 'x-dominevo-user-admin': '1' }],
    ['an id without the admin flag', { 'x-dominevo-user-id': 'u1' }],
    ['an admin flag that is neither', { ...PERSON, 'x-dominevo-user-admin': 'true' }],
    ['a binding that is no device', { ...PERSON, 'x-dominevo-device-binding': 'x' }],
    ['a share of no known kind', { ...PERSON, 'x-dominevo-share-kind': 'all' }],
    ['a share without its devices', { ...PERSON, 'x-dominevo-share-kind': 'grid-view' }],
    ['share devices without a kind', { ...PERSON, 'x-dominevo-share-devices': '1' }],
  ])('is unknown, never a person, when there is %s', (_name, headers) => {
    expect(of(headers)).toEqual({ kind: 'unknown' })
  })
})

describe('isHubOwnedRequestHeader', () => {
  it('covers every header the caller is read from, in any case, and no other', () => {
    for (const name of [
      'x-dominevo-user',
      'X-Dominevo-User-Id',
      'x-dominevo-user-admin',
      'x-dominevo-user-session',
      'X-Dominevo-User-Credential',
      'x-dominevo-device-binding',
      'x-dominevo-share-kind',
      'x-dominevo-share-devices',
    ])
      expect(isHubOwnedRequestHeader(name)).toBe(true)
    expect(isHubOwnedRequestHeader('x-dominevo-lang')).toBe(false)
  })
})
