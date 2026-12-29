/**
 * The model call of one chat (planning#1563): the turns as messages, the answer cut where it has
 * to be and handed on piece by piece, and how it ended in the words of `ai-assist`. The gates
 * before it and the usage row after it are the runner's (`run.ts`), the same as for every other run.
 */
import type { HomeChangeSaid, LlmErrorCode, LlmImage, LlmProfile } from '@dominevo/types'
import type { LlmFunction, LlmFunctionStep, LlmTurn } from '../client/llm-client.js'
import type { PeopleOps, PeopleStreamRequest } from '../provider.js'
import { type AskedFunctions, type ModelStreamEnd, runModelStream } from '../stream/model-stream.js'
import {
  type CallProgress,
  estimateTokens,
  mostSpent,
  NOTHING_SPENT,
  type SpentTokens,
  turnedAway,
} from './bounds.js'
import type { ChatPictures } from './chat-body.js'
import type { ChatDone, ChatFailure, ChatRequest, ChatTurn, ChatUsage } from './chat-contract.js'
import { buildChatSystem } from './prompts.js'
import { reachOfProfile } from './reach.js'

/** Where an answer goes as it arrives. */
export interface ChatSink {
  /** Every gate said yes: from here the answer is a stream of lines. */
  started(): void
  writing(): void
  /** Resolves when the reader has taken the piece. */
  text(delta: string): Promise<void>
}

export interface ChatHome {
  readonly functions: readonly LlmFunction[]
  readonly steps: readonly LlmFunctionStep[]
  /** No more functions: the model answers with what it has. */
  readonly answerNow: boolean
  /** As a person reads it, for `today` and `tomorrow`. */
  readonly now: string
  /** What became of the changes proposed a moment ago. */
  readonly changes: readonly HomeChangeSaid[]
}

/**
 * Which function to call is not a matter of taste, and small models of the house answer without
 * looking at their usual setting. Not sent online: some services turn a request away for it.
 */
export const HOME_TEMPERATURE = 0.2
function temperatureFor(profile: LlmProfile): Pick<PeopleStreamRequest, 'temperature'> {
  return profile.temperature === undefined && reachOfProfile(profile) === 'hub-local'
    ? { temperature: HOME_TEMPERATURE }
    : {}
}

export interface ChatCall {
  readonly people: PeopleOps
  readonly profile: LlmProfile
  readonly request: ChatRequest
  /** The bytes behind the names in the turns. */
  readonly pictures: ChatPictures
  readonly maxOutputChars: number
  readonly nonce: string
  /** What the hub reads for the person; `null` = this answer is without the home. */
  readonly home: ChatHome | null
  /** The whole answer: the pieces a model writes between two rounds of functions are one text. */
  readonly answer: AnswerText
  readonly sink: ChatSink
  /** The person left, or stopped it. */
  readonly signal: AbortSignal
  /** The whole answer has taken too long: one bound for all its calls. */
  readonly overdue: AbortSignal
  readonly now: () => number
  /** What the call cost and why it failed. Told once, also when the call throws. */
  readonly spent: (tokens: SpentTokens, errorCode: LlmErrorCode | null) => void
}

/** `reach` and `model` are the runner's to add. */
export type ChatCallOutcome =
  | Omit<ChatDone, 'reach' | 'model'>
  | ChatFailure
  | ({ readonly status: 'asked'; readonly usage?: ChatUsage } & AskedFunctions)
  /** The service turned away a request that carried functions, before a word: ask it without. */
  | { readonly status: 'no-functions'; readonly why: FunctionsRefused }

export interface FunctionsRefused {
  readonly code: LlmErrorCode
  /** The service named functions as the reason. Without it the request may be wrong for another one. */
  readonly named: boolean
}

/** A service that takes no functions says it with a 400, or with an error of its own. */
const MAY_REFUSE_FUNCTIONS: ReadonlySet<LlmErrorCode> = new Set(['bad-request', 'unavailable'])
/** A refusal comes at once. An error after a long wait is the service failing, and is not waited for twice. */
export const REFUSED_WITHIN_MS = 5_000
const NAMES_FUNCTIONS =
  /\b(?:tools?|functions?|tool[_ -]?(?:choice|calls?|use)|function[_ -]?calls?)\b/i
