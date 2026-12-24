import { describe, expect, it } from 'vitest'
import {
  NOTIFICATION_CONTENT_RENDERER_VERSION,
  NOTIFICATION_CONTENT_VERSION,
  NotificationAnswersRequestRefusalSchema,
  NotificationAnswersRequestSchema,
  NotificationAnswersResponseSchema,
  NotificationAnswersStateSchema,
  NotificationContentSchema,
  WIDGET_RENDERER_VERSION,
  judgeNotificationContent,
} from '../../index.js'
import vectors from '../notification-ask-contract-vectors.json'

type Json = Record<string, unknown>

const tree = { kind: 'text', bind: 'practice.due' }
const data = {
  records: { practice: { due: { t: 'text', v: '12 words to review' } } },
  collections: {},
}
const step = (id: string, extra: Json = {}): Json => ({
  id,
  prompt: 'What does it mean?',
  subject: 'das Haus',
  choices: [
    { id: 'a', text: 'la strada' },
    { id: 'b', text: 'la casa' },
  ],
  correct: 'b',
  ...extra,
})
const ask = (steps: Json[], extra: Json = {}): Json => ({
  kind: 'pick-one',
  steps,
  labels: { next: 'Next', finish: 'See the result' },
  end: {
    titles: Array.from(
      { length: steps.filter((s) => s['correct'] !== undefined).length + 1 },
      (_, i) => `${i} right`,
    ),
  },
  ...extra,
})
const refusalOf = (block: unknown): string => {
  const verdict = judgeNotificationContent({ tree, data, ask: block })
  return verdict.ok ? 'ok' : `${verdict.reason} ${verdict.detail ?? ''}`
}

