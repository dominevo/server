import { describe, expect, it } from 'vitest'
import {
  NOTIFICATION_CHOICE_CODE_PREFIX,
  NOTIFICATION_RAISE_MAX_CHOICES,
  NotificationActionSchema,
  NotificationAnswerDeliverInputSchema,
  NotificationRaiseInputSchema,
  NotificationRaiseRefusedReasonSchema,
} from '../../index.js'
import vectors from '../../schemas/notification-ask-contract-vectors.json'

const raise = {
  occurrenceKey: 'practice:1',
  recipients: [{ kind: 'user', userId: 'u1' }],
  title: 'Time to practise',
  body: 'das Haus',
}
const choice = (id: string, label = 'In 1 hour'): Record<string, unknown> => ({ id, label })

describe('raise carries choices (planning#1504)', () => {
  it('keeps up to three choices, each with an id, a label and an optional icon', () => {
    const choices = [choice('h1'), { ...choice('tomorrow', 'Tomorrow morning'), icon: 'snooze' }]
    expect(NotificationRaiseInputSchema.parse({ ...raise, choices }).choices).toEqual(choices)
    expect(NotificationRaiseInputSchema.parse(raise).choices).toBeUndefined()
    expect(NOTIFICATION_RAISE_MAX_CHOICES).toBe(3)
  })

  it('refuses none, and one more than the most', () => {
    const four = ['a', 'b', 'c', 'd'].map((id) => choice(id))
    expect(NotificationRaiseInputSchema.safeParse({ ...raise, choices: [] }).success).toBe(false)
    expect(NotificationRaiseInputSchema.safeParse({ ...raise, choices: four }).success).toBe(false)
    expect(
      NotificationRaiseInputSchema.safeParse({ ...raise, choices: four.slice(0, 3) }).success,
    ).toBe(true)
  })

  it('refuses a blank or an over-long label, an id outside the answer vocabulary, an unknown icon', () => {
    const bad = [
      choice('h1', '   '),
      choice('h1', ''),
      choice('h1', 'x'.repeat(25)),
      choice('has space'),
      choice('x'.repeat(17)),
      { ...choice('h1'), icon: 'clock' },
    ]
    for (const one of bad) {
      expect(NotificationRaiseInputSchema.safeParse({ ...raise, choices: [one] }).success).toBe(
        false,
      )
    }
  })

  it('a repeated id is left to the centre, which answers it by name', () => {
    // The schema lets it through so every recipient is told `bad-choices`, not a parse error.
    const twice = [choice('h1'), choice('h1', 'Later')]
    expect(NotificationRaiseInputSchema.safeParse({ ...raise, choices: twice }).success).toBe(true)
    expect(NotificationRaiseRefusedReasonSchema.options).toContain('bad-choices')
  })
})

describe('a tapped choice is handed over (planning#1504)', () => {
  const base = {
    answerId: 'a'.repeat(40),
    occurrenceKey: 'practice:1',
    userId: 'u1',
    answeredAt: 1,
    attempt: 1,
  }

  it('kind `choice` names the choice alone, with no step', () => {
    const answer = { ...base, kind: 'choice', choiceId: 'h1' }
    expect(NotificationAnswerDeliverInputSchema.parse(answer)).toEqual(answer)
  })

  it('kind `step` still names its step, and no other kind exists', () => {
    const answer = { ...base, kind: 'step', stepId: 'w1', choiceId: 'a', correct: true }
    expect(NotificationAnswerDeliverInputSchema.parse(answer)).toEqual(answer)
    expect(
      NotificationAnswerDeliverInputSchema.safeParse({ ...base, kind: 'tap', choiceId: 'h1' })
        .success,
    ).toBe(false)
  })
})

describe('a button with a code and no link (planning#1504)', () => {
  it('an action carries a code the app posts to the action route', () => {
    const action = { id: 'choice-h1', label: 'In 1 hour', code: 'c.h1', mode: 'background' }
    expect(NotificationActionSchema.parse(action)).toEqual(action)
    expect(NOTIFICATION_CHOICE_CODE_PREFIX).toBe('c.')
    expect(NotificationActionSchema.safeParse({ ...action, code: '' }).success).toBe(false)
    expect(NotificationActionSchema.safeParse({ ...action, code: 'x'.repeat(129) }).success).toBe(
      false,
    )
  })
})

describe('the frozen contract examples', () => {
  it('name nothing about choices: the file is the one agreed for the answer block', () => {
    expect(Object.keys(vectors)).toEqual([
      'draft',
      'content',
      'answersRequest',
      'answersResponse',
      'answersState',
      'requestRefusals',
    ])
  })
})
