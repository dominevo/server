/**
 * chat-model — one conversation, pure: what happened in, the next state out (planning#1563).
 *
 * - One run at a time. Its id is on every event it causes: an event of any other run (stopped, of the chat before)
 *   changes nothing, so an answer lands in the chat that asked or nowhere.
 * - The text typed is never lost: a message no engine took (`too-long`, `consent-needed`) goes back to the field,
 *   unless the field already holds another text or the run was a redo; then the reason stays under the message.
 * - An answer is never lost to a redo that brings none: it comes back, and the reason is said at the field.
 * - What was looked at in the home belongs to the run that looked: it goes when the answer is asked again, and comes
 *   back with the answer that comes back.
 * - A photo is only its id here. One that is not on the phone any more is left out of what is sent: a run with it fails.
 * - Nothing here is stored, logged or sent.
 */
import type {
  AiChatProgress,
  AiChatResult,
  AiChatTurn,
  AiDone,
  AiFailure,
  AiHomeLeftOut,
  AiReach,
} from '@dominevo/viewer-kit'
import { type ReachedLimit, reachedLimit } from './chat-limit.js'
import type { ChatPick } from './chat-pick.js'
import type { PhotoProblem } from './photo-kit.js'
import {
  type ChangeEnding,
  type ChangeResult,
  field,
  type HomeLook,
  type PassedOver,
} from './home-looks.js'

/** Which photo could not be read when it was to be sent. */
export interface UnreadPhoto {
  /** Its place in its message, from 1, and how many that message has. */
  readonly n: number
  readonly count: number
  /** Of the message that was being sent, not of one before. */
  readonly last: boolean
}

/** An end that may come without a word. */
export type KeptEnd =
  | { readonly kind: 'stopped' }
  | {
      readonly kind: 'failed'
      readonly failure: AiFailure
      /** Set when a limit is why. */
      readonly limit: ReachedLimit | null
      /** Set when a photo that could not be read is why. */
      readonly photo?: UnreadPhoto
    }

export type AnswerEnd =
  | {
      readonly kind: 'done'
      readonly reach: AiReach
      readonly durationMs: number
      /** Cut at the longest answer. */
      readonly truncated: boolean
      /** How many of the oldest messages the engine did not get. */
      readonly droppedTurns: number
      /** The name of the service online that wrote it; `null` = none, or none to show. */
      readonly service: string | null
      /** The name of the model of the hub that wrote it; `null` = none, or the hub did not say. */
      readonly model: string | null
      /** Why it was written without the data of the home; `null` = nothing was left out. */
      readonly homeLeftOut: AiHomeLeftOut | null
      /** The person's own accounts that did not answer before it; absent = none. */
      readonly passedOver?: readonly PassedOver[]
    }
  | KeptEnd

/**
 * One piece of an answer. All an engine writes today is Markdown; an answer is a list so that a piece of another kind
 * takes its place between two texts.
 */
export interface AnswerPart {
  readonly kind: 'markup'
  /** As the engine wrote it. */
  readonly text: string
}

export type Answer =
  /** `since: null`: not for the engine but for the person, who is being asked something. */
  | { readonly phase: 'waiting'; readonly since: number | null }
  | { readonly phase: 'writing'; readonly parts: readonly AnswerPart[] }
  | {
      readonly phase: 'ended'
      readonly parts: readonly AnswerPart[]
      readonly end: AnswerEnd
    }

/** Where one proposed change is, for its card. */
export type CardState =
  | {
      readonly kind: 'waiting'
      /** After this the hub no longer takes an answer. */
      readonly until: number
      /** An answer was given and the hub was not heard: it may have been made. */
      readonly unheard: boolean
    }
  | { readonly kind: 'answering'; readonly confirm: boolean; readonly before: CardState }
  | ({ readonly kind: 'ended' } & ChangeEnding)

/** A photo of the person, by the id the kit knows it by. Its size is there before it is drawn. */
export interface ChatPhoto {
  readonly id: string
  readonly width: number
  readonly height: number
}

/** A message of the person and the answer to it. */
export interface Exchange {
  readonly id: number
  /** Empty: only photos. */
  readonly question: string
  readonly photos: readonly ChatPhoto[]
  /** Epoch ms; of the last time, when it was asked again: what was looked at in the home is of then. */
  readonly askedAt: number
  readonly answer: Answer
  /** The run its answer came from, or comes from. */
  readonly runId: number
  /** What was looked at in the home for it. */
  readonly looks: readonly HomeLook[]
  /** The cards of the changes proposed in it, by their token. */
  readonly cards: Readonly<Record<string, CardState>>
}

