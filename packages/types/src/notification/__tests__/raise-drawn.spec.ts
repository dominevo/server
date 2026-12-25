import { describe, expect, it } from 'vitest'
import type {
  NotificationRaiseInput,
  NotificationRaiseResult,
} from '../../capabilities/notification-send.cap.js'
import { raiseDrawn } from '../raise-drawn.js'

const blocks = [{ kind: 'list' as const, sections: [{ rows: [{ title: 'Kitchen' }] }] }]
const input: NotificationRaiseInput = {
  occurrenceKey: 'due-1',
  recipients: [{ kind: 'target', targetId: 'phone' }],
  title: 'Due',
  body: 'Kitchen',
  blocks,
  translations: { en: { title: 'Due', body: 'Kitchen', blocks } },
}

async function raisedWith(first: NotificationRaiseResult) {
  const sent: NotificationRaiseInput[] = []
  const refusals: unknown[] = []
  const out = await raiseDrawn(
    async (one) => {
      sent.push(one)
      const result: NotificationRaiseResult =
        sent.length === 1 ? first : { recipient: 0, status: 'queued', deliveryId: 'd' }
      return { results: [result] }
    },
    input,
    (refusal) => refusals.push(refusal),
  )
  return { sent, refusals, out }
}

describe('a message whose drawing is only a better way to show its words', () => {
  it('is raised once when the drawing is taken', async () => {
    const { sent, refusals } = await raisedWith({ recipient: 0, status: 'queued', deliveryId: 'd' })
    expect(sent).toEqual([input])
    expect(refusals).toEqual([])
  })

  it('is raised again with its words alone when the drawing is refused', async () => {
    const { sent, refusals, out } = await raisedWith({
      recipient: 0,
      status: 'refused',
      reason: 'content-refused',
    })
    expect(sent[1]).toEqual({
      occurrenceKey: 'due-1',
      recipients: input.recipients,
      title: 'Due',
      body: 'Kitchen',
      translations: { en: { title: 'Due', body: 'Kitchen' } },
    })
    expect(refusals).toHaveLength(1)
    expect(out.results[0]?.status).toBe('queued')
  })
})
