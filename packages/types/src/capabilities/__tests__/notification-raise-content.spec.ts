import { describe, expect, it } from 'vitest'
import {
  NotificationAnswerDeliverInputSchema,
  NotificationRaiseInputSchema,
  NotificationRaiseResultSchema,
} from '../../index.js'
import vectors from '../../schemas/notification-ask-contract-vectors.json'

const raise = {
  occurrenceKey: 'practice:1',
  recipients: [{ kind: 'user', userId: 'u1' }],
  title: 'Time to practise',
  body: 'das Haus',
}

describe('raise carries a content draft (planning#1504)', () => {
  it('keeps the draft as it came: the judge, not the cap, reads it', () => {
    const parsed = NotificationRaiseInputSchema.parse({ ...raise, content: vectors.draft })
    expect(parsed.content).toEqual(vectors.draft)
    expect(NotificationRaiseInputSchema.parse(raise).content).toBeUndefined()
  })

  it('refuses a content that is not an object', () => {
    for (const content of ['tree', 3, [vectors.draft], null]) {
      expect(NotificationRaiseInputSchema.safeParse({ ...raise, content }).success).toBe(false)
    }
  })

  it('a refused content is answered with the reason of the judge', () => {
    const result = {
      recipient: 0,
      status: 'refused',
      reason: 'content-refused',
      contentRefusal: { reason: 'bad-ask', detail: 'ask.steps.0.correct' },
    }
    expect(NotificationRaiseResultSchema.parse(result)).toEqual(result)
  })

  it('a handed-over answer names a step and a choice of the block vocabulary', () => {
    const answer = {
      answerId: 'a1',
      kind: 'step',
      occurrenceKey: 'practice:1',
      userId: 'u1',
      stepId: 'w:haus',
      choiceId: 'b',
      correct: true,
      answeredAt: 1_798_100_000_000,
      attempt: 1,
    }
    expect(NotificationAnswerDeliverInputSchema.safeParse(answer).success).toBe(true)
    expect(NotificationAnswerDeliverInputSchema.safeParse({ ...answer, attempt: 0 }).success).toBe(
      false,
    )
    expect(
      NotificationAnswerDeliverInputSchema.safeParse({ ...answer, kind: 'choice' }).success,
    ).toBe(false)
  })
})