/** An exchange of a chat opened again: ended, whatever it was. */
export interface PastExchange extends Pick<Exchange, 'question' | 'photos' | 'askedAt' | 'looks'> {
  readonly answer: Extract<Answer, { phase: 'ended' }>
}

/** One of the chats kept. */
export interface OpenedChat {
  readonly conversation: string
  readonly pick: ChatPick
  readonly exchanges: readonly PastExchange[]
}

/** Why a message is back in the field, or was not sent. */
export type ChatNotice =
  | {
      readonly kind: 'too-long'
      /** The most characters a message may have; `null` when the engine refused one that seemed to fit. */
      readonly maxChars: number | null
    }
  | { readonly kind: 'consent' }
  /** A photo was not added. */
  | { readonly kind: 'photo'; readonly problem: PhotoProblem }
  /** Nobody can answer right now: the words come from who could, as it is when they are drawn. */
  | { readonly kind: 'nobody' }
  /** The answer asked again did not come, and the one before is back. */
  | { readonly kind: 'kept'; readonly end: KeptEnd }

export interface ChatRun {
  readonly id: number
  readonly startedAt: number
  readonly redo: boolean
  /** What a redo is to replace, when its answer had words: back in its place if the run ends without any. */
  readonly replaced: Exchange | null
  /** Where the engine it was given is, whatever the choice becomes meanwhile. */
  readonly reach: AiReach
  /** Whom it was given to; a pick changed meanwhile is for the next one. */
  readonly pick: ChatPick | null
}

export interface ChatState {
  /** Another one for every new chat. */
  readonly chatId: number
  /** The name of this conversation, for the kit and the hub: the same when it is opened again. */
  readonly conversation: string
  /** Who answers this chat; `null` = nothing was asked or picked yet, and it is whoever usually does. */
  readonly pick: ChatPick | null
  /** The next id of a run or an exchange; never used twice, also across chats. */
  readonly nextId: number
  /** The text being typed. */
  readonly draft: string
  /** The photos that go with it. */
  readonly photos: readonly ChatPhoto[]
  /** The ids of the photos of this chat that are not on the phone any more. */
  readonly lost: readonly string[]
  readonly exchanges: readonly Exchange[]
  /** The answer being written: always that of the last exchange. */
  readonly run: ChatRun | null
  /** The person is being asked for their consent. */
  readonly asking: boolean
  readonly notice: ChatNotice | null
}

export type ChatEvent =
  | { readonly type: 'typed'; readonly text: string }
  /** All the photos of the message being written. */
  | { readonly type: 'photos'; readonly photos: readonly ChatPhoto[] }
  | { readonly type: 'lost'; readonly ids: readonly string[] }
  | { readonly type: 'sent'; readonly now: number; readonly reach: AiReach }
  | { readonly type: 'redone'; readonly now: number; readonly reach: AiReach }
  | { readonly type: 'progress'; readonly runId: number; readonly progress: AiChatProgress }
  | {
      readonly type: 'settled'
      readonly runId: number
      readonly outcome: AiDone<AiChatResult> | AiFailure
      readonly now: number
      /** The name of the service online that answered; `null` = none, or none to show. */
      readonly service: string | null
    }
  /** What was looked at so far, or, after the answer, all of it. */
  | {
      readonly type: 'looked'
      readonly runId: number
      readonly looks: readonly HomeLook[]
      readonly passedOver?: readonly PassedOver[]
      readonly now: number
    }
  /** The person tapped a card. */
  | { readonly type: 'answering'; readonly token: string; readonly confirm: boolean }
  /** What the hub said to it; `null` = it was not heard. */
  | { readonly type: 'answered'; readonly token: string; readonly result: ChangeResult | null }
  /** The hub needs the person's word about the data of the home: nothing runs until they give it. */
  | { readonly type: 'held'; readonly runId: number }
  /** The person answered about the data of the home, and the engine starts again: the same run, from its beginning. */
  | { readonly type: 'resumed'; readonly runId: number; readonly now: number }
  | { readonly type: 'stopped' }
  | { readonly type: 'renewed'; readonly conversation: string }
  /** Another chat, one of those kept. */
  | ({ readonly type: 'opened' } & OpenedChat)
  /** Who answers from the next question on. */
  | { readonly type: 'picked'; readonly pick: ChatPick }
  | { readonly type: 'asking'; readonly asking: boolean }
  | { readonly type: 'noticed'; readonly notice: ChatNotice }

