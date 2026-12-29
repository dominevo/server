/**
 * A person's run (planning#1520): what each verb asks, the model call, the check of the answer.
 * The gates before it and the usage rows after it are the same for all of them (`run-gates.ts`).
 *
 * Every outcome is a VALUE: nothing here throws at the caller, because a throw is logged by the
 * transport with its message and a message can carry text. For the same reason no log line and
 * no record written here holds a prompt, an instruction, an answer or a vendor's message: ids,
 * codes and counts only.
 */
import { randomUUID } from 'node:crypto'
import {
  type AiAssistDestinationMark,
  type AiAssistFailure,
  type AiAssistGenerateInput,
  type AiAssistGenerateResult,
  type AiAssistHomeConsent,
  type AiAssistHomeConsentAnswer,
  type AiAssistHomeLeftOut,
  type AiAssistModelName,
  type AiAssistTranslateInput,
  type AiAssistTranslateResult,
  type CapCaller,
  type LlmGenerateResult,
  toJsonSchema,
  validateAgainstAiSchema,
} from '@dominevo/types'
import type { OwnStop } from '../own/own-accounts.js'
import type { OwnCalls } from '../own/own-calls.js'
import { PassedOver } from '../own/passed-over.js'
import type { PeopleOps } from '../provider.js'
import type { UsageRecorder } from '../usage/usage-port.js'
import { cutText, type Parsed, parseJsonObject, parseTranslations } from './answers.js'
import { consentNeeded } from './automatic.js'
import {
  type AssistBounds,
  type CallProgress,
  estimateTokens,
  mostSpent,
  NOTHING_SPENT,
  turnedAway,
} from './bounds.js'
import type { ChatPictures } from './chat-body.js'
import {
  CHAT_APP_ID,
  type ChatFailure,
  type ChatRequest,
  type ChatResult,
} from './chat-contract.js'
import { ChatLooks, type RunLooks } from './chat-looks.js'
import { type ChatLoopOutcome, type HomeAnswerFor, mayLook, runChat } from './chat-loop.js'
import { chatMembersFor } from './chat-members.js'
import { streamsFromHub } from './chat-offer.js'
import type { ChatSink } from './chat-run.js'
import { joinedTurns } from './chat-turns.js'
import { EarlyCancels } from './early-cancels.js'
import { HomeConsents, type HomeWord } from './home-consents.js'
import { HomeFreeAnswers } from './home-free-answers.js'
import type { HomeAccess, HomeFunctions } from './home-functions.js'
import { isPersonHere } from './may-use.js'
import {
  type AssistPrompt,
  buildGeneratePrompt,
  buildTranslatePrompt,
  withRepair,
} from './prompts.js'
import { type Choose, type RunFrame, RunGates, type Turn } from './run-gates.js'
import { type LiveRun, noteCall, preparingFailure } from './run-ledger.js'
import {
  type ChatModel,
  offeredModelsOf,
  resolveServedFor,
  automaticModelsOf,
  type ServedDeps,
  type ServedModel,
} from './served.js'

export interface AssistRunDeps extends ServedDeps {
  readonly people: PeopleOps
  readonly bounds: AssistBounds
  readonly usage: Pick<UsageRecorder, 'record'>
  /** What a chat may read the home with; absent = it answers without. */
  readonly home?: HomeFunctions
  /** How a conversation runs on an account of its person's own. Absent = none does. */
  readonly ownCalls?: Pick<OwnCalls, 'for'>
  readonly now?: () => number
  /** Mints the engine's request id and the prompt markers. */
  readonly mintId?: () => string
}

/** One chat (planning#1563). The request was read from its own route and checked there. */
export interface ChatRunInput {
  readonly caller: CapCaller
  /** To read as this person while their request runs; never logged. */
  readonly ticket: string | null
  readonly request: ChatRequest
  readonly pictures: ChatPictures
  readonly sink: ChatSink
  /** Aborted when the person's connection is gone. */
  readonly signal: AbortSignal
}

type CallOutcome =
  | { readonly ok: true; readonly text: string; readonly truncated: boolean }
  | { readonly ok: false; readonly failure: AiAssistFailure }

/** What a conversation does once, before the first model it asks. */
interface ChatBegun {
  readonly seen: RunLooks
  /** What the person said about their home, for each model the run comes to. */
  readonly homeFor: HomeWord
}

