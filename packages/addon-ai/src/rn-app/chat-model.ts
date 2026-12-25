/**
 * chat-model — one conversation, pure: what happened in, the next state out (planning#1563).
 *
 * - One run at a time. Its id is on every event it causes: an event of any other run (stopped, of the chat before)
 *   changes nothing, so an answer lands in the chat that asked or nowhere.
 * - The text typed is never lost: a message no engine took (`too-long`, `consent-needed`) goes back to the field,
 *   unless the field already holds another text or the run was a redo; then the reason stays under the message.
 * - Nothing here is stored, logged or sent.
 */
import type {
  AiChatProgress,
  AiChatResult,
  AiChatTurn,
  AiDone,
  AiFailure,
  AiReach,
} from '@dominevo/viewer-kit'

export type AnswerEnd =
  | {
      readonly kind: 'done'
      readonly reach: AiReach
      readonly durationMs: number
      /** Cut at the longest answer. */
      readonly truncated: boolean
      /** How many of the oldest messages the engine did not get. */
      readonly droppedTurns: number
    }
  | { readonly kind: 'stopped' }
  | {
      readonly kind: 'failed'
      readonly failure: AiFailure
      /** From when one may ask again (epoch ms); `null` when nobody said it. */
      readonly retryAt: number | null
    }

export type Answer =
  | { readonly phase: 'waiting'; readonly since: number }
  | { readonly phase: 'writing'; readonly text: string }
  | { readonly phase: 'ended'; readonly text: string; readonly end: AnswerEnd }

/** A message of the person and the answer to it. */
export interface Exchange {
  readonly id: number
  readonly question: string
  readonly answer: Answer
}

/** Why a message is back in the field, or was not sent. */
export type ChatNotice =
  | {
      readonly kind: 'too-long'
      /** The most characters a message may have; `null` when the engine refused one that seemed to fit. */
      readonly maxChars: number | null
    }
  | { readonly kind: 'consent' }
  /** Nobody can answer right now: the words come from who could, as it is when they are drawn. */
  | { readonly kind: 'nobody' }

export interface ChatRun {
  readonly id: number
  readonly startedAt: number
  readonly redo: boolean
  /** Where the engine it was given is, whatever the choice becomes meanwhile. */
  readonly reach: AiReach
}

export interface ChatState {
  /** Another one for every new chat. */
  readonly chatId: number
  /** The next id of a run or an exchange; never used twice, also across chats. */
  readonly nextId: number
  /** The text being typed. */
  readonly draft: string
  readonly exchanges: readonly Exchange[]
  /** The answer being written: always that of the last exchange. */
  readonly run: ChatRun | null
  /** The person is being asked for their consent. */
  readonly asking: boolean
  readonly notice: ChatNotice | null
}

export type ChatEvent =
  | { readonly type: 'typed'; readonly text: string }
  | { readonly type: 'sent'; readonly now: number; readonly reach: AiReach }
  | { readonly type: 'redone'; readonly now: number; readonly reach: AiReach }
  | { readonly type: 'progress'; readonly runId: number; readonly progress: AiChatProgress }
  | {
      readonly type: 'settled'
      readonly runId: number
      readonly outcome: AiDone<AiChatResult> | AiFailure
      readonly now: number
    }
  | { readonly type: 'stopped' }
  | { readonly type: 'renewed' }
  | { readonly type: 'asking'; readonly asking: boolean }
  | { readonly type: 'noticed'; readonly notice: ChatNotice }

export const EMPTY_CHAT: ChatState = {
  chatId: 0,
  nextId: 1,
  draft: '',
  exchanges: [],
  run: null,
  asking: false,
  notice: null,
}

export function canRedo(state: ChatState): boolean {
  return state.run === null && !state.asking && state.exchanges.length > 0
}

/** The text of an answer so far. */
export function answerText(answer: Answer): string {
  return answer.phase === 'waiting' ? '' : answer.text
}

/** A message that no engine would take again: sent along, it would stop the next one too. */
function isLeftOut({ answer }: Exchange): boolean {
  if (answer.phase !== 'ended' || answer.end.kind !== 'failed') return false
  const { status } = answer.end.failure
  return status === 'refused' || status === 'too-long'
}