describe('the answer block of a notification content (planning#1504)', () => {
  it('freezes the contract example byte for byte, at renderer 2', () => {
    const verdict = judgeNotificationContent(vectors.draft)
    if (!verdict.ok) throw new Error(`${verdict.reason} ${verdict.detail ?? ''}`)
    expect(verdict.json).toBe(JSON.stringify(vectors.content))
    expect(verdict.content.minRenderer).toBe(2)
    expect(NotificationContentSchema.safeParse(vectors.content).success).toBe(true)
  })

  it('a content without a block keeps the bytes and the renderer it had', () => {
    const verdict = judgeNotificationContent({ tree, data })
    if (!verdict.ok) throw new Error(verdict.reason)
    expect(verdict.json).toBe(JSON.stringify({ v: 1, minRenderer: 1, tree, data }))
    expect(NOTIFICATION_CONTENT_VERSION).toBe(1)
    expect(NOTIFICATION_CONTENT_RENDERER_VERSION).toBe(2)
    expect(WIDGET_RENDERER_VERSION).toBe(2)
  })

  it('a stored content that carries a block under renderer 1 is not a content', () => {
    // Renderer 1 ignores a key it does not know: it would draw the tree without the questions.
    expect(
      NotificationContentSchema.safeParse({ ...vectors.content, minRenderer: 1 }).success,
    ).toBe(false)
    expect(
      NotificationContentSchema.safeParse({ ...vectors.content, minRenderer: 2 }).success,
    ).toBe(true)
  })

  it('takes one to ten steps, and a step with no right choice', () => {
    expect(refusalOf(ask([step('w:1')]))).toBe('ok')
    expect(refusalOf(ask(Array.from({ length: 10 }, (_, i) => step(`w:${i}`))))).toBe('ok')
    expect(refusalOf(ask([step('m:series', { correct: undefined })]))).toBe('ok')
  })

  it('refuses eleven steps and none', () => {
    expect(refusalOf(ask(Array.from({ length: 11 }, (_, i) => step(`w:${i}`))))).toBe(
      'bad-ask ask.steps',
    )
    expect(refusalOf(ask([], { end: { titles: ['done'] } }))).toBe('bad-ask ask.steps')
  })

  it('refuses a right choice that is not among the choices', () => {
    expect(refusalOf(ask([step('w:1'), step('w:2', { correct: 'z' })]))).toBe(
      'bad-ask ask.steps.1.correct',
    )
  })

  it('refuses a step id or a choice id used twice', () => {
    expect(refusalOf(ask([step('w:1'), step('w:1')]))).toBe('bad-ask ask.steps.1.id')
    const twice = step('w:1', {
      choices: [
        { id: 'a', text: 'la strada' },
        { id: 'a', text: 'la casa' },
      ],
      correct: 'a',
    })
    expect(refusalOf(ask([twice]))).toBe('bad-ask ask.steps.0.choices.1.id')
  })

  it('refuses end titles that do not count the steps with a right choice', () => {
    const steps = [step('w:1'), step('w:2'), step('m:1', { correct: undefined })]
    expect(refusalOf(ask(steps))).toBe('ok')
    expect(refusalOf(ask(steps, { end: { titles: ['0', '1', '2', '3'] } }))).toBe(
      'bad-ask ask.end.titles',
    )
    expect(refusalOf(ask(steps, { end: { titles: ['0', '1'] } }))).toBe('bad-ask ask.end.titles')
  })

  it('refuses anything over a limit or outside the vocabulary, by its path', () => {
    expect(refusalOf(ask([step('w:1', { prompt: 'p'.repeat(81) })]))).toBe(
      'bad-ask ask.steps.0.prompt',
    )
    expect(refusalOf(ask([step('w:1', { subject: 's'.repeat(201) })]))).toBe(
      'bad-ask ask.steps.0.subject',
    )
    expect(refusalOf(ask([step('bad id')]))).toBe('bad-ask ask.steps.0.id')
    expect(
      refusalOf(ask([step('w:1', { choices: [{ id: 'a', text: 'one' }], correct: 'a' })])),
    ).toBe('bad-ask ask.steps.0.choices')
    expect(refusalOf(ask([step('w:1', { action: 'unlock' })]))).toBe('bad-ask ask.steps.0')
    expect(refusalOf(ask([step('w:1')], { kind: 'free-text' }))).toBe('bad-ask ask.kind')
    expect(refusalOf('pick-one')).toBe('bad-ask ask')
  })

  it('refuses a word that is empty once trimmed, by its path', () => {
    const blank = '  \t '
    expect(refusalOf(ask([step('s1', { prompt: blank })]))).toBe('bad-ask ask.steps.0.prompt')
    expect(refusalOf(ask([step('s1', { subject: blank })]))).toBe('bad-ask ask.steps.0.subject')
    expect(refusalOf(ask([step('s1', { progress: blank })]))).toBe('bad-ask ask.steps.0.progress')
    expect(refusalOf(ask([step('s1', { reveal: blank })]))).toBe('bad-ask ask.steps.0.reveal')
    expect(
      refusalOf(
        ask([
          step('s1', {
            choices: [
              { id: 'a', text: 'la strada' },
              { id: 'b', text: blank },
            ],
          }),
        ]),
      ),
    ).toBe('bad-ask ask.steps.0.choices.1.text')
    expect(refusalOf(ask([step('s1')], { labels: { next: blank, finish: 'End' } }))).toBe(
      'bad-ask ask.labels.next',
    )
    expect(refusalOf(ask([step('s1')], { labels: { next: 'Next', finish: blank } }))).toBe(
      'bad-ask ask.labels.finish',
    )
    expect(refusalOf(ask([step('s1')], { end: { titles: ['0 right', blank] } }))).toBe(
      'bad-ask ask.end.titles.1',
    )
    expect(
      refusalOf(ask([step('s1')], { end: { titles: ['0 right', '1 right'], open: blank } })),
    ).toBe('bad-ask ask.end.open')
    expect(refusalOf(ask([step(' ')]))).toBe('bad-ask ask.steps.0.id')
    expect(
      refusalOf(
        ask([
          step('s1', {
            choices: [
              { id: ' ', text: 'la strada' },
              { id: 'b', text: 'la casa' },
            ],
          }),
        ]),
      ),
    ).toBe('bad-ask ask.steps.0.choices.0.id')
    // A word with a space around it is a word.
    expect(
      judgeNotificationContent({ tree, data, ask: ask([step('s1', { prompt: ' ok ' })]) }).ok,
    ).toBe(true)
  })

  it('the answers examples are the wire shapes', () => {
    expect(NotificationAnswersRequestSchema.safeParse(vectors.answersRequest).success).toBe(true)
    expect(NotificationAnswersResponseSchema.safeParse(vectors.answersResponse).success).toBe(true)
    expect(NotificationAnswersStateSchema.safeParse(vectors.answersState).success).toBe(true)
    for (const refusal of vectors.requestRefusals) {
      expect(NotificationAnswersRequestRefusalSchema.safeParse(refusal.body.reason).success).toBe(
        true,
      )
    }
  })

  it('a request holds one to ten answers and no other word', () => {
    const answer = { step: 'w:1', choice: 'a', at: 1_798_100_000_000 }
    expect(NotificationAnswersRequestSchema.safeParse({ answers: [] }).success).toBe(false)
    expect(
      NotificationAnswersRequestSchema.safeParse({
        answers: Array.from({ length: 11 }, () => answer),
      }).success,
    ).toBe(false)
    expect(
      NotificationAnswersRequestSchema.safeParse({ answers: [{ ...answer, correct: true }] })
        .success,
    ).toBe(false)
  })
})