export const EMPTY_CHAT: ChatState = {
  chatId: 0,
  conversation: '',
  pick: null,
  nextId: 1,
  draft: '',
  photos: [],
  lost: [],
  exchanges: [],
  run: null,
  asking: false,
  notice: null,
}

/** Said under an answer that came: while it is written nobody knows yet who it will be from. */
function withPassedOver(answer: Answer, passedOver: readonly PassedOver[]): Answer {
  if (passedOver.length === 0 || answer.phase !== 'ended' || answer.end.kind !== 'done')
    return answer
  return { ...answer, end: { ...answer.end, passedOver } }
}

/** A card not seen before waits from now on. */
function withCards(
  cards: Exchange['cards'],
  looks: readonly HomeLook[],
  now: number,
): Exchange['cards'] {
  const fresh = looks.flatMap(({ proposal }): (readonly [string, CardState])[] =>
    proposal?.kind === 'change' && cards[proposal.token] === undefined
      ? [[proposal.token, { kind: 'waiting', until: now + proposal.expiresInMs, unheard: false }]]
      : [],
  )
  return fresh.length === 0 ? cards : { ...cards, ...Object.fromEntries(fresh) }
}

function withCard(
  state: ChatState,
  token: string,
  next: (card: CardState) => CardState,
): ChatState {
  return {
    ...state,
    exchanges: state.exchanges.map((exchange) => {
      const card = exchange.cards[token]
      return card === undefined
        ? exchange
        : { ...exchange, cards: { ...exchange.cards, [token]: next(card) } }
    }),
  }
}

/** The card of a token, wherever it is. */
export function cardOf(state: ChatState, token: string): CardState | null {
  return state.exchanges.find(({ cards }) => cards[token] !== undefined)?.cards[token] ?? null
}

function afterAnswer(card: CardState, result: ChangeResult | null): CardState {
  if (card.kind !== 'answering') return card
  const { before, confirm } = card
  const unheard = before.kind === 'waiting' && before.unheard
  if (result === null)
    // A no that was not heard changes nothing: only a yes may have been carried out.
    return before.kind === 'waiting' ? { ...before, unheard: unheard || confirm } : before
  return { kind: 'ended', result, maybe: result.end === 'gone' && unheard }
}

type Asked = Pick<Exchange, 'question' | 'photos'>

/** `null`: it had no word, and its photos are gone. */
function askedTurn({ question, photos }: Asked, lost: readonly string[]): AiChatTurn | null {
  const images = photos.map(({ id }) => id).filter((id) => !lost.includes(id))
  if (images.length > 0) return { role: 'person', text: question, images }
  return question === '' ? null : { role: 'person', text: question }
}

/** Something of the last message can still be sent. */
function hasLast({ exchanges, lost }: ChatState): boolean {
  const last = exchanges.at(-1)
  return last !== undefined && askedTurn(last, lost) !== null
}

export function canRedo(state: ChatState): boolean {
  return state.run === null && !state.asking && hasLast(state)
}

/** Every photo this chat still needs, those of the message being written included. */
export function photoIdsOf({ photos, exchanges, run }: ChatState): readonly string[] {
  const all = [...exchanges, ...(run?.replaced ? [run.replaced] : [])]
  return [...photos, ...all.flatMap((exchange) => exchange.photos)].map(({ id }) => id)
}

/** Some photo of this chat, or of the message being written, is still to be looked at. */
export const hasPhotos = (state: ChatState): boolean =>
  photoIdsOf(state).some((id) => !state.lost.includes(id))

/** What an engine wrote, as parts. */
export function partsOf(text: string): readonly AnswerPart[] {
  return text === '' ? [] : [{ kind: 'markup', text }]
}

/** The text of an answer so far, as it is copied and sent along with the next question. */
export function answerText(answer: Answer): string {
  return answer.phase === 'waiting' ? '' : answer.parts.map(({ text }) => text).join('\n\n')
}

/** A message that no engine would take again: sent along, it would stop the next one too. */
function isLeftOut({ answer }: Exchange): boolean {
  if (answer.phase !== 'ended' || answer.end.kind !== 'failed') return false
  const { status } = answer.end.failure
  return status === 'refused' || status === 'too-long'
}