/** The conversation as it is sent, the last message last. Meant for a state with a run. */
export function turnsToAsk(state: ChatState): readonly AiChatTurn[] {
  const last = state.exchanges.at(-1)
  if (last === undefined) return []
  const before = state.exchanges.slice(0, -1).filter((exchange) => !isLeftOut(exchange))
  const turns = before.flatMap<AiChatTurn>(({ question, answer }) => {
    const text = answerText(answer)
    const asked: AiChatTurn = { role: 'person', text: question }
    return text === '' ? [asked] : [asked, { role: 'assistant', text }]
  })
  return [...turns, { role: 'person', text: last.question }]
}

function withLastAnswer(state: ChatState, answer: Answer): ChatState {
  const last = state.exchanges.at(-1)
  if (last === undefined) return state
  return { ...state, exchanges: [...state.exchanges.slice(0, -1), { ...last, answer }] }
}

/** The last answer ends with the text it had. */
function ended(state: ChatState, end: AnswerEnd): ChatState {
  const last = state.exchanges.at(-1)
  const text = last === undefined ? '' : answerText(last.answer)
  return { ...withLastAnswer(state, { phase: 'ended', text, end }), run: null }
}

function noticeOf(failure: AiFailure): ChatNotice | null {
  if (failure.status === 'too-long') return { kind: 'too-long', maxChars: null }
  return failure.status === 'consent-needed' ? { kind: 'consent' } : null
}

/** The message back in the field, or `null` when it stays in the conversation. */
function handedBack(state: ChatState, run: ChatRun, failure: AiFailure): ChatState | null {
  const notice = noticeOf(failure)
  const last = state.exchanges.at(-1)
  if (notice === null || last === undefined || run.redo) return null
  if (state.draft.trim() !== '' || answerText(last.answer) !== '') return null
  return {
    ...state,
    draft: last.question,
    exchanges: state.exchanges.slice(0, -1),
    run: null,
    notice,
  }
}

function settled(
  state: ChatState,
  run: ChatRun,
  outcome: AiDone<AiChatResult> | AiFailure,
  now: number,
): ChatState {
  if (outcome.status === 'cancelled') return ended(state, { kind: 'stopped' })
  if (outcome.status !== 'done') {
    const wait = outcome.status === 'limit-reached' ? outcome.retryAfterMs : null
    return (
      handedBack(state, run, outcome) ??
      ended(state, {
        kind: 'failed',
        failure: outcome,
        retryAt: wait === null ? null : now + wait,
      })
    )
  }
  if (outcome.text.trim() === '')
    return ended(state, { kind: 'failed', failure: { status: 'error' }, retryAt: null })
  const end: AnswerEnd = {
    kind: 'done',
    reach: outcome.reach,
    durationMs: Math.max(0, now - run.startedAt),
    truncated: outcome.truncated,
    droppedTurns: outcome.droppedTurns,
  }
  return { ...withLastAnswer(state, { phase: 'ended', text: outcome.text, end }), run: null }
}

export function reduceChat(state: ChatState, event: ChatEvent): ChatState {
  switch (event.type) {
    case 'typed':
      return { ...state, draft: event.text, notice: null }
    case 'sent': {
      const question = state.draft.trim()
      if (question === '' || state.run !== null) return state
      const exchange: Exchange = {
        id: state.nextId,
        question,
        answer: { phase: 'waiting', since: event.now },
      }
      return {
        ...state,
        nextId: state.nextId + 2,
        draft: '',
        notice: null,
        exchanges: [...state.exchanges, exchange],
        run: { id: state.nextId + 1, startedAt: event.now, redo: false, reach: event.reach },
      }
    }
    case 'redone':
      if (state.run !== null || state.exchanges.length === 0) return state
      return {
        ...withLastAnswer(state, { phase: 'waiting', since: event.now }),
        nextId: state.nextId + 1,
        notice: null,
        run: { id: state.nextId, startedAt: event.now, redo: true, reach: event.reach },
      }
    case 'progress':
      if (state.run?.id !== event.runId || event.progress.text === '') return state
      return withLastAnswer(state, { phase: 'writing', text: event.progress.text })
    case 'settled':
      if (state.run?.id !== event.runId) return state
      return settled(state, state.run, event.outcome, event.now)
    case 'stopped':
      return state.run === null ? state : ended(state, { kind: 'stopped' })
    case 'renewed':
      return {
        ...EMPTY_CHAT,
        chatId: state.chatId + 1,
        nextId: state.nextId,
        draft: state.draft,
      }
    case 'asking':
      return state.asking === event.asking ? state : { ...state, asking: event.asking }
    case 'noticed':
      return { ...state, notice: event.notice }
  }
}
