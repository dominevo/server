import { describe, expect, it } from 'vitest'
import { NC_ADMIN_ONLY_READER, mediaReadPolicy } from '../media-read-policy.js'

describe('mediaReadPolicy', () => {
  it('names the readers, once each, and is never signed-in', () => {
    expect(mediaReadPolicy(['alice', 'bob', 'alice', 'carol'])).toEqual({
      kind: 'users',
      userIds: ['alice', 'bob', 'carol'],
    })
  })

  it('skips an absent or empty user id (a global rule has no owner)', () => {
    expect(mediaReadPolicy([undefined, '', 'alice'])).toEqual({ kind: 'users', userIds: ['alice'] })
  })

  it('names the admin-only placeholder when nobody is named, never widening to signed-in', () => {
    expect(mediaReadPolicy([])).toEqual({ kind: 'users', userIds: [NC_ADMIN_ONLY_READER] })
    expect(mediaReadPolicy([undefined])).toEqual({ kind: 'users', userIds: [NC_ADMIN_ONLY_READER] })
  })

  it('keeps within the hub store bound of 256 readers', () => {
    const many = Array.from({ length: 300 }, (_, i) => `u${i}`)
    const out = mediaReadPolicy(many)
    expect(out.userIds).toHaveLength(256)
  })
})
