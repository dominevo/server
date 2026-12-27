/**
 * A person's run (planning#1520): the gates in order, the model call, the check of the answer,
 * the one usage row.
 *
 * Every outcome is a VALUE: nothing here throws at the caller, because a throw is logged by the
 * transport with its message and a message can carry text. For the same reason no log line and
 * no record written here holds a prompt, an instruction, an answer or a vendor's message: ids,
 * codes and counts only.
 *
 * A gate that refuses has sent nothing to the model, writes no usage row and costs the person
 * nothing. A call that REACHED the model is paid for however it ends, stopped and failed ones too;
 * one that nobody took, or that the service turned away at once, is free (`bounds.ts`).
 */
import { randomUUID } from 'node:crypto'
import {
  type AiAssistChatDestination,
  type AiAssistFailure,
  type AiAssistGenerateInput,
  type AiAssistGenerateResult,
  type AiAssistHomeConsent,
  type AiAssistHomeConsentAnswer,
  type AiAssistReach,
  type AiAssistTranslateInput,
  type AiAssistTranslateResult,
  type CapCaller,
  type LlmErrorCode,
  type LlmGenerateResult,
  type LlmProfile,
  toJsonSchema,
  validateAgainstAiSchema,
} from '@dominevo/types'
import { AI_ASSIST_CONSUMER, type PeopleOps } from '../provider.js'
import type { UsageRecorder } from '../usage/usage-port.js'
import {
  type AssistBounds,
  type CallProgress,
  estimateTokens,
  isBoundRefusal,
  mostSpent,
  NOTHING_SPENT,
  type SpentTokens,
  turnedAway,
} from './bounds.js'
import {
  CHAT_APP_ID,
  CHAT_MAX_INSTRUCTIONS_CHARS,
  CHAT_MAX_TURNS,
  type ChatFailure,
  type ChatRequest,
  type ChatResult,
} from './chat-contract.js'
import { streamsFromHub } from './chat-offer.js'
import { type HomeAnswerFor, runChat } from './chat-loop.js'
import { ChatLooks } from './chat-looks.js'
import type { ChatSink } from './chat-run.js'
import { joinedTurns } from './chat-turns.js'
import { EarlyCancels } from './early-cancels.js'
import { HomeConsents } from './home-consents.js'
import { HomeFreeAnswers } from './home-free-answers.js'
import type { HomeCallRan, HomeFunctions } from './home-functions.js'
import { firstUnsupportedLanguage } from './languages.js'
import { isPersonHere, mayUse } from './may-use.js'
import {
  type AssistPrompt,
  buildGeneratePrompt,
  buildTranslatePrompt,
  type RepairReason,
  withRepair,
} from './prompts.js'
import { reachWithin } from './reach.js'
import { resolveServed, type Served, type ServedDeps } from './served.js'

export type AssistVerb = 'generate' | 'translate' | 'chat'

export interface AssistRunDeps extends ServedDeps {
  readonly people: PeopleOps
  readonly bounds: AssistBounds
  readonly usage: Pick<UsageRecorder, 'record'>
  /** What a chat may read the home with; absent = it answers without. */
  readonly home?: HomeFunctions
  readonly now?: () => number
  /** Mints the engine's request id and the prompt markers. */
  readonly mintId?: () => string
}

type ServedOk = Extract<Served, { ok: true }>

/** One run in flight, under the person's own `requestId`. */
interface LiveRun {
  cancelled: boolean
  /** The engine call running now; a run that repairs makes two, one after the other. */
  engineId: string | null
  /** Stops a run that holds its own stream (a chat); `null` = `engineId` is how it is stopped. */
  stop: (() => void) | null
  calls: number
  inputTokens: number
  outputTokens: number
  lastErrorCode: LlmErrorCode | null
  /** The functions of the home it used, for its usage row. */
  functions: readonly HomeCallRan[]
}

interface RunFrame {
  readonly verb: AssistVerb
  readonly caller: CapCaller
  readonly requestId: string
  readonly acceptedReach: AiAssistReach
  readonly appId: string | undefined
  readonly languages: readonly string[]
  readonly inputChars: number
  /** Translate only. */
  readonly batch: number | null
  /** An output cap the caller asked for. */
  readonly requestedOutputChars: number | null
}