function turnsOf(exchanges: readonly Exchange[], lost: readonly string[]): readonly AiChatTurn[] {
  const kept = exchanges.filter((exchange) => !isLeftOut(exchange))
  return kept.flatMap<AiChatTurn>((exchange) => {
    const text = answerText(exchange.answer)
    const asked = askedTurn(exchange, lost)
    // An answer without its question would open the conversation, which some models refuse.
    if (asked === null) return []
    return text === '' ? [asked] : [asked, { role: 'assistant', text }]
  })
}

/** The conversation as it is sent, the last message last; empty when nothing of that is left. Meant for a state with a run. */
export function turnsToAsk({ exchanges, lost }: ChatState): readonly AiChatTurn[] {
  const last = exchanges.at(-1)
  const asked = last === undefined ? null : askedTurn(last, lost)
  return asked === null ? [] : [...turnsOf(exchanges.slice(0, -1), lost), asked]
}

/** The conversation as it would be sent with the text being typed. */
export function turnsToSend({ exchanges, draft, photos, lost }: ChatState): readonly AiChatTurn[] {
  const asked = askedTurn({ question: draft, photos }, lost) ?? { role: 'person', text: draft }
  return [...turnsOf(exchanges, lost), asked]
}

function withLastAnswer(state: ChatState, answer: Answer): ChatState {
  const last = state.exchanges.at(-1)
  if (last === undefined) return state
  return { ...state, exchanges: [...state.exchanges.slice(0, -1), { ...last, answer }] }
}

/** The last answer ends with the text it had; without any, the one it was to replace comes back. */
function ended(state: ChatState, end: KeptEnd): ChatState {
  const last = state.exchanges.at(-1)
  const text = last === undefined ? '' : answerText(last.answer)
  const replaced = state.run?.replaced ?? null
  if (text === '' && replaced !== null)
    return {
      ...state,
      exchanges: [...state.exchanges.slice(0, -1), replaced],
      run: null,
      notice: { kind: 'kept', end },
    }
  return { ...withLastAnswer(state, { phase: 'ended', parts: partsOf(text), end }), run: null }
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
  if (state.draft.trim() !== '' || state.photos.length > 0) return null
  if (answerText(last.answer) !== '') return null
  return {
    ...state,
    draft: last.question,
    photos: last.photos,
    exchanges: state.exchanges.slice(0, -1),
    run: null,
    notice,
  }
}

/** The photo a failure names: newer than the kit's typings, so read by its name. */
function unreadPhoto({ exchanges }: ChatState, failure: AiFailure): UnreadPhoto | null {
  const id = field(failure, 'photo')
  const index = exchanges.findLastIndex(({ photos }) => photos.some((photo) => photo.id === id))
  const photos = exchanges[index]?.photos ?? []
  if (photos.length === 0) return null
  return {
    n: photos.findIndex((photo) => photo.id === id) + 1,
    count: photos.length,
    last: index === exchanges.length - 1,
  }
}

function settled(
  state: ChatState,
  run: ChatRun,
  outcome: AiDone<AiChatResult> | AiFailure,
  { now, service }: Pick<Extract<ChatEvent, { type: 'settled' }>, 'now' | 'service'>,
): ChatState {
  if (outcome.status === 'cancelled') return ended(state, { kind: 'stopped' })
  if (outcome.status !== 'done') {
    const photo = unreadPhoto(state, outcome)
    return (
      handedBack(state, run, outcome) ??
      ended(state, {
        kind: 'failed',
        ...(photo === null ? {} : { photo }),
        // Of the photo its place is kept, not its id.
        failure: photo === null ? outcome : { status: 'error' },
        limit: outcome.status === 'limit-reached' ? reachedLimit(outcome.retryAfterMs, now) : null,
      })
    )
  }
  if (outcome.text.trim() === '')
    return ended(state, { kind: 'failed', failure: { status: 'error' }, limit: null })
  const end: AnswerEnd = {
    kind: 'done',
    reach: outcome.reach,
    durationMs: Math.max(0, now - run.startedAt),
    truncated: outcome.truncated,
    droppedTurns: outcome.droppedTurns,
    service,
    model: outcome.answeredBy?.label ?? null,
    homeLeftOut: outcome.homeLeftOut ?? null,
  }
  return {
    ...withLastAnswer(state, { phase: 'ended', parts: partsOf(outcome.text), end }),
    run: null,
  }
}