/** A request that was too long, which counts the functions among what made it so. */
const NAMES_LENGTH = /\b(?:context|tokens?|too (?:long|large)|length)\b/i
export const namesFunctions = (message: string): boolean =>
  NAMES_FUNCTIONS.test(message) && !NAMES_LENGTH.test(message)

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff

/**
 * The answer so far: no longer than `max` UTF-16 units, and never handed on in the middle of a
 * character. A half that a piece ends with waits for the next one.
 */
export class AnswerText {
  private held = ''
  private handed = 0
  private parting = false
  /** Every unit the model sent, whether it was handed on or not. */
  received = 0
  blank = true

  constructor(private readonly max: number) {}

  /** The model goes on after a round of functions: what it writes next is a paragraph of its own. */
  part(): void {
    this.parting = !this.blank
  }

  /** What may be handed on now, and whether the answer has reached its length. */
  take(piece: string): { readonly delta: string; readonly full: boolean } {
    this.received += piece.length
    const text = this.held + (this.parting && piece !== '' ? '\n\n' : '') + piece
    if (piece !== '') this.parting = false
    const room = this.max - this.handed
    const full = text.length > room
    const upTo = full ? text.slice(0, Math.max(0, room)) : text
    const splits = upTo.length > 0 && isHighSurrogate(upTo.charCodeAt(upTo.length - 1))
    const delta = splits ? upTo.slice(0, -1) : upTo
    this.held = splits && !full ? upTo.slice(-1) : ''
    this.handed += delta.length
    if (delta.trim() !== '') this.blank = false
    return { delta, full }
  }
}

/** What a picture weighs beside text, where nobody reports it: about 1600 tokens. */
const CHARS_OF_A_PICTURE = 6_400

function imagesOf(turn: ChatTurn, pictures: ChatPictures): Pick<LlmTurn, 'images'> {
  const images = (turn.images ?? []).map((name): LlmImage => {
    const bytes = pictures.get(name)
    // Never a question about a picture without the picture.
    if (bytes === undefined) throw new Error('a picture of the conversation is not there')
    return { bytes, mimeType: 'image/jpeg' }
  })
  return images.length === 0 ? {} : { images }
}

function failureOf(end: Exclude<ModelStreamEnd, { kind: 'done' | 'stopped' | 'aborted' }>): {
  readonly outcome: ChatFailure
  readonly errorCode: LlmErrorCode
} {
  switch (end.kind) {
    case 'provider-error':
      if (end.code === 'refusal') {
        return { outcome: { status: 'refused', by: 'model' }, errorCode: end.code }
      }
      return {
        outcome: { status: end.code === 'rate-limited' ? 'busy' : 'error' },
        errorCode: end.code,
      }
    case 'connect-timeout':
    case 'network':
      return { outcome: { status: 'error' }, errorCode: 'unavailable' }
    case 'first-token-timeout':
    case 'idle-timeout':
      return { outcome: { status: 'error' }, errorCode: 'timeout' }
    case 'empty':
    case 'unsupported':
      return { outcome: { status: 'error' }, errorCode: 'adapter-error' }
  }
}