/** One chat (planning#1563). The request was read from its own route and checked there. */
export interface ChatRunInput {
  readonly caller: CapCaller
  /** To read as this person while their request runs; never logged. */
  readonly ticket: string | null
  readonly request: ChatRequest
  readonly sink: ChatSink
  /** Aborted when the person's connection is gone. */
  readonly signal: AbortSignal
}

type CallOutcome =
  | { readonly ok: true; readonly text: string; readonly truncated: boolean }
  | { readonly ok: false; readonly failure: AiAssistFailure }

/** The profile a run may still send to, as it reads now. */
interface StillServed {
  readonly profile: LlmProfile
  readonly reach: AiAssistReach
  readonly chatDestination: AiAssistChatDestination | null
}

interface Parsed<T> {
  readonly value: T | null
  readonly reason: RepairReason | null
}

function charsOf(texts: readonly string[]): number {
  return texts.reduce((sum, text) => sum + text.length, 0)
}

function cancelKey(userId: string, requestId: string): string {
  return `${userId}:${requestId}`
}

/** The object a model answered with; a code fence or a sentence around it is dropped. */
function parseJsonObject(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1))
    return parsed
  } catch {
    return undefined
  }
}

/** Cut to `max` UTF-16 units without leaving half of a surrogate pair. */
function cutText(text: string, max: number): string {
  if (text.length <= max) return text
  const last = text.charCodeAt(max - 1)
  const splitsPair = last >= 0xd800 && last <= 0xdbff
  return text.slice(0, splitsPair ? max - 1 : max)
}

function parseTranslations(text: string, count: number): Parsed<readonly string[]> {
  const parsed = parseJsonObject(text)
  if (typeof parsed !== 'object' || parsed === null) {
    return { value: null, reason: { violation: 'not-json', path: '' } }
  }
  const list: unknown = 'translations' in parsed ? parsed.translations : undefined
  if (!Array.isArray(list)) {
    return { value: null, reason: { violation: 'translation-shape', path: 'translations' } }
  }
  const texts = list.filter((item): item is string => typeof item === 'string')
  if (texts.length !== list.length) {
    return { value: null, reason: { violation: 'translation-shape', path: 'translations' } }
  }
  if (texts.length !== count) {
    return { value: null, reason: { violation: 'translation-count', path: 'translations' } }
  }
  return { value: texts, reason: null }
}

function spend(run: LiveRun, tokens: SpentTokens): void {
  run.inputTokens += tokens.inputTokens
  run.outputTokens += tokens.outputTokens
}

export class AssistRunner {
  private readonly live = new Map<string, LiveRun>()
  /** A cancel that arrived before its run registered: the run stops when it would start. */
  private readonly early: EarlyCancels
  private readonly homeConsents = new HomeConsents()
  private readonly homeFree = new HomeFreeAnswers()
  /** What the chats of a person looked at, for the app that shows it. */
  readonly looks: ChatLooks
  private readonly now: () => number
  private readonly mintId: () => string

  constructor(private readonly deps: AssistRunDeps) {
    this.now = deps.now ?? Date.now
    this.mintId = deps.mintId ?? randomUUID
    this.early = new EarlyCancels(this.now)
    this.looks = new ChatLooks(this.now)
  }

  async generate(
    input: AiAssistGenerateInput & { readonly caller: CapCaller },
  ): Promise<AiAssistGenerateResult> {
    const frame: RunFrame = {
      verb: 'generate',
      caller: input.caller,
      requestId: input.requestId,
      acceptedReach: input.acceptedReach,
      appId: input.appId,
      languages: input.languages,
      // Everything of the caller's that is sent: the schema and the tags travel in the frame.
      inputChars:
        input.prompt.length +
        (input.instructions?.length ?? 0) +
        charsOf(input.languages) +
        (input.schema !== undefined ? JSON.stringify(toJsonSchema(input.schema)).length : 0),
      batch: null,
      requestedOutputChars: input.maxOutputChars ?? null,
    }
    return this.gated<AiAssistGenerateResult>(frame, async (served, run) => {
      const maxOutputChars = input.maxOutputChars ?? served.policy.maxOutputChars
      const schema = input.schema
      const prompt = buildGeneratePrompt({
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        prompt: input.prompt,
        languages: input.languages,
        maxOutputChars,
        ...(schema !== undefined ? { schema } : {}),
        nonce: this.mintId(),
      })
      const maxTokens = schema === undefined ? maxOutputChars : served.policy.maxOutputChars
      if (schema === undefined) {
        const answer = await this.call(run, served.profile, prompt, maxTokens)
        if (!answer.ok) return answer.failure
        const text = cutText(answer.text, maxOutputChars)
        return {
          status: 'done',
          reach: served.reach,
          result: { kind: 'text', text, truncated: answer.truncated || text !== answer.text },
        }
      }
      const value = await this.structured(
        run,
        served.profile,
        prompt,
        maxTokens,
        (text) => {
          const checked = validateAgainstAiSchema(parseJsonObject(text), schema)
          return checked.ok
            ? { value: checked.value, reason: null }
            : { value: null, reason: { violation: checked.violation, path: checked.path } }
        },
        () => this.stillServed(frame, served),
      )
      if ('status' in value) return value
      return { status: 'done', reach: served.reach, result: { kind: 'value', value: value.value } }
    })
  }