interface ChatAnswer {
  readonly input: ChatRunInput
  readonly frame: RunFrame
  readonly choose: Choose<ChatModel, ChatFailure>
  readonly turn: Turn<ChatModel>
  readonly run: LiveRun
  readonly seen: RunLooks
  readonly signal: AbortSignal
  readonly answered: HomeAnswerFor
}

function charsOf(texts: readonly string[]): number {
  return texts.reduce((sum, text) => sum + text.length, 0)
}

export class AssistRunner {
  private readonly gates: RunGates
  private readonly homeConsents = new HomeConsents()
  private readonly homeFree = new HomeFreeAnswers()
  /** What the chats of a person looked at, for the app that shows it. */
  readonly looks: ChatLooks
  private readonly now: () => number
  private readonly mintId: () => string

  constructor(private readonly deps: AssistRunDeps) {
    this.now = deps.now ?? Date.now
    this.mintId = deps.mintId ?? randomUUID
    this.gates = new RunGates({ ...deps, now: this.now, early: new EarlyCancels(this.now) })
    this.looks = new ChatLooks(this.now)
  }

  async generate(
    input: AiAssistGenerateInput & { readonly caller: CapCaller },
  ): Promise<AiAssistGenerateResult> {
    const frame: RunFrame = {
      verb: 'generate',
      caller: input.caller,
      requestId: input.requestId,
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
      pictures: 0,
    }
    const choose = automaticFor(input)
    return this.gates.gated<ServedModel, AiAssistGenerateResult>(
      frame,
      choose,
      async (turn, run) => {
        const { model, policy } = turn
        const maxOutputChars = input.maxOutputChars ?? policy.maxOutputChars
        const schema = input.schema
        const prompt = buildGeneratePrompt({
          ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
          prompt: input.prompt,
          languages: input.languages,
          maxOutputChars,
          ...(schema !== undefined ? { schema } : {}),
          nonce: this.mintId(),
        })
        const maxTokens = schema === undefined ? maxOutputChars : policy.maxOutputChars
        if (schema === undefined) {
          const answer = await this.call(run, model, prompt, maxTokens)
          if (!answer.ok) return answer.failure
          const text = cutText(answer.text, maxOutputChars)
          return {
            status: 'done',
            reach: model.reach,
            model: nameOf(model),
            result: { kind: 'text', text, truncated: answer.truncated || text !== answer.text },
          }
        }
        const value = await this.structured(
          run,
          model,
          prompt,
          maxTokens,
          (text) => {
            const checked = validateAgainstAiSchema(parseJsonObject(text), schema)
            return checked.ok
              ? { value: checked.value, reason: null }
              : { value: null, reason: { violation: checked.violation, path: checked.path } }
          },
          () => this.gates.stillServed(frame, choose, model, run),
        )
        if ('status' in value) return value
        return {
          status: 'done',
          reach: model.reach,
          model: nameOf(model),
          result: { kind: 'value', value: value.value },
        }
      },
    )
  }

  async translate(
    input: AiAssistTranslateInput & { readonly caller: CapCaller },
  ): Promise<AiAssistTranslateResult> {
    const textChars = charsOf(input.texts)
    const frame: RunFrame = {
      verb: 'translate',
      caller: input.caller,
      requestId: input.requestId,
      appId: input.appId,
      languages: [input.from, input.to],
      inputChars: textChars + (input.context?.length ?? 0) + input.from.length + input.to.length,
      batch: input.texts.length,
      requestedOutputChars: null,
      pictures: 0,
    }
    const choose = automaticFor(input)
    return this.gates.gated<ServedModel, AiAssistTranslateResult>(
      frame,
      choose,
      async (turn, run) => {
        const { model } = turn
        const { limits } = model
        const prompt = buildTranslatePrompt({
          texts: input.texts,
          from: input.from,
          to: input.to,
          ...(input.context !== undefined ? { context: input.context } : {}),
          nonce: this.mintId(),
        })
        // A translation may be longer than its source, and never longer than any other answer.
        const maxTokens = Math.min(Math.max(512, textChars * 2), limits.maxOutputChars)
        const value = await this.structured(
          run,
          model,
          prompt,
          maxTokens,
          (text) => parseTranslations(text, input.texts.length),
          () => this.gates.stillServed(frame, choose, model, run),
        )
        if ('status' in value) return value
        if (charsOf(value.value) > limits.maxOutputChars) {
          return { status: 'too-long', limits }
        }
        return {
          status: 'done',
          reach: model.reach,
          model: nameOf(model),
          texts: [...value.value],
          engine: 'model',
        }
      },
    )
  }