export async function runChatCall(call: ChatCall): Promise<ChatCallOutcome> {
  const { profile, request, sink, home, answer } = call
  const system = buildChatSystem({
    ...(request.instructions !== undefined ? { instructions: request.instructions } : {}),
    languages: request.languages,
    maxOutputChars: call.maxOutputChars,
    nonce: call.nonce,
    ...(home !== null ? { home } : {}),
  })
  const history = request.turns.slice(0, -1).map((t) => ({
    role: t.role === 'person' ? ('user' as const) : t.role,
    text: t.text,
    ...imagesOf(t, call.pictures),
  }))
  const last = request.turns.at(-1)
  const prompt = last?.text ?? ''
  const shown = request.turns.reduce((count, t) => count + (t.images ?? []).length, 0)
  const read = (home?.steps ?? []).flatMap((step) => step.results.map(({ text }) => text.length))
  const offered = home === null ? 0 : JSON.stringify(home.functions).length
  const sent = [...history.map((t) => t.text.length), ...read, offered].reduce(
    (sum, chars) => sum + chars,
    system.length + prompt.length + shown * CHARS_OF_A_PICTURE,
  )
  const before = answer.received
  const most = mostSpent(sent, call.maxOutputChars)
  const sentAt = call.now()
  let connectedAt: number | null = null
  let answering = false

  const run = runModelStream(
    {
      open: (opts) =>
        call.people.stream(
          {
            profile,
            system,
            history,
            prompt,
            ...(last !== undefined ? imagesOf(last, call.pictures) : {}),
            maxTokens: call.maxOutputChars,
            ...(home !== null
              ? {
                  functions: home.functions,
                  steps: home.steps,
                  answerNow: home.answerNow,
                  ...temperatureFor(profile),
                }
              : {}),
          },
          opts,
        ),
      now: call.now,
    },
    {
      connectTimeoutMs: profile.connectTimeoutMs,
      firstTokenTimeoutMs: profile.firstTokenTimeoutMs,
      idleTimeoutMs: profile.idleTimeoutMs,
    },
    {
      onConnected: () => {
        connectedAt = call.now()
      },
      onOpen: () => {
        answering = true
      },
      onFirstToken: () => sink.writing(),
      onText: async (piece) => {
        const { delta, full } = answer.take(piece)
        if (delta !== '') await sink.text(delta)
        return full ? 'stop' : undefined
      },
    },
    // A stream that keeps producing meets none of the other bounds.
    AbortSignal.any([call.signal, call.overdue]),
  )

  const progress = (): CallProgress => ({
    connected: connectedAt !== null,
    waitedMs: call.now() - (connectedAt ?? call.now()),
  })
  let end: ModelStreamEnd
  try {
    end = await run
  } catch (err) {
    call.spent(connectedAt !== null || answering ? most : NOTHING_SPENT, 'adapter-error')
    throw err
  }

  if (end.kind === 'aborted') {
    const stopped = call.signal.aborted
    call.spent(connectedAt !== null || answering ? most : NOTHING_SPENT, stopped ? null : 'timeout')
    return { status: stopped ? 'cancelled' : 'error' }
  }
  if (end.kind === 'stopped') {
    if (answer.blank) {
      call.spent(most, 'adapter-error')
      return { status: 'error' }
    }
    call.spent(most, null)
    return { status: 'done', truncated: true }
  }
  const refusable =
    home !== null &&
    home.steps.length === 0 &&
    !answering &&
    call.now() - sentAt <= REFUSED_WITHIN_MS
  if (refusable && end.kind === 'provider-error' && MAY_REFUSE_FUNCTIONS.has(end.code)) {
    call.spent(turnedAway(end.code, progress()) ? NOTHING_SPENT : most, end.code)
    return {
      status: 'no-functions',
      why: { code: end.code, named: namesFunctions(end.message) },
    }
  }
  if (end.kind !== 'done') {
    const { outcome, errorCode } = failureOf(end)
    const began =
      answering ||
      end.kind === 'first-token-timeout' ||
      (end.kind === 'provider-error' && !turnedAway(end.code, progress()))
    call.spent(began ? most : NOTHING_SPENT, errorCode)
    return outcome
  }
  const reported =
    end.inputTokens + end.outputTokens > 0
      ? { inputTokens: end.inputTokens, outputTokens: end.outputTokens }
      : null
  if (end.asked !== undefined && home?.answerNow === false) {
    call.spent(reported ?? most, null)
    return { status: 'asked', ...end.asked, ...(reported !== null ? { usage: reported } : {}) }
  }
  if (answer.blank) {
    call.spent(reported ?? most, 'adapter-error')
    return { status: 'error' }
  }
  // A whole answer of a service that reports nothing: the text is what there is to weigh.
  call.spent(reported ?? { ...most, outputTokens: estimateTokens(answer.received - before) }, null)
  return {
    status: 'done',
    truncated: end.truncated,
    ...(reported !== null ? { usage: reported } : {}),
  }
}
