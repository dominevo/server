/**
 * planning#1589: a notification about what not everybody may see is raised only at a centre that
 * honours `subject`. Disarm: raise without reading `getSupport` -> every "is not raised" fails.
 */
import { describe, expect, it } from 'vitest'
import type {
  NotificationRaiseInput,
  NotificationSendSupport,
} from '../../capabilities/notification-send.cap.js'
import { raiseAboutSubject, type NotificationSendDoor } from '../raise-about-subject.js'

const INPUT = {
  occurrenceKey: 'ready:1',
  recipients: [
    { kind: 'target' as const, targetId: 'phone' },
    { kind: 'user' as const, userId: 'ann' },
  ],
  title: 'Secret Film',
  body: '',
  subject: { ids: ['film-r'] },
}

function centre(support: () => Promise<NotificationSendSupport | undefined>) {
  const raised: NotificationRaiseInput[] = []
  const door: NotificationSendDoor = {
    getSupport: { query: support },
    raise: {
      mutate: async (input) => {
        raised.push(input)
        return { results: [{ recipient: 0, status: 'queued', deliveryId: 'd1' }] }
      },
    },
  }
  return { door, raised }
}

describe('raiseAboutSubject', () => {
  it('raises at a centre that honours the subject, unchanged', async () => {
    const { door, raised } = centre(async () => ({ subject: true }))
    expect((await raiseAboutSubject(door, INPUT)).results).toMatchObject([{ status: 'queued' }])
    expect(raised).toEqual([INPUT])
  })

  it.each([
    ['is older than the method', () => Promise.reject(new Error('no method getSupport'))],
    ['answers nothing', async () => undefined],
    ['says no', async () => ({ subject: false })],
  ])('is not raised at a centre that %s: failed for each recipient, to raise again', async (_, support) => {
    const { door, raised } = centre(support)
    const { results } = await raiseAboutSubject(door, INPUT)
    expect(raised).toEqual([])
    expect(results).toMatchObject([
      { recipient: 0, targetId: 'phone', status: 'failed' },
      { recipient: 1, status: 'failed' },
    ])
    expect(JSON.stringify(results)).not.toContain('Secret')
  })
})