  /**
   * A conversation, answered piece by piece into `sink`. The same gates, bounds and accounting as
   * the two runs above; what differs is that it may name a model and carry pictures, and that the
   * run is stopped by its own signal, so neither a person who left nor a cancel leaves a model
   * running.
   */
  async chat(input: ChatRunInput): Promise<ChatResult> {
    const { request, pictures } = input
    const { userId } = input.caller
    const question = request.turns.at(-1)?.text ?? ''
    const frame: RunFrame = {
      verb: 'chat',
      caller: input.caller,
      requestId: request.requestId,
      appId: CHAT_APP_ID,
      languages: request.languages,
      // Exactly what the app counts, or it would send what is refused here: no frame, no tags, and
      // nothing for the blank lines that join two turns of one role on their way to the model.
      inputChars: (request.instructions?.length ?? 0) + charsOf(request.turns.map((t) => t.text)),
      batch: null,
      requestedOutputChars: request.maxOutputChars ?? null,
      pictures: pictures.size,
    }
    const passed = new PassedOver()
    const choose: Choose<ChatModel, ChatFailure> = (served, current) => {
      passed.knows(served)
      return chatMembersFor(request, pictures, served, current)
    }
    /** Once for the run, whichever of its models answers. */
    let begun: ChatBegun | null = null
    const begin = (members: readonly ChatModel[]): ChatBegun => {
      input.sink.started()
      return {
        seen: this.looks.begin(userId, question),
        homeFor: this.homeConsents.forRun(userId, members),
      }
    }
    const mayTakeOver = (model: ChatModel): boolean => this.homeConsents.stands(userId, model)
    const execute = async (turn: Turn<ChatModel>, run: LiveRun): Promise<ChatResult> => {
      const stopping = new AbortController()
      run.stop = () => stopping.abort()
      const signal = AbortSignal.any([input.signal, stopping.signal])
      if (signal.aborted) return { status: 'cancelled' }
      begun ??= begin(turn.members)
      const { seen, homeFor } = begun
      const outcome = await this.answerChat({
        input,
        frame,
        choose,
        turn,
        run,
        seen,
        signal,
        answered: homeFor(turn.model, turn.members),
      })
      if (outcome.status === 'consent-needed' && outcome.for === 'home') {
        seen.needsConsent(outcome.destinations)
      }
      if (outcome.status !== 'done') {
        passed.triedWithout(turn.model)
        return outcome
      }
      if (request.model === undefined && pictures.size === 0)
        seen.passedOver(passed.before(turn.model))
      if (outcome.homeLeftOut !== undefined) seen.leftOut(outcome.homeLeftOut)
      return { ...outcome, reach: turn.model.reach, model: nameOf(turn.model) }
    }
    return this.gates.gated<ChatModel, ChatResult>(frame, choose, execute, mayTakeOver)
  }