export function reduceChat(state: ChatState, event: ChatEvent): ChatState {
  switch (event.type) {
    case 'typed':
      return { ...state, draft: event.text, notice: null }
    case 'photos':
      return { ...state, photos: event.photos, notice: null }
    case 'lost': {
      const fresh = event.ids.filter((id) => !state.lost.includes(id))
      return fresh.length === 0 ? state : { ...state, lost: [...state.lost, ...fresh] }
    }
    case 'sent': {
      const question = state.draft.trim()
      const { photos } = state
      if ((question === '' && photos.length === 0) || state.run !== null) return state
      const exchange: Exchange = {
        id: state.nextId,
        question,
        photos,
        askedAt: event.now,
        answer: { phase: 'waiting', since: event.now },
        runId: state.nextId + 1,
        looks: [],
        cards: {},
      }
      return {
        ...state,
        nextId: state.nextId + 2,
        draft: '',
        photos: [],
        notice: null,
        exchanges: [...state.exchanges, exchange],
        run: {
          id: state.nextId + 1,
          startedAt: event.now,
          redo: false,
          replaced: null,
          reach: event.reach,
          pick: state.pick,
        },
      }
    }
    case 'redone': {
      const last = state.exchanges.at(-1)
      if (state.run !== null || last === undefined) return state
      const replaced = answerText(last.answer) === '' ? null : last
      const asked: Exchange = {
        ...last,
        askedAt: event.now,
        answer: { phase: 'waiting', since: event.now },
        runId: state.nextId,
        looks: [],
        cards: {},
      }
      return {
        ...state,
        exchanges: [...state.exchanges.slice(0, -1), asked],
        nextId: state.nextId + 1,
        notice: null,
        run: {
          id: state.nextId,
          startedAt: event.now,
          redo: true,
          replaced,
          reach: event.reach,
          pick: state.pick,
        },
      }
    }
    case 'progress':
      if (state.run?.id !== event.runId || event.progress.text === '') return state
      return withLastAnswer(state, { phase: 'writing', parts: partsOf(event.progress.text) })
    case 'settled':
      if (state.run?.id !== event.runId) return state
      return settled(state, state.run, event.outcome, event)
    case 'looked':
      return {
        ...state,
        exchanges: state.exchanges.map((exchange) =>
          exchange.runId === event.runId
            ? {
                ...exchange,
                answer: withPassedOver(exchange.answer, event.passedOver ?? []),
                looks: event.looks,
                cards: withCards(exchange.cards, event.looks, event.now),
              }
            : exchange,
        ),
      }
    case 'answering':
      return withCard(state, event.token, (card) =>
        card.kind === 'waiting'
          ? { kind: 'answering', confirm: event.confirm, before: card }
          : card,
      )
    case 'answered':
      return withCard(state, event.token, (card) => afterAnswer(card, event.result))
    case 'held':
      return state.run?.id === event.runId
        ? withLastAnswer(state, { phase: 'waiting', since: null })
        : state
    case 'resumed': {
      const { run } = state
      if (run?.id !== event.runId) return state
      const again = withLastAnswer(state, { phase: 'waiting', since: event.now })
      return { ...again, run: { ...run, startedAt: event.now } }
    }
    case 'stopped':
      return state.run === null ? state : ended(state, { kind: 'stopped' })
    case 'renewed':
      return {
        ...EMPTY_CHAT,
        chatId: state.chatId + 1,
        conversation: event.conversation,
        nextId: state.nextId,
        draft: state.draft,
        photos: state.photos,
        lost: state.lost,
      }
    case 'opened':
      // One id for the exchange and one for its run, as when it was asked: no event of any run finds it.
      return {
        ...EMPTY_CHAT,
        chatId: state.chatId + 1,
        conversation: event.conversation,
        pick: event.pick,
        nextId: state.nextId + 2 * event.exchanges.length,
        draft: state.draft,
        photos: state.photos,
        lost: state.lost,
        exchanges: event.exchanges.map((exchange, index) => ({
          ...exchange,
          id: state.nextId + 2 * index,
          runId: state.nextId + 2 * index + 1,
          cards: {},
        })),
      }
    case 'picked':
      return { ...state, pick: event.pick, notice: null }
    case 'asking':
      return state.asking === event.asking ? state : { ...state, asking: event.asking }
    case 'noticed':
      return { ...state, notice: event.notice }
  }
}