  async translate(
    input: AiAssistTranslateInput & { readonly caller: CapCaller },
  ): Promise<AiAssistTranslateResult> {
    const textChars = charsOf(input.texts)
    const frame: RunFrame = {
      verb: 'translate',
      caller: input.caller,
      requestId: input.requestId,
      acceptedReach: input.acceptedReach,
      appId: input.appId,
      languages: [input.from, input.to],
      inputChars: textChars + (input.context?.length ?? 0) + input.from.length + input.to.length,
      batch: input.texts.length,
      requestedOutputChars: null,
    }
    return this.gated<AiAssistTranslateResult>(frame, async (served, run) => {
      const prompt = buildTranslatePrompt({
        texts: input.texts,
        from: input.from,
        to: input.to,
        ...(input.context !== undefined ? { context: input.context } : {}),
        nonce: this.mintId(),
      })
      // A translation may be longer than its source, and never longer than any other answer.
      const maxTokens = Math.min(Math.max(512, textChars * 2), served.limits.maxOutputChars)
      const value = await this.structured(
        run,
        served.profile,
        prompt,
        maxTokens,
        (text) => parseTranslations(text, input.texts.length),
        () => this.stillServed(frame, served),
      )
      if ('status' in value) return value
      if (charsOf(value.value) > served.limits.maxOutputChars) {
        return { status: 'too-long', limits: served.limits }
      }
      return { status: 'done', reach: served.reach, texts: [...value.value], engine: 'model' }
    })
  }

