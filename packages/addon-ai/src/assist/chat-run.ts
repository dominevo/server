/**
 * The model call of one chat (planning#1563): the turns as messages, the answer cut where it has
 * to be and handed on piece by piece, and how it ended in the words of `ai-assist`. The gates
 * before it and the usage row after it are the runner's (`run.ts`), the same as for every other run.
 */
import type { LlmErrorCode, LlmProfile } from '@dominevo/types'
import type { PeopleOps } from '../provider.js'
import { type ModelStreamEnd, runModelStream } from '../stream/model-stream.js'
import { estimateTokens } from './bounds.js'
import {
  CHAT_TOTAL_MS,
  type ChatDone,
  type ChatFailure,
  type ChatRequest,
  type ChatUsage,
} from './chat-contract.js'
import { buildChatSystem } from './prompts.js'

/** Where an answer goes as it arrives. */
export interface ChatSink {
  /** Every gate said yes: from here the answer is a stream of lines. */
  started(): void
  writing(): void
  /** Resolves when the reader has taken the piece. */
  text(delta: string): Promise<void>
}

export interface ChatCall {
  readonly people: PeopleOps
  readonly profile: LlmProfile
  readonly request: ChatRequest
  readonly maxOutputChars: number
  readonly nonce: string
  readonly sink: ChatSink
  /** The person left, or stopped it. */
  readonly signal: AbortSignal
  readonly now: () => number
}

export interface ChatCallEnd {
  /** `reach` is the runner's to add. */
  readonly outcome: Omit<ChatDone, 'reach'> | ChatFailure
  /** What the call cost, reported by the service or weighed when it reported nothing. */
  readonly tokens: ChatUsage
  readonly errorCode: LlmErrorCode | null
}

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff

/**
 * The answer so far: no longer than `max` UTF-16 units, and never handed on in the middle of a
 * character. A half that a piece ends with waits for the next one.
 */
class AnswerText {
  private held = ''
  private handed = 0
  /** Every unit the model sent, whether it was handed on or not. */
  received = 0
  blank = true

  constructor(private readonly max: number) {}

  /** What may be handed on now, and whether the answer has reached its length. */
  take(piece: string): { readonly delta: string; readonly full: boolean } {
    this.received += piece.length
    const text = this.held + piece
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

export async function runChatCall(call: ChatCall): Promise<ChatCallEnd> {
  const { profile, request, sink } = call
  const system = buildChatSystem({
    ...(request.instructions !== undefined ? { instructions: request.instructions } : {}),
    languages: request.languages,
    maxOutputChars: call.maxOutputChars,
    nonce: call.nonce,
  })
  const history = request.turns
    .slice(0, -1)
    .map((t) => ({ role: t.role === 'person' ? ('user' as const) : t.role, text: t.text }))
  const prompt = request.turns.at(-1)?.text ?? ''
  const sent = history.reduce((sum, t) => sum + t.text.length, system.length + prompt.length)
  const answer = new AnswerText(call.maxOutputChars)

  // A stream that keeps producing meets none of the other bounds.
  const overdue = AbortSignal.timeout(CHAT_TOTAL_MS)
  const end = await runModelStream(
    {
      open: (opts) =>
        call.people.stream(
          { profile, system, history, prompt, maxTokens: call.maxOutputChars },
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
      onFirstToken: () => sink.writing(),
      onText: async (piece) => {
        const { delta, full } = answer.take(piece)
        if (delta !== '') await sink.text(delta)
        return full ? 'stop' : undefined
      },
    },
    AbortSignal.any([call.signal, overdue]),
  )

  // What a dispatched call weighs when nobody reports its tokens: a failure, a stop, a cut answer.
  const weighed: ChatUsage = {
    inputTokens: estimateTokens(sent),
    outputTokens: answer.received === 0 ? 0 : estimateTokens(answer.received),
  }
  if (end.kind === 'aborted') {
    return call.signal.aborted
      ? { outcome: { status: 'cancelled' }, tokens: weighed, errorCode: null }
      : { outcome: { status: 'error' }, tokens: weighed, errorCode: 'timeout' }
  }
  if (end.kind !== 'done' && end.kind !== 'stopped') return { ...failureOf(end), tokens: weighed }
  if (answer.blank) {
    return { outcome: { status: 'error' }, tokens: weighed, errorCode: 'adapter-error' }
  }
  const reported =
    end.kind === 'done' && end.inputTokens + end.outputTokens > 0
      ? { inputTokens: end.inputTokens, outputTokens: end.outputTokens }
      : null
  return {
    outcome: {
      status: 'done',
      truncated: end.kind === 'stopped' || end.truncated,
      ...(reported !== null ? { usage: reported } : {}),
    },
    tokens: reported ?? weighed,
    errorCode: null,
  }
}
