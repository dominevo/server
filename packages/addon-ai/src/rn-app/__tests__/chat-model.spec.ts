import type { AiChatResult, AiDone, AiFailure } from '@dominevo/viewer-kit'
import { describe, expect, it } from 'vitest'
import {
  type ChatEvent,
  type ChatState,
  canRedo,
  EMPTY_CHAT,
  partsOf,
  reduceChat,
  turnsToAsk,
} from '../chat-model.js'

const LIMITS = { contextTokens: null, maxInputChars: 100, maxOutputChars: 100, maxBatch: 1 }

const play = (events: readonly ChatEvent[], from: ChatState = EMPTY_CHAT): ChatState =>
  events.reduce(reduceChat, from)
const say = (text: string, now = 0): readonly ChatEvent[] => [
  { type: 'typed', text },
  { type: 'sent', now, reach: 'hub-local' },
]
const runOf = (state: ChatState): number => {
  if (state.run === null) throw new Error('no run')
  return state.run.id
}
const done = (text: string, extra: Partial<AiDone<AiChatResult>> = {}): AiDone<AiChatResult> => ({
  status: 'done',
  reach: 'hub-local',
  text,
  truncated: false,
  droppedTurns: 0,
  ...extra,
})
const settle = (state: ChatState, outcome: AiDone<AiChatResult> | AiFailure, now = 0): ChatState =>
  reduceChat(state, { type: 'settled', runId: runOf(state), outcome, now, service: null })
const write = (state: ChatState, text: string): ChatState =>
  reduceChat(state, {
    type: 'progress',
    runId: runOf(state),
    progress: { phase: text === '' ? 'thinking' : 'writing', text },
  })
const answered = (question: string, answer: string, from = EMPTY_CHAT): ChatState =>
  settle(play(say(question), from), done(answer))
const lastAnswer = (state: ChatState): unknown => state.exchanges.at(-1)?.answer

describe('sending', () => {
  it('moves the typed text into the conversation, trimmed, and waits for the first words', () => {
    const state = play(say('  ciao \n', 7))
    expect(state.draft).toBe('')
    expect(state.exchanges).toMatchObject([
      { question: 'ciao', answer: { phase: 'waiting', since: 7 } },
    ])
    expect(state.run).not.toBeNull()
  })

  it('sends nothing for an empty text, and nothing while an answer is being written', () => {
    expect(play(say('  \n '))).toMatchObject({ exchanges: [], run: null })
    const writing = play(say('uno'))
    const twice = play(say('due'), writing)
    expect(twice.exchanges).toHaveLength(1)
    expect(twice.draft).toBe('due')
    expect(twice.run).toEqual(writing.run)
  })
})

describe('the answer', () => {
  it('grows with the whole text so far, and thinking adds nothing', () => {
    const waiting = write(play(say('ciao', 3)), '')
    expect(lastAnswer(waiting)).toEqual({ phase: 'waiting', since: 3 })
    expect(lastAnswer(write(write(waiting, 'Ci'), 'Ciao'))).toEqual({
      phase: 'writing',
      parts: partsOf('Ciao'),
    })
  })

  it('ends with where it was written and how long it took', () => {
    const state = settle(
      play(say('ciao', 1000)),
      done('Ciao!', { truncated: true, droppedTurns: 2 }),
      5200,
    )
    expect(state.run).toBeNull()
    expect(lastAnswer(state)).toEqual({
      phase: 'ended',
      parts: partsOf('Ciao!'),
      end: {
        kind: 'done',
        reach: 'hub-local',
        durationMs: 4200,
        truncated: true,
        droppedTurns: 2,
        service: null,
        model: null,
        homeLeftOut: null,
      },
    })
  })

  it('an answer without a word is a failure, not an empty answer', () => {
    expect(lastAnswer(settle(play(say('ciao')), done('  ')))).toMatchObject({
      end: { kind: 'failed', failure: { status: 'error' } },
    })
  })

  it('keeps what had arrived when it is stopped, and drops what comes later', () => {
    const writing = write(play(say('ciao')), 'Ciao! Purtroppo')
    const runId = runOf(writing)
    const stopped = reduceChat(writing, { type: 'stopped' })
    expect(lastAnswer(stopped)).toEqual({
      phase: 'ended',
      parts: partsOf('Ciao! Purtroppo'),
      end: { kind: 'stopped' },
    })
    const late = play(
      [
        { type: 'progress', runId, progress: { phase: 'writing', text: 'tardi' } },
        { type: 'settled', runId, outcome: done('tardi'), now: 9, service: null },
      ],
      stopped,
    )
    expect(late).toBe(stopped)
  })

  it('a run the shell ended (app hidden, server changed) reads as stopped', () => {
    expect(
      lastAnswer(settle(write(play(say('ciao')), 'Ci'), { status: 'cancelled' })),
    ).toMatchObject({ parts: partsOf('Ci'), end: { kind: 'stopped' } })
  })

  it('a lost connection keeps the part that arrived', () => {
    const lost: AiFailure = { status: 'unavailable', reason: 'hub-unreachable' }
    expect(lastAnswer(settle(write(play(say('ciao')), 'Ciao'), lost))).toMatchObject({
      parts: partsOf('Ciao'),
      end: { kind: 'failed', failure: lost },
    })
  })

  it('a limit remembers which one it is and when it starts again', () => {
    const state = settle(play(say('ciao')), { status: 'limit-reached', retryAfterMs: 60_000 }, 1000)
    expect(lastAnswer(state)).toMatchObject({
      end: { kind: 'failed', limit: { kind: 'minute', passesAt: 61_000 } },
    })
    const never = settle(play(say('ciao')), { status: 'limit-reached', retryAfterMs: null }, 1000)
    expect(lastAnswer(never)).toMatchObject({ end: { limit: { kind: 'unknown' } } })
    const other = settle(play(say('ciao')), { status: 'busy' }, 1000)
    expect(lastAnswer(other)).toMatchObject({ end: { kind: 'failed', limit: null } })
  })
})