  /**
   * A conversation, answered piece by piece into `sink`. The same gates, bounds and accounting as
   * the two runs above; what differs is that consent is for ONE destination, and that the run is
   * stopped by its own signal, so neither a person who left nor a cancel leaves a model running.
   */
  async chat(input: ChatRunInput): Promise<ChatResult> {
    const { request } = input
    const frame: RunFrame = {
      verb: 'chat',
      caller: input.caller,
      requestId: request.requestId,
      acceptedReach: request.acceptedReach,
      appId: CHAT_APP_ID,
      languages: request.languages,
      // Exactly what the app counts, or it would send what is refused here: no frame, no tags, and
      // nothing for the blank lines that join two turns of one role on their way to the model.
      inputChars: (request.instructions?.length ?? 0) + charsOf(request.turns.map((t) => t.text)),
      batch: null,
      requestedOutputChars: request.maxOutputChars ?? null,
    }
    const result = await this.gated<ChatResult>(
      frame,
      async (served, run) => {
        const stopping = new AbortController()
        run.stop = () => stopping.abort()
        const signal = AbortSignal.any([input.signal, stopping.signal])
        if (signal.aborted) return { status: 'cancelled' }
        input.sink.started()
        const { userId } = input.caller
        const seen = this.looks.begin(userId, request.turns.at(-1)?.text ?? '')
        const question = request.turns.at(-1)?.text ?? ''
        const answered = this.homeConsents.forRun(userId, served)
        // An app that cannot ask the person is not told to: it gets an answer without the home.
        const home: HomeAnswerFor =
          answered.kind === 'ask' && !this.looks.knows(userId, question)
            ? { kind: 'declined' }
            : answered
        const free = this.homeFree.freeTurns(userId, request.turns)
        const saysHome = free.length < request.turns.length
        if (home.kind === 'ask' && saysHome) {
          seen.needsConsent(home.destination)
          return { status: 'home-consent-needed', ...home.destination }
        }
        const turns = home.kind === 'declined' ? free : request.turns
        const leavesOut = (): void => {
          if (!saysHome) return
          this.deps.logger.info('ai-assist earlier answers of the home left out', {
            meta: { verb: frame.verb, userId, turns: request.turns.length - free.length },
          })
        }
        if (home.kind === 'declined') leavesOut()
        // An answer to turns that may hold something of the home may repeat it.
        let ofHome = turns.length > free.length
        const pieces: string[] = []
        const outcome = await runChat({
          calling: () => {
            run.calls += 1
          },
          functions: this.deps.home ?? null,
          ticket: input.ticket,
          userId,
          home,
          look: seen.look,
          ran: (call) => {
            run.functions = [...run.functions, call]
          },
          readsHome: () => {
            ofHome = true
          },
          resend: async () => {
            const over = this.dayIsOver(userId, served, run)
            if (over !== null) return over
            const still = await this.stillTheSame(frame, served)
            if ('status' in still) return still
            const { profile, chatDestination } = still
            if (home.kind !== 'allowed' || this.homeConsents.stands(userId, still)) {
              return { profile, withoutHome: false }
            }
            if (chatDestination !== null && this.looks.knows(userId, question)) {
              return { status: 'home-consent-needed', ...chatDestination }
            }
            leavesOut()
            return { profile, withoutHome: true }
          },
          requestWithoutHome: { ...request, turns: joinedTurns(free) },
          mintId: this.mintId,
          people: this.deps.people,
          profile: served.profile,
          request: { ...request, turns: joinedTurns(turns) },
          maxOutputChars: request.maxOutputChars ?? served.policy.maxOutputChars,
          nonce: this.mintId(),
          sink: {
            started: () => input.sink.started(),
            writing: () => input.sink.writing(),
            text: (delta) => {
              pieces.push(delta)
              return input.sink.text(delta)
            },
          },
          signal,
          now: this.now,
          spent: (tokens, errorCode) => {
            spend(run, tokens)
            run.lastErrorCode = errorCode
          },
        })
        if (!ofHome) this.homeFree.note(userId, pieces)
        if (outcome.status === 'home-consent-needed') {
          const { status: _status, ...destination } = outcome
          seen.needsConsent(destination)
        }
        return outcome.status === 'done' ? { ...outcome, reach: served.reach } : outcome
      },
      (served) => this.chatRefusal(request, served),
    )
    if (result.status !== 'consent-needed' || 'destinationId' in result) return result
    // `chatRefusal` answers a missing consent first, by name. Without one there is nothing to agree to.
    return { status: 'error' }
  }

  /** A person's own word on sending what is read in the home to this destination online. */
  answerHomeConsent(input: AiAssistHomeConsentAnswer & { readonly caller: CapCaller }): void {
    if (!isPersonHere(input.caller)) return
    this.homeConsents.answer(input.caller.userId, input)
  }

  /** Where this person's chats go now, and whether their yes for it stands. Throws when unread. */
  async homeConsent(caller: CapCaller): Promise<AiAssistHomeConsent | null> {
    if (!isPersonHere(caller)) return null
    const served = await resolveServed(this.deps)
    if (!served.ok || served.chatDestination === null) return null
    return {
      destination: served.chatDestination,
      allowed: served.reach !== 'hub-local' && this.homeConsents.stands(caller.userId, served),
    }
  }

  /** The person's tokens of today, with what this run used so far; `null` = there is room. */
  private dayIsOver(userId: string, { policy }: ServedOk, run: LiveRun): ChatFailure | null {
    const spent = run.inputTokens + run.outputTokens
    const retryAfterMs = this.deps.bounds.dayIsOver(userId, policy, spent)
    if (retryAfterMs === null) return null
    return { status: 'limit-reached', retryAfterMs, limit: 'tokens-per-day' }
  }

  /**
   * {@link stillServed} for a chat: its consents are for one destination, which must not move.
   */
  private async stillTheSame(
    frame: RunFrame,
    served: ServedOk,
  ): Promise<StillServed | ChatFailure> {
    const still = await this.stillServed(frame, served)
    const notServed: ChatFailure = { status: 'unavailable', reason: 'hub-not-configured' }
    // `stillServed` names no destination, and an app can only agree to a named one.
    if ('status' in still) return still.status === 'consent-needed' ? notServed : still
    const now = still.chatDestination
    if (now === null) return notServed
    if (now.destinationId !== served.chatDestination?.destinationId) {
      return { status: 'consent-needed', ...now }
    }
    return still
  }