  /** One model answers a conversation, or says why it did not. */
  private async answerChat(answer: ChatAnswer): Promise<ChatLoopOutcome> {
    const { input, frame, choose, turn, run, seen, signal, answered } = answer
    const { request } = input
    const { model, policy } = turn
    const { userId } = input.caller
    const question = request.turns.at(-1)?.text ?? ''
    // An app that cannot ask the person is not told to: it gets an answer without the home.
    const home: HomeAnswerFor =
      answered.kind === 'ask' && !this.looks.knows(userId, question)
        ? { kind: 'declined' }
        : answered
    const free = this.homeFree.freeTurns(userId, request.turns)
    const saysHome = free.length < request.turns.length
    if (home.kind === 'ask' && saysHome) return home.failure
    const turns = home.kind === 'declined' ? free : request.turns
    const leavesOut = (): void => {
      if (!saysHome) return
      this.deps.logger.info('ai-assist earlier answers of the home left out', {
        meta: { verb: frame.verb, userId, turns: request.turns.length - free.length },
      })
    }
    if (home.kind === 'declined') leavesOut()
    const leftOut: { why: AiAssistHomeLeftOut | null } = { why: null }
    const homeIsLeftOut = (): void => {
      if (!saysHome && !mayLook({ functions, ticket: input.ticket, profile: model.profile })) return
      leftOut.why = answered.kind === 'declined' ? 'declined' : 'nobody-asked'
    }
    // An answer to turns that may hold something of the home may repeat it.
    let ofHome = turns.length > free.length
    const pieces: string[] = []
    const access = homeAccessOf(model)
    const functions = access.questions || access.changes ? (this.deps.home ?? null) : null
    if (home.kind === 'declined') homeIsLeftOut()
    const outcome = await runChat({
      calling: () => {
        run.attempt.calls += 1
      },
      functions,
      access,
      ticket: input.ticket,
      userId,
      home,
      look: seen.look,
      ran: (call) => {
        run.attempt.functions = [...run.attempt.functions, call]
        // The person may be answering a card now: another model must not propose it again.
        if (call.outcome === 'proposed') run.settled = true
      },
      readsHome: () => {
        ofHome = true
      },
      resend: async () => {
        const over = this.gates.dayIsOver(userId, turn, run)
        if (over !== null) return over
        const still = await this.gates.stillServed(frame, choose, model, run)
        if ('status' in still) return still
        const { profile } = still
        if (home.kind !== 'allowed' || this.homeConsents.stands(userId, still)) {
          return { profile, withoutHome: false }
        }
        if (this.looks.knows(userId, question)) {
          return consentNeeded('home', turn.members, this.homeConsents.marksOf(userId))
        }
        leavesOut()
        homeIsLeftOut()
        return { profile, withoutHome: true }
      },
      requestWithoutHome: { ...request, turns: joinedTurns(free) },
      mintId: this.mintId,
      people: this.peopleFor(input.caller, model),
      profile: model.profile,
      request: { ...request, turns: joinedTurns(turns) },
      pictures: input.pictures,
      maxOutputChars: request.maxOutputChars ?? policy.maxOutputChars,
      nonce: this.mintId(),
      sink: {
        started: () => undefined,
        writing: () => input.sink.writing(),
        text: (delta) => {
          run.settled = true
          pieces.push(delta)
          return input.sink.text(delta)
        },
      },
      signal,
      now: this.now,
      spent: (tokens, errorCode) => noteCall(run, model.reach, tokens, errorCode),
    })
    if (!ofHome) this.homeFree.note(userId, pieces)
    return outcome.status === 'done' && leftOut.why !== null
      ? { ...outcome, homeLeftOut: leftOut.why }
      : outcome
  }

  /**
   * A person's own word on sending what is read in the home to models online. What is taken back is
   * heard for every destination, offered now or not, and before anything is read. Of two answers the
   * one that arrived later holds, whichever is checked first. The rest is heard
   * only for the online destinations they are offered now: a model at home needs no word. Throws when
   * those cannot be read.
   */
  async answerHomeConsent(
    input: AiAssistHomeConsentAnswer & { readonly caller: CapCaller },
  ): Promise<void> {
    if (!isPersonHere(input.caller)) return
    const { userId } = input.caller
    if (input.answer === 'ask-again') return this.homeConsents.takeBackAll(userId)
    if (input.answer === 'not-this-time') this.homeConsents.withdraw(userId, input.destinations)
    const heard = this.homeConsents.hear(userId, input.destinations)
    try {
      const served = await resolveServedFor(this.deps, input.caller)
      const offered = new Set(
        offeredModelsOf(served).flatMap(({ reach, candidate }) =>
          reach === 'hub-local' ? [] : [candidate.destinationId],
        ),
      )
      const destinations = input.destinations
        .filter(({ destinationId }) => offered.has(destinationId) && heard.open.has(destinationId))
        .map(
          ({ destinationId, usesYourData }): AiAssistDestinationMark => ({
            destinationId,
            usesYourData,
          }),
        )
      if (input.answer === 'allow') this.homeConsents.allow(userId, destinations)
      else this.homeConsents.notThisTime(userId, destinations)
    } finally {
      this.homeConsents.settle(userId, heard)
    }
  }

  /** One destination of this person's chats, and whether their yes for it stands. Throws when unread. */
  async homeConsent(
    caller: CapCaller,
    destinationId?: string,
  ): Promise<AiAssistHomeConsent | null> {
    if (!isPersonHere(caller)) return null
    const served = await resolveServedFor(this.deps, caller)
    const model =
      destinationId === undefined
        ? automaticModelsOf(served)[0]
        : offeredModelsOf(served).find(({ candidate }) => candidate.destinationId === destinationId)
    if (model === undefined) return null
    return {
      destination: model.candidate,
      allowed: model.reach !== 'hub-local' && this.homeConsents.stands(caller.userId, model),
    }
  }

