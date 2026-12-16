import type { IncomingHttpHeaders } from 'node:http'
import { describe, expect, it } from 'vitest'
import { stampCallerHeaders } from '../caller-headers.js'

const FORGED = (): IncomingHttpHeaders => ({
  'x-dominevo-user': 'mallory',
  'x-dominevo-user-id': 'admin-1',
  'x-dominevo-user-admin': '1',
  'x-dominevo-share-kind': 'forged',
  'x-dominevo-share-devices': '1,2,3',
  accept: 'text/plain',
})

describe('stampCallerHeaders', () => {
  it('replaces every forged header with the verified caller and keeps the rest', () => {
    const headers = FORGED()
    stampCallerHeaders(headers, null, { username: 'alice', userId: 'u-alice', isAdmin: false })
    expect(headers['x-dominevo-user']).toBe('alice')
    expect(headers['x-dominevo-user-id']).toBe('u-alice')
    expect(headers['x-dominevo-user-admin']).toBe('0')
    expect(headers['x-dominevo-share-kind']).toBeUndefined()
    expect(headers['x-dominevo-share-devices']).toBeUndefined()
    expect(headers.accept).toBe('text/plain')
  })

  it('writes no caller at all when the subject id is empty, and no forged value survives', () => {
    const headers = FORGED()
    stampCallerHeaders(headers, null, { username: null, userId: '', isAdmin: true })
    expect(headers['x-dominevo-user']).toBeUndefined()
    expect(headers['x-dominevo-user-id']).toBeUndefined()
    expect(headers['x-dominevo-user-admin']).toBeUndefined()
  })

  it('sets the validated share scope after dropping the client copies', () => {
    const headers = FORGED()
    stampCallerHeaders(
      headers,
      { 'x-dominevo-share-kind': 'live', 'x-dominevo-share-devices': '7' },
      { username: null, userId: null, isAdmin: false },
    )
    expect(headers['x-dominevo-share-kind']).toBe('live')
    expect(headers['x-dominevo-share-devices']).toBe('7')
    expect(headers['x-dominevo-user-id']).toBeUndefined()
  })

  it('drops a forged device binding, and writes the real one (planning#1285)', () => {
    const forged: IncomingHttpHeaders = { 'x-dominevo-device-binding': '99' }
    stampCallerHeaders(forged, null, {
      username: 'alice',
      userId: 'u-alice',
      isAdmin: false,
      deviceBinding: null,
    })
    expect(forged['x-dominevo-device-binding']).toBeUndefined()
    const real: IncomingHttpHeaders = { 'x-dominevo-device-binding': '99' }
    stampCallerHeaders(real, null, {
      username: 'alice',
      userId: 'u-alice',
      isAdmin: false,
      deviceBinding: 31,
    })
    expect(real['x-dominevo-device-binding']).toBe('31')
  })
})