  /** What only a chat is refused for, before the gates it shares; `null` = nothing. */
  private chatRefusal(request: ChatRequest, served: ServedOk): ChatFailure | null {
    const { chatDestination } = served
    if (chatDestination === null || !streamsFromHub(served.profile)) {
      return { status: 'unavailable', reason: 'hub-not-configured' }
    }
    if (request.turns.some((turn) => (turn.images ?? []).length > 0)) {
      return { status: 'images-not-supported' }
    }
    const agreed =
      reachWithin(served.reach, request.acceptedReach) &&
      (served.reach === 'hub-local' ||
        request.acceptedDestinationId === chatDestination.destinationId)
    if (!agreed) return { status: 'consent-needed', ...chatDestination }
    const tooLong =
      request.turns.length > CHAT_MAX_TURNS ||
      (request.instructions?.length ?? 0) > CHAT_MAX_INSTRUCTIONS_CHARS
    return tooLong ? { status: 'too-long', limits: served.limits } : null
  }

  /** Stop the caller's OWN run. Never throws; an id that names nothing of theirs does nothing. */
  async cancel(input: { readonly requestId: string; readonly caller: CapCaller }): Promise<void> {
    // A token holds its user's id: it must not stop, or pre-empt, that person's run.
    if (!mayUse(input.caller)) return
    const key = cancelKey(input.caller.userId, input.requestId)
    const run = this.live.get(key)
    if (run === undefined) {
      this.early.note(input.caller.userId, input.requestId)
      return
    }
    run.cancelled = true
    run.stop?.()
    if (run.engineId === null) return
    try {
      await this.deps.people.cancel(run.engineId)
    } catch (err) {
      this.deps.logger.warn('ai-assist cancel did not reach the generation', {
        meta: { userId: input.caller.userId, error: err instanceof Error ? err.name : 'unknown' },
      })
    }
  }

  /** The gates, then `execute`, then the accounting. */
  private async gated<TResult extends { readonly status: string }>(
    frame: RunFrame,
    execute: (served: ServedOk, run: LiveRun) => Promise<TResult | AiAssistFailure>,
    /** A verb's own refusals, asked before the shared ones. */
    refusal: (served: ServedOk) => TResult | null = () => null,
  ): Promise<TResult | AiAssistFailure> {
    const userId = frame.caller.userId
    // The router also admits a token scoped to this capability; the feature is a person's.
    if (!mayUse(frame.caller)) {
      return this.refused(frame, { status: 'unavailable', reason: 'hub-not-permitted' }, {})
    }
    let served: Served
    try {
      served = await resolveServed(this.deps)
    } catch (err) {
      return this.refused(frame, { status: 'error' }, { stage: 'policy-read', error: nameOf(err) })
    }
    if (!served.ok) {
      return this.refused(
        frame,
        { status: 'unavailable', reason: 'hub-not-configured' },
        { blockedBy: served.blockedBy },
      )
    }
    const own = refusal(served)
    if (own !== null) {
      this.logRefused(frame, own, {})
      return own
    }
    if (!reachWithin(served.reach, frame.acceptedReach)) {
      return this.refused(frame, { status: 'consent-needed', reach: served.reach }, {})
    }
    if (firstUnsupportedLanguage(served.languages, frame.languages) !== null) {
      return this.refused(frame, { status: 'unavailable', reason: 'language-not-supported' }, {})
    }
    const { limits, policy } = served
    const tooLong =
      frame.inputChars > limits.maxInputChars ||
      (frame.batch !== null && frame.batch > limits.maxBatch) ||
      (frame.requestedOutputChars !== null && frame.requestedOutputChars > limits.maxOutputChars)
    if (tooLong) return this.refused(frame, { status: 'too-long', limits }, {})

    try {
      await this.deps.bounds.seedDay()
    } catch (err) {
      // The day's count is unknown, which is not zero: nothing runs until it is read.
      return this.refused(frame, { status: 'error' }, { stage: 'usage-read', error: nameOf(err) })
    }
    const key = cancelKey(userId, frame.requestId)
    if (this.live.has(key)) return this.refused(frame, { status: 'busy' }, { stage: 'same-id' })
    const slot = this.deps.bounds.admit(userId, policy)
    if (isBoundRefusal(slot)) {
      return this.refused(
        frame,
        slot.kind === 'busy'
          ? { status: 'busy' }
          : {
              status: 'limit-reached',
              retryAfterMs: slot.retryAfterMs,
              limit: slot.kind === 'daily' ? 'tokens-per-day' : 'runs-per-minute',
            },
        { bound: slot.kind },
      )
    }

    const run: LiveRun = {
      cancelled: this.early.take(userId, frame.requestId),
      engineId: null,
      stop: null,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      lastErrorCode: null,
      functions: [],
    }
    this.live.set(key, run)
    const startedAt = this.now()
    let result: TResult | AiAssistFailure
    try {
      result = run.cancelled ? { status: 'cancelled' } : await execute(served, run)
    } catch (err) {
      this.deps.logger.warn('ai-assist run failed', {
        meta: { verb: frame.verb, userId, error: nameOf(err) },
      })
      result = { status: 'error' }
    } finally {
      this.live.delete(key)
      slot.release()
    }
    await this.account(frame, served, run, startedAt, result.status)
    return result
  }