describe('a message nobody took goes back to the field', () => {
  const tooLong: AiFailure = { status: 'too-long', limits: LIMITS }

  it('too long, or a consent that no longer holds', () => {
    const long = settle(play(say('lungo')), tooLong)
    expect(long).toMatchObject({
      draft: 'lungo',
      exchanges: [],
      run: null,
      notice: { kind: 'too-long', maxChars: null },
    })
    const consent = settle(play(say('ciao')), { status: 'consent-needed', reach: 'hub-cloud' })
    expect(consent).toMatchObject({ draft: 'ciao', exchanges: [], notice: { kind: 'consent' } })
  })

  it('stays in the conversation when the field already holds another text', () => {
    const state = settle(reduceChat(play(say('lungo')), { type: 'typed', text: 'altro' }), tooLong)
    expect(state.draft).toBe('altro')
    expect(state.exchanges).toMatchObject([
      { question: 'lungo', answer: { end: { kind: 'failed' } } },
    ])
  })

  it('the notice goes when the text changes', () => {
    const state = settle(play(say('lungo')), tooLong)
    expect(reduceChat(state, { type: 'typed', text: 'lung' }).notice).toBeNull()
  })
})

describe('redo', () => {
  it('replaces the last answer and asks the same question', () => {
    const two = answered('due', 'B', answered('uno', 'A'))
    const redone = reduceChat(two, { type: 'redone', now: 5, reach: 'hub-local' })
    expect(redone.exchanges).toHaveLength(2)
    expect(redone.exchanges[0]).toBe(two.exchanges[0])
    expect(redone.exchanges[1]).toMatchObject({
      question: 'due',
      answer: { phase: 'waiting', since: 5 },
    })
    expect(turnsToAsk(redone)).toEqual([
      { role: 'person', text: 'uno' },
      { role: 'assistant', text: 'A' },
      { role: 'person', text: 'due' },
    ])
  })

  it('does not run in an empty chat, nor while an answer is being written', () => {
    expect(canRedo(EMPTY_CHAT)).toBe(false)
    expect(reduceChat(EMPTY_CHAT, { type: 'redone', now: 0, reach: 'hub-local' })).toBe(EMPTY_CHAT)
    const writing = play(say('uno'))
    expect(canRedo(writing)).toBe(false)
    expect(reduceChat(writing, { type: 'redone', now: 0, reach: 'hub-local' })).toBe(writing)
  })

  it('a redo that turns out too long stays in the conversation, the field is not touched', () => {
    const redone = reduceChat(answered('uno', 'A'), { type: 'redone', now: 0, reach: 'hub-local' })
    const state = settle(redone, { status: 'too-long', limits: LIMITS })
    expect(state.draft).toBe('')
    expect(state.exchanges).toHaveLength(1)
  })
})

