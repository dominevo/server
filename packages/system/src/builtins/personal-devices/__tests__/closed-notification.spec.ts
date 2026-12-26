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

/** As an app that does not draw all of it gets it: the text whole, and nothing that says to hide it. */
const { closed: _closed, ...WHOLE } = LISTED

/** The first iPhone app that draws every page of a content. */
const DRAWS = { platform: 'ios', appVersion: '0.1.222' } as const

describe('a push of a notification that draws a list', () => {
  it('carries the closed text as its title and body, in every size it may be cut to', () => {
    for (const { plain } of shrinkingSteps(closedNotificationOf(LISTED, DRAWS))) {
      expect(plain).toMatchObject({ tit: 'Agenda · 5 events', bdy: '09:00 Dentist\nand 4 more' })
    }
  })

  it('marks its body as repeated wherever the drawing can still be fetched, and nowhere else', () => {
    const steps = shrinkingSteps(closedNotificationOf(LISTED, DRAWS))
    expect(steps.some(({ plain }) => plain.content !== undefined)).toBe(true)
    for (const { plain } of steps) {
      expect(plain.rep).toBe(plain.content === undefined ? undefined : 1)
    }
  })

  it.each([
    '0.1.222',
    '0.1.223',
    '0.2.0',
    '1.0.0',
  ])('an iPhone app %s gets the closed lines', (appVersion) => {
    expect(closedNotificationOf(LISTED, { platform: 'ios', appVersion }).body).toBe(
      LISTED.closed?.body,
    )
  })

  it.each([
    '0.1.213',
    '0.1.214',
    '0.1.221',
    '',
    'dev',
    '0.1',
  ])('an iPhone app %j keeps the whole text: no area, no pages, or not known', (appVersion) => {
    expect(closedNotificationOf(LISTED, { platform: 'ios', appVersion })).toEqual(WHOLE)
  })

  it('never tells an older app that its text may be left out', () => {
    const older = closedNotificationOf(LISTED, { platform: 'ios', appVersion: '0.1.221' })
    for (const { plain } of shrinkingSteps(older)) expect(plain.rep).toBeUndefined()
  })

  it('keeps the whole text on a phone that does not draw', () => {
    expect(closedNotificationOf(LISTED, { platform: 'android', appVersion: '9.9.9' })).toEqual(
      WHOLE,
    )
  })

  it('keeps the whole text when the content could not be kept: there is nothing to open', () => {
    const { content: _content, ...undrawn } = LISTED
    const { closed: _closed, ...whole } = undrawn
    expect(closedNotificationOf(undrawn, DRAWS)).toEqual(whole)
  })

  it('leaves a notification with no closed text as it is', () => {
    const { closed: _closed, ...own } = LISTED
    expect(closedNotificationOf(own, DRAWS)).toEqual(own)
    // Its body says something of its own: an opened notification keeps it over the drawing.
    for (const { plain } of shrinkingSteps(own)) expect(plain).not.toHaveProperty('rep')
  })
})

describe('a picture that stands in for the content (planning#1629)', () => {
  const picture = {
    mediaType: 'image' as const,
    artifactId: `art_${'A'.repeat(22)}`,
    undrawn: true as const,
  }
  const photo = { mediaType: 'image' as const, artifactId: `art_${'B'.repeat(22)}` }
  const pictured: Notification = { ...LISTED, attachments: [picture, photo] }

  it('goes to no phone that draws the content, whoever worded the body', () => {
    expect(closedNotificationOf(pictured, DRAWS).attachments).toEqual([photo])
    const { closed: _closed, ...own } = pictured
    expect(closedNotificationOf(own, DRAWS).attachments).toEqual([photo])
    const alone = closedNotificationOf({ ...LISTED, attachments: [picture] }, DRAWS)
    expect(alone).not.toHaveProperty('attachments')
  })

  it.each([
    ['an older iPhone app', { platform: 'ios', appVersion: '0.1.221' }],
    ['a platform that draws nothing', { platform: 'android', appVersion: '9.9.9' }],
  ])('goes to %s', (_name, app) => {
    expect(closedNotificationOf(pictured, app).attachments).toEqual([picture, photo])
  })

  it('goes when the content could not be kept', () => {
    const { content: _content, ...undrawn } = pictured
    expect(closedNotificationOf(undrawn, DRAWS).attachments).toEqual([picture, photo])
  })
})

describe('a member of a group with words of its own', () => {
  const shown = (member: Parameters<typeof shapeForMember>[0]) =>
    closedNotificationOf(shapeForMember(member, LISTED), DRAWS)

  it('gets the closed text like anybody when it has none', () => {
    expect(shown({ targetId: 'a' })).toMatchObject(LISTED.closed ?? {})
  })

  it('keeps its own body, and its own title over the closed lines', () => {
    expect(shown({ targetId: 'a', templates: { body: 'Look: {{title}}' } }).body).toBe(
      'Look: Agenda',
    )
    expect(shown({ targetId: 'a', templates: { body: 'Look: {{title}}' } })).not.toHaveProperty(
      'closed',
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
