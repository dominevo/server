/**
 * An external post is a detections-class notification with its own delivery id.
 *
 * Disarm: make the category `system` -> the first case fails.
 */
import { NOTIFICATION_META_DELIVERY_ID } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { groupPostNotification } from '../group-post.js'

describe('groupPostNotification', () => {
  it('makes a detections message with the default priority and the delivery id', () => {
    const n = groupPostNotification({ body: 'hi' }, 'd1')
    expect(n.category).toBe('detections')
    expect(n.priority).toBe(3)
    expect(n.metadata).toEqual({ [NOTIFICATION_META_DELIVERY_ID]: 'd1' })
  })

  it('carries title, priority and click link when given', () => {
    const n = groupPostNotification(
      { title: 'T', body: 'b', priority: 5, clickUrl: 'https://example.com/x' },
      'd2',
    )
    expect([n.title, n.priority, n.clickUrl]).toEqual(['T', 5, 'https://example.com/x'])
  })

  it('opens a supplied click link as a url (planning#1441), and names no open without one', () => {
    const withLink = groupPostNotification({ body: 'b', clickUrl: 'https://example.com/x' }, 'd3')
    expect(withLink.open).toEqual({ url: 'https://example.com/x', icon: 'external-link' })
    expect(groupPostNotification({ body: 'b' }, 'd4').open).toBeUndefined()
  })
})
