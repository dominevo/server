/**
 * planning#1042 — which audience and category an external post to a bucket takes.
 *
 * Disarm: make a user group's category `system` again -> the first case fails; drop the route for
 * a system row -> the second fails.
 */
import { SYSTEM_BUCKET_IDS, type NotificationBucket } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { externalPostOf } from '../buckets/external-post.js'

const GROUP: NotificationBucket = {
  id: 'fam',
  name: 'Family',
  glyph: 'home',
  color: '#3B82F6',
  system: false,
  ownerUserId: 'ann',
  grants: [],
  createdAt: 1,
  updatedAt: 1,
}

describe('externalPostOf', () => {
  it("makes a message to a person's own group a detections message, never a system one", () => {
    const post = externalPostOf(GROUP, { body: 'hi' }, 'd1')
    expect(post.target).toBe(GROUP)
    expect(post.notification.category).toBe('detections')
  })

  it('sends a post to a system row to its audience, in the category the row stood for', () => {
    const admin = externalPostOf(
      { ...GROUP, id: SYSTEM_BUCKET_IDS.admin, system: true },
      { body: 'x' },
      'd2',
    )
    expect([admin.target, admin.notification.category]).toEqual([{ audience: 'admins' }, 'system'])
    const alarm = externalPostOf(
      { ...GROUP, id: SYSTEM_BUCKET_IDS.alarm, system: true },
      { body: 'x' },
      'd3',
    )
    expect([alarm.target, alarm.notification.category]).toEqual([{ audience: 'default' }, 'alarm'])
  })
})
