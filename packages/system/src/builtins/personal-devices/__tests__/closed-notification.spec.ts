/** planning#1607: what the push says while the notification is closed, per kind of phone. */
import { type Notification, shapeForMember } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { closedNotificationOf } from '../push/closed-notification.js'
import { shrinkingSteps } from '../push/push-payload.js'

const LISTED: Notification = {
  title: 'Agenda',
  body: Array.from({ length: 5 }, (_, i) => `• Event ${i + 1}`).join('\n'),
  format: 'text',
  priority: 3,
  content: 'content/dlv_Aa0Bb1Cc2Dd3Ee4Ff5Gg6H',
  closed: { title: 'Agenda · 5 events', body: '09:00 Dentist\nand 4 more' },
}

describe('a push of a notification that draws a list', () => {
  it('carries the closed text as its title and body, in every size it may be cut to', () => {
    for (const { plain } of shrinkingSteps(closedNotificationOf(LISTED, 'ios'))) {
      expect(plain).toMatchObject({ tit: 'Agenda · 5 events', bdy: '09:00 Dentist\nand 4 more' })
    }
  })

  it('keeps the whole text on a phone that does not draw', () => {
    expect(closedNotificationOf(LISTED, 'android')).toBe(LISTED)
  })

  it('keeps the whole text when the content could not be kept: there is nothing to open', () => {
    const { content: _content, ...undrawn } = LISTED
    expect(closedNotificationOf(undrawn, 'ios')).toEqual(undrawn)
  })

  it('leaves a notification with no closed text as it is', () => {
    const { closed: _closed, ...own } = LISTED
    expect(closedNotificationOf(own, 'ios')).toEqual(own)
  })
})

describe('a member of a group with words of its own', () => {
  const shown = (member: Parameters<typeof shapeForMember>[0]) =>
    closedNotificationOf(shapeForMember(member, LISTED), 'ios')

  it('gets the closed text like anybody when it has none', () => {
    expect(shown({ targetId: 'a' })).toMatchObject(LISTED.closed ?? {})
  })

  it('keeps its own body, and its own title over the closed lines', () => {
    expect(shown({ targetId: 'a', templates: { body: 'Look: {{title}}' } }).body).toBe(
      'Look: Agenda',
    )
    expect(shown({ targetId: 'a', templates: { title: 'Mine' } })).toMatchObject({
      title: 'Mine',
      body: '09:00 Dentist\nand 4 more',
    })
  })

  it('is told no body when it takes none', () => {
    expect(shown({ targetId: 'a', fields: ['title'] }).body).toBe('')
  })
})