  /** One usage row for a run that reached the model, and its tokens against the person's day. */
  private async account(
    frame: RunFrame,
    served: ServedOk,
    run: LiveRun,
    startedAt: number,
    status: string,
  ): Promise<void> {
    const userId = frame.caller.userId
    if (status !== 'done') {
      this.deps.logger.info('ai-assist run ended without a result', {
        meta: {
          verb: frame.verb,
          userId,
          status,
          reach: served.reach,
          ...(frame.appId !== undefined ? { appId: frame.appId } : {}),
          ...(run.lastErrorCode !== null ? { code: run.lastErrorCode } : {}),
        },
      })
    }
    if (run.calls === 0) return
    this.deps.bounds.charge(userId, run.inputTokens + run.outputTokens)
    const ok = status === 'done'
    try {
      await this.deps.usage.record({
        ts: startedAt,
        consumer: AI_ASSIST_CONSUMER,
        profileId: served.profile.id,
        kind: served.profile.kind,
        model: served.profile.model,
        inputTokens: run.inputTokens,
        outputTokens: run.outputTokens,
        latencyMs: this.now() - startedAt,
        ok,
        ...(!ok && run.lastErrorCode !== null ? { errorCode: run.lastErrorCode } : {}),
        imageCount: 0,
        userId,
        ...(frame.appId !== undefined ? { appId: frame.appId } : {}),
        verb: frame.verb,
        ...(run.functions.length > 0 ? { functions: [...run.functions] } : {}),
      })
    } catch (err) {
      this.deps.logger.warn('ai-assist usage row was not written', {
        meta: { verb: frame.verb, userId, error: nameOf(err) },
      })
    }
  }

  /** A gate said no: nothing reached the model, and the log says which gate. */
  private refused(
    frame: RunFrame,
    failure: AiAssistFailure,
    detail: Readonly<Record<string, string>>,
  ): AiAssistFailure {
    this.logRefused(frame, failure, detail)
    return failure
  }

  private logRefused(
    frame: RunFrame,
    failure: { readonly status: string },
    detail: Readonly<Record<string, string>>,
  ): void {
    this.deps.logger.info('ai-assist run not started', {
      meta: {
        verb: frame.verb,
        userId: frame.caller.userId,
        status: failure.status,
        ...('reason' in failure ? { reason: failure.reason } : {}),
        ...(frame.appId !== undefined ? { appId: frame.appId } : {}),
        ...detail,
      },
    })
  }