  cancel(input: { readonly requestId: string; readonly caller: CapCaller }): Promise<void> {
    return this.gates.cancel(input)
  }

  /** Runs in progress on accounts that may not be used any more. */
  stopOwn(stop: OwnStop): void {
    this.gates.stopOwn(stop)
  }

  /** What they agreed to for this destination was agreed to under another mark. */
  takeBackHomeConsent(userId: string, destinationId: string): void {
    this.homeConsents.withdraw(userId, [{ destinationId, usesYourData: true }])
  }

  /** A person the hub no longer has: nothing they said or looked at stays in memory. */
  forgetPerson(userId: string): void {
    this.homeConsents.takeBackAll(userId)
    this.looks.forget(userId)
  }

  /** A model of a person's own account runs only for a caller, and only through that account. */
  private peopleFor(caller: CapCaller, { own }: ChatModel): PeopleOps {
    if (own === undefined) return this.deps.people
    if (this.deps.ownCalls === undefined || !isPersonHere(caller)) {
      throw new Error('an account of a person only answers its person')
    }
    return this.deps.ownCalls.for(caller.userId, own)
  }

  /** One model call, under an engine id of the hub's own. */
  private async call(
    run: LiveRun,
    { profile, reach }: Pick<ServedModel, 'profile' | 'reach'>,
    prompt: AssistPrompt,
    maxTokens: number,
  ): Promise<CallOutcome> {
    if (run.cancelled) return { ok: false, failure: { status: 'cancelled' } }
    const engineId = this.mintId()
    run.engineId = engineId
    run.attempt.calls += 1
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
      const nobody = !run.cancelled && !streamsFromHub(profile)
      noteCall(run, reach, nobody ? NOTHING_SPENT : most, nobody ? 'unavailable' : null)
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
      const free = !run.cancelled && turnedAway(result.code, progress)
      noteCall(run, reach, free ? NOTHING_SPENT : most, result.code)
      if (run.cancelled) return { ok: false, failure: { status: 'cancelled' } }
      if (result.code === 'refusal') {
        return {
          ok: false,
          failure: { status: 'refused', by: result.refusalSource ?? 'model' },
        }
      }
      if (result.code === 'rate-limited') return { ok: false, failure: { status: 'busy' } }
      if (result.code === 'preparing') {
        return { ok: false, failure: preparingFailure(result.preparation) }
      }
      return { ok: false, failure: { status: 'error' } }
    }
    const blank = result.text.trim().length === 0
    // A service that reports no tokens is not free: charge what the text weighs.
    const weighed = blank ? most : { ...most, outputTokens: estimateTokens(result.text.length) }
    const told = result.usage.inputTokens + result.usage.outputTokens > 0
    noteCall(run, reach, told ? result.usage : weighed, blank ? 'adapter-error' : null)
    if (blank) {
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
    model: ServedModel,
    prompt: AssistPrompt,
    maxTokens: number,
    parse: (text: string) => Parsed<T>,
    resend: () => Promise<ServedModel | AiAssistFailure>,
  ): Promise<{ readonly value: T } | AiAssistFailure> {
    const first = await this.call(run, model, prompt, maxTokens)
    if (!first.ok) return first.failure
    const parsed = parse(first.text)
    if (parsed.value !== null) return { value: parsed.value }
    const reason = parsed.reason ?? { violation: 'not-json', path: '' }
    const still = await resend()
    if ('status' in still) return still
    const second = await this.call(run, still, withRepair(prompt, reason), maxTokens)
    if (!second.ok) return second.failure
    const repaired = parse(second.text)
    if (repaired.value !== null) return { value: repaired.value }
    return { status: 'invalid-output' }
  }
}

/** The whole Automatic list, under what a person accepted for one request. */
function automaticFor(
  input: Pick<AiAssistGenerateInput, 'acceptedReach' | 'accepted'>,
): Choose<ServedModel, AiAssistFailure> {
  return ({ models }) => ({
    members: models,
    accepted: { reach: input.acceptedReach, pairs: input.accepted ?? null },
    images: null,
  })
}

/** Who answered, as a person is told. */
function nameOf({ id, label }: ServedModel): AiAssistModelName {
  return { id, label }
}

/** What the administrator lets a model do in the home. */
function homeAccessOf({ features }: ServedModel): HomeAccess {
  return {
    questions: features.includes('home-questions'),
    changes: features.includes('home-changes'),
  }
}