describe('a redo that brings no answer', () => {
  const good = answered('uno', 'A')
  const redo = (from = good): ChatState =>
    reduceChat(from, { type: 'redone', now: 5, reach: 'hub-local' })
  const failures: readonly AiFailure[] = [
    { status: 'limit-reached', retryAfterMs: 60_000 },
    { status: 'busy' },
    { status: 'unavailable', reason: 'hub-unreachable' },
    { status: 'too-long', limits: LIMITS },
    { status: 'consent-needed', reach: 'hub-cloud' },
  ]

  it('puts the answer it was to replace back, and says why', () => {
    for (const failure of failures) {
      const state = settle(redo(), failure, 1000)
      expect(state.exchanges).toEqual(good.exchanges)
      expect(state).toMatchObject({
        run: null,
        draft: '',
        notice: { kind: 'kept', end: { failure } },
      })
    }
    expect(settle(redo(), { status: 'limit-reached', retryAfterMs: 60_000 }, 1000)).toMatchObject({
      notice: { end: { limit: { kind: 'minute', passesAt: 61_000 } } },
    })
    // An answer without a word is none either.
    expect(settle(redo(), done(' ')).exchanges).toEqual(good.exchanges)
  })

  it('also when it is stopped before the first word, by the person or by the shell', () => {
    for (const state of [
      reduceChat(redo(), { type: 'stopped' }),
      settle(redo(), { status: 'cancelled' }),
    ]) {
      expect(state.exchanges).toEqual(good.exchanges)
      expect(state).toMatchObject({ run: null, notice: { kind: 'kept', end: { kind: 'stopped' } } })
    }
  })

  it('goes with the next message, as it did before', () => {
    const state = settle(redo(), { status: 'too-long', limits: LIMITS })
    expect(turnsToAsk(play(say('due'), state))).toEqual([
      { role: 'person', text: 'uno' },
      { role: 'assistant', text: 'A' },
      { role: 'person', text: 'due' },
    ])
  })

  it('keeps the new words when some had arrived', () => {
    const state = reduceChat(write(redo(), 'Nuova'), { type: 'stopped' })
    expect(lastAnswer(state)).toMatchObject({ parts: partsOf('Nuova'), end: { kind: 'stopped' } })
    expect(state.notice).toBeNull()
  })

  it('had no words to put back: the new reason takes the place of the old one', () => {
    const empty = settle(play(say('uno')), { status: 'busy' })
    const state = settle(redo(empty), { status: 'limit-reached', retryAfterMs: null })
    expect(lastAnswer(state)).toMatchObject({ end: { failure: { status: 'limit-reached' } } })
    expect(state.notice).toBeNull()
  })
})

describe('what is sent again with the next message', () => {
  it('a stopped answer goes with what had arrived, an unanswered question alone', () => {
    const stopped = reduceChat(write(play(say('uno')), 'Mezza'), { type: 'stopped' })
    const lost = settle(play(say('due'), stopped), {
      status: 'unavailable',
      reason: 'hub-unreachable',
    })
    expect(turnsToAsk(play(say('tre'), lost))).toEqual([
      { role: 'person', text: 'uno' },
      { role: 'assistant', text: 'Mezza' },
      { role: 'person', text: 'due' },
      { role: 'person', text: 'tre' },
    ])
  })

  it('a refused or too long message is not, so that it does not stop the next one too', () => {
    const refused = settle(play(say('no')), { status: 'refused', by: 'guardrail' })
    expect(turnsToAsk(play(say('si'), refused))).toEqual([{ role: 'person', text: 'si' }])
  })
})

describe('a new chat', () => {
  it('forgets the conversation, keeps the text being typed, and hears nothing of the old run', () => {
    const writing = reduceChat(play(say('uno')), { type: 'typed', text: 'bozza' })
    const fresh = reduceChat(writing, { type: 'renewed', conversation: 'two' })
    expect(fresh).toMatchObject({
      conversation: 'two',
      pick: null,
      draft: 'bozza',
      exchanges: [],
      run: null,
      asking: false,
    })
    expect(fresh.chatId).not.toBe(writing.chatId)
    const late: ChatEvent = {
      type: 'settled',
      runId: runOf(writing),
      outcome: done('A'),
      now: 1,
      service: null,
    }
    expect(reduceChat(fresh, late)).toBe(fresh)
    // The next run of the new chat is not mistaken for the old one.
    expect(runOf(play([{ type: 'sent', now: 0, reach: 'hub-local' }], fresh))).not.toBe(
      runOf(writing),
    )
  })
})