  /** One model call, under an engine id of the hub's own. */
  private async call(
    run: LiveRun,
    profile: LlmProfile,
    prompt: AssistPrompt,
    maxTokens: number,
  ): Promise<CallOutcome> {
    if (run.cancelled) return { ok: false, failure: { status: 'cancelled' } }
    const engineId = this.mintId()
    run.engineId = engineId
    run.calls += 1
    const sentAt = this.now()
    const most = mostSpent(prompt.system.length + prompt.prompt.length, maxTokens)
    let result: LlmGenerateResult
    try {
      result = await this.deps.people.run({
        profile,
        system: prompt.system,
        prompt: prompt.prompt,
        ...(prompt.jsonSchema !== undefined ? { jsonSchema: prompt.jsonSchema } : {}),
        maxTokens,
        requestId: engineId,
      })
    } catch (err) {
      // The call to a node throws when its agent is off: nobody worked, unless the person stopped it.
      spend(run, !run.cancelled && !streamsFromHub(profile) ? NOTHING_SPENT : most)
      throw err
    } finally {
      run.engineId = null
    }
    if (!result.ok) {
      // Of a call the person stopped, the code does not say how far it had got.
      const progress: CallProgress = {
        // A node does not say whether it had asked its model: `unavailable` is also its model server's own
        // failure or a crash mid-run, which stays free until the node reports it.
        connected: streamsFromHub(profile) ? null : false,
        waitedMs: this.now() - sentAt,
      }
      spend(run, !run.cancelled && turnedAway(result.code, progress) ? NOTHING_SPENT : most)
      run.lastErrorCode = result.code
      if (run.cancelled) return { ok: false, failure: { status: 'cancelled' } }
      if (result.code === 'refusal') {
        return {
          ok: false,
          failure: { status: 'refused', by: result.refusalSource ?? 'model' },
        }
      }
      if (result.code === 'rate-limited') return { ok: false, failure: { status: 'busy' } }
      return { ok: false, failure: { status: 'error' } }
    }
    const blank = result.text.trim().length === 0
    // A service that reports no tokens is not free: charge what the text weighs.
    const weighed = blank ? most : { ...most, outputTokens: estimateTokens(result.text.length) }
    spend(run, result.usage.inputTokens + result.usage.outputTokens > 0 ? result.usage : weighed)
    if (blank) {
      run.lastErrorCode = 'adapter-error'
      return { ok: false, failure: { status: 'error' } }
    }
    return { ok: true, text: result.text, truncated: result.truncated }
  }

  /**
   * A structured answer: checked, and asked for once more when it does not fit. The second call
   * is a second sending, so it passes `resend` first: what is served may have changed since the
   * gates.
   */
  private async structured<T>(
    run: LiveRun,
    profile: LlmProfile,
    prompt: AssistPrompt,
    maxTokens: number,
    parse: (text: string) => Parsed<T>,
    resend: () => Promise<StillServed | AiAssistFailure>,
  ): Promise<{ readonly value: T } | AiAssistFailure> {
    const first = await this.call(run, profile, prompt, maxTokens)
    if (!first.ok) return first.failure
    const parsed = parse(first.text)
    if (parsed.value !== null) return { value: parsed.value }
    const reason = parsed.reason ?? { violation: 'not-json', path: '' }
    const still = await resend()
    if ('status' in still) return still
    const second = await this.call(run, still.profile, withRepair(prompt, reason), maxTokens)
    if (!second.ok) return second.failure
    const repaired = parse(second.text)
    if (repaired.value !== null) return { value: repaired.value }
    return { status: 'invalid-output' }
  }

  /**
   * Whether the run may send once more: the same profile is still served (an online permission
   * withdrawn since the gates ends the run here) and its reach is still one the person accepted.
   * Answers the profile as it reads now, or the refusal; nothing is sent after a refusal.
   */
  private async stillServed(
    frame: RunFrame,
    served: ServedOk,
  ): Promise<StillServed | AiAssistFailure> {
    const stopped = (
      detail: Readonly<Record<string, string>>,
      failure: AiAssistFailure,
    ): AiAssistFailure => {
      this.deps.logger.info('ai-assist run not sent again', {
        meta: {
          verb: frame.verb,
          userId: frame.caller.userId,
          status: failure.status,
          ...(frame.appId !== undefined ? { appId: frame.appId } : {}),
          ...detail,
        },
      })
      return failure
    }
    let now: Served
    try {
      now = await resolveServed(this.deps)
    } catch (err) {
      return stopped({ stage: 'policy-read', error: nameOf(err) }, { status: 'error' })
    }
    const notServed: AiAssistFailure = { status: 'unavailable', reason: 'hub-not-configured' }
    if (!now.ok) return stopped({ blockedBy: now.blockedBy }, notServed)
    if (now.profile.id !== served.profile.id)
      return stopped({ stage: 'profile-changed' }, notServed)
    if (!reachWithin(now.reach, frame.acceptedReach)) {
      return stopped({}, { status: 'consent-needed', reach: now.reach })
    }
    return { profile: now.profile, reach: now.reach, chatDestination: now.chatDestination }
  }
}

/** The class of an error, never its message: a message can quote what was sent. */
function nameOf(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown'
}
