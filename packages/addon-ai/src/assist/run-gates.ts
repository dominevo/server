/**
 * What every run of a person goes through (planning#1520, #1665): the gates in order, the models of
 * the list one after the other, one usage row for each that was reached. What is asked and how an
 * answer is read is the verb's (`run.ts`).
 *
 * A gate that refuses has sent nothing to the model, writes no usage row and costs the person
 * nothing. A call that REACHED the model is paid for however it ends, stopped and failed ones too;
 * one that nobody took, or that the service turned away at once, is free (`bounds.ts`).
 */
import type { AiAssistFailure, AiAssistPolicy, AiModelRef, CapCaller } from '@dominevo/types'
import { AI_ASSIST_CONSUMER, type PeopleOps } from '../provider.js'
import type { UsageRecorder } from '../usage/usage-port.js'
import type { OwnAccountName } from '../own/own-calls.js'
import type { OwnStop } from '../own/own-accounts.js'
import { accepts, consentNeeded, countsInDay, nextOf, type WalkStep } from './automatic.js'
import { type AssistBounds, isBoundRefusal } from './bounds.js'
import type { ChatFailure } from './chat-contract.js'
import type { Offered } from './chat-members.js'
import type { EarlyCancels } from './early-cancels.js'
import { mayUse } from './may-use.js'
import { isPreparing, type LiveRun, newAttempt } from './run-ledger.js'
import {
  resolveServed,
  resolveServedFor,
  type Served,
  type ServedDeps,
  type ServedModel,
} from './served.js'

export type AssistVerb = 'generate' | 'translate' | 'chat'

export interface RunFrame {
  readonly verb: AssistVerb
  readonly caller: CapCaller
  readonly requestId: string
  readonly appId: string | undefined
  readonly languages: readonly string[]
  readonly inputChars: number
  /** Translate only. */
  readonly batch: number | null
  /** An output cap the caller asked for. */
  readonly requestedOutputChars: number | null
  readonly pictures: number
}

/** What a log line says beside the ids: codes and stages. */
type Detail = Readonly<Record<string, string>>

/**
 * What a verb may run on, or its own refusal. Asked again whenever something is about to be sent:
 * `current` = the model of the answer under way, which keeps it while it is served.
 */
export type Choose<M, TFailure> = (served: Served, current?: AiModelRef) => Offered<M> | TFailure

/** The model a run is on, among the ones it may use. */
export interface Turn<M> {
  readonly model: M
  readonly members: readonly M[]
  readonly policy: AiAssistPolicy
}

/** Where this run has been. */
interface Asked {
  readonly tried: ReadonlySet<AiModelRef>
  readonly onlineAsked: string | null
}

type OfferRead<M, TFailure> =
  | { readonly kind: 'offered'; readonly offered: Offered<M>; readonly served: Served }
  | { readonly kind: 'refused'; readonly failure: TFailure; readonly served: Served }
  /** Something could not be read: unknown, which is no reason to run or to say "not configured". */
  | { readonly kind: 'unread'; readonly stage: string; readonly error: string }

export interface RunGatesDeps extends ServedDeps {
  readonly people: Pick<PeopleOps, 'cancel'>
  readonly bounds: AssistBounds
  readonly usage: Pick<UsageRecorder, 'record'>
  readonly now: () => number
  /** A cancel that arrived before its run registered: the run stops when it would start. */
  readonly early: EarlyCancels
}

function cancelKey(userId: string, requestId: string): string {
  return `${userId}:${requestId}`
}

export class RunGates {
  private readonly live = new Map<string, LiveRun>()

  constructor(private readonly deps: RunGatesDeps) {}

  /** The person's tokens of today, with what this run used so far; `null` = there is room. */
  dayIsOver(
    userId: string,
    { model, policy }: Turn<ServedModel>,
    run: LiveRun,
  ): ChatFailure | null {
    if (!countsInDay(model)) return null
    const { inputTokens, outputTokens } = run.attempt.tokens
    const retryAfterMs = this.deps.bounds.dayIsOver(userId, policy, inputTokens + outputTokens)
    if (retryAfterMs === null) return null
    return { status: 'limit-reached', retryAfterMs, limit: 'tokens-per-day' }
  }

  /** Stop the caller's OWN run. Never throws; an id that names nothing of theirs does nothing. */
  async cancel(input: { readonly requestId: string; readonly caller: CapCaller }): Promise<void> {
    // A token holds its user's id: it must not stop, or pre-empt, that person's run.
    if (!mayUse(input.caller)) return
    const key = cancelKey(input.caller.userId, input.requestId)
    const run = this.live.get(key)
    if (run === undefined) {
      this.deps.early.note(input.caller.userId, input.requestId)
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

  /** Stops every run that is on one of these accounts now. The next one reads that it may not be used. */
  stopOwn(stop: OwnStop): void {
    for (const run of this.live.values()) {
      if (run.own === null || !isOf(run.own, stop)) continue
      run.withdrawn = true
      run.cancelled = true
      run.stop?.()
    }
  }

  /** The person's own accounts serve their conversations and nothing else. */
  private served({ verb, caller }: RunFrame): Promise<Served> {
    return verb === 'chat' ? resolveServedFor(this.deps, caller) : resolveServed(this.deps)
  }

  /** Who is next. Pictures have a yes of their own, asked for before the one for the text. */
  private next<M extends ServedModel>(
    frame: RunFrame,
    { members, accepted, images }: Offered<M>,
    policy: AiAssistPolicy,
    { tried, onlineAsked }: Asked,
  ): WalkStep<M> {
    const ask = {
      accepted,
      what: 'text' as const,
      languages: frame.languages,
      tried,
      onlineAsked,
      dayOverMs: this.deps.bounds.dayIsOver(frame.caller.userId, policy, 0),
      now: this.deps.now(),
    }
    if (images !== null) {
      const shown = nextOf(members, {
        ...ask,
        what: 'images',
        accepted: { reach: accepted.reach, pairs: images },
      })
      if (shown.kind !== 'take') return shown
    }
    return nextOf(members, ask)
  }

  /** What may answer now, with the person's day read when it counts for any of it. */
  private async offer<M extends ServedModel, TFailure>(
    frame: RunFrame,
    choose: Choose<M, TFailure>,
  ): Promise<OfferRead<M, TFailure>> {
    let served: Served
    try {
      served = await this.served(frame)
    } catch (err) {
      return { kind: 'unread', stage: 'policy-read', error: nameOf(err) }
    }
    const offered = choose(served)
    if (!isOffered(offered)) return { kind: 'refused', failure: offered, served }
    const counted = served.policy.dailyTokensPerPerson !== null && offered.members.some(countsInDay)
    if (counted) {
      try {
        await this.deps.bounds.seedDay()
      } catch (err) {
        // The day's count is unknown, which is not zero: nothing runs until it is read.
        return { kind: 'unread', stage: 'usage-read', error: nameOf(err) }
      }
    }
    return { kind: 'offered', offered, served }
  }

  /**
   * The gates, then the models of the list one after the other until one answers, each with its own
   * accounting. The next one is asked only when the last ended before a word (`run-ledger.ts`).
   * `mayTakeOver`: whether what is read in the home may go to a model, for an answer that used it.
   */
  async gated<M extends ServedModel, TResult extends { readonly status: string }>(
    frame: RunFrame,
    choose: Choose<M, TResult | AiAssistFailure>,
    execute: (turn: Turn<M>, run: LiveRun) => Promise<TResult | AiAssistFailure>,
    mayTakeOver: (model: M) => boolean = () => true,
  ): Promise<TResult | AiAssistFailure> {
    const userId = frame.caller.userId
    // The router also admits a token scoped to this capability; the feature is a person's.
    if (!mayUse(frame.caller)) {
      return this.refused(frame, { status: 'unavailable', reason: 'hub-not-permitted' }, {})
    }
    const read = await this.offer(frame, choose)
    if (read.kind === 'unread') {
      return this.refused(frame, { status: 'error' }, { stage: read.stage, error: read.error })
    }
    const { policy, blockedBy } = read.served
    const detail: Detail = blockedBy !== null ? { blockedBy } : {}
    if (read.kind === 'refused') {
      this.logRefused(frame, read.failure, detail)
      return read.failure
    }
    const step = this.next(frame, read.offered, policy, { tried: new Set(), onlineAsked: null })
    if (step.kind !== 'take') {
      return this.refused(frame, step.failure ?? { status: 'error' }, detail)
    }
    const { limits } = step.member
    const tooLong =
      frame.inputChars > limits.maxInputChars ||
      (frame.batch !== null && frame.batch > limits.maxBatch) ||
      (frame.requestedOutputChars !== null && frame.requestedOutputChars > limits.maxOutputChars)
    if (tooLong) return this.refused(frame, { status: 'too-long', limits }, {})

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
              limit: 'runs-per-minute',
            },
        { bound: slot.kind },
      )
    }

    const run: LiveRun = {
      cancelled: this.deps.early.take(userId, frame.requestId),
      engineId: null,
      stop: null,
      attempt: newAttempt(),
      settled: false,
      onlineAsked: null,
      own: null,
      withdrawn: false,
    }
    this.live.set(key, run)
    try {
      const first = { model: step.member, members: read.offered.members, policy }
      const result = await this.walk(frame, choose, execute, run, first, mayTakeOver)
      // Nobody of theirs stopped it: the account it was on may not be used any more.
      if (run.withdrawn && result.status === 'cancelled') {
        return this.refused(
          frame,
          { status: 'unavailable', reason: 'model-not-available' },
          { stage: 'own-account-withdrawn' },
        )
      }
      return result
    } finally {
      this.live.delete(key)
      slot.release()
    }
  }

  /** The first model, and each next one while they pass the question on. */
  private async walk<M extends ServedModel, TResult extends { readonly status: string }>(
    frame: RunFrame,
    choose: Choose<M, TResult | AiAssistFailure>,
    execute: (turn: Turn<M>, run: LiveRun) => Promise<TResult | AiAssistFailure>,
    run: LiveRun,
    first: Turn<M>,
    mayTakeOver: (model: M) => boolean,
  ): Promise<TResult | AiAssistFailure> {
    const tried = new Set<AiModelRef>()
    /** A machine of the house was only busy: that is over sooner than any account rests. */
    let busyAtHome = false
    /** The first model that is still on its way to its node: worth more to a person than an error. */
    let preparing: AiAssistFailure | null = null
    let homeWasRead = false
    let turn = first
    for (;;) {
      const result = await this.attempt(frame, turn, run, execute)
      const passed = run.attempt.passed && !run.settled && !run.cancelled
      const waits = isPreparing(result)
      if (!passed || (!waits && result.status !== 'busy' && result.status !== 'error')) {
        return result
      }
      if (waits) preparing ??= result
      const { model } = turn
      tried.add(model.ref)
      busyAtHome ||= model.reach === 'hub-local' && result.status === 'busy'
      homeWasRead ||= run.attempt.functions.length > 0
      const read = await this.offer(frame, choose)
      if (read.kind === 'unread') return { status: 'error' }
      if (read.kind === 'refused') return read.failure
      const { policy } = read.served
      const { onlineAsked } = run
      const asked: Asked = { tried, onlineAsked }
      const ahead = this.next(frame, read.offered, policy, asked)
      // An answer about pictures that used the home goes on only to a model with a yes for each of
      // them: nobody is asked for one half way. Without it the answer ends where it began.
      const stays =
        frame.pictures > 0 &&
        homeWasRead &&
        (ahead.kind === 'consent-needed' || (ahead.kind === 'take' && !mayTakeOver(ahead.member)))
      const own = stays ? choose(read.served, model.ref) : null
      const step = isOffered(own) ? this.next(frame, onlyOf(own, model.ref), policy, asked) : ahead
      if (step.kind === 'take') {
        this.deps.logger.info('ai-assist run goes to the next model of the list', {
          meta: {
            verb: frame.verb,
            userId: frame.caller.userId,
            from: model.profile.id,
            to: step.member.profile.id,
          },
        })
        turn = { model: step.member, members: read.offered.members, policy }
        continue
      }
      if (step.kind === 'none' && busyAtHome) return { status: 'busy' }
      if (step.kind === 'none' && preparing !== null) return preparing
      return step.failure ?? result
    }
  }

  /** One model is asked, and what that used is written down. */
  private async attempt<M extends ServedModel, TResult extends { readonly status: string }>(
    frame: RunFrame,
    turn: Turn<M>,
    run: LiveRun,
    execute: (turn: Turn<M>, run: LiveRun) => Promise<TResult | AiAssistFailure>,
  ): Promise<TResult | AiAssistFailure> {
    run.attempt = newAttempt()
    run.own = turn.model.own ?? null
    if (turn.model.reach === 'hub-cloud') {
      run.onlineAsked ??= turn.model.candidate?.destinationId ?? null
    }
    const startedAt = this.deps.now()
    let result: TResult | AiAssistFailure
    try {
      result = run.cancelled ? { status: 'cancelled' } : await execute(turn, run)
    } catch (err) {
      this.deps.logger.warn('ai-assist run failed', {
        meta: { verb: frame.verb, userId: frame.caller.userId, error: nameOf(err) },
      })
      result = { status: 'error' }
    }
    await this.account(frame, turn.model, run, startedAt, result.status)
    return result
  }

  /** One usage row for a model that was reached, and what went online against the person's day. */
  private async account(
    frame: RunFrame,
    model: ServedModel,
    { attempt }: LiveRun,
    startedAt: number,
    status: string,
  ): Promise<void> {
    const userId = frame.caller.userId
    const { profile, reach } = model
    if (status !== 'done') {
      this.deps.logger.info('ai-assist run ended without a result', {
        meta: {
          verb: frame.verb,
          userId,
          status,
          reach,
          ...(frame.appId !== undefined ? { appId: frame.appId } : {}),
          ...(attempt.lastErrorCode !== null ? { code: attempt.lastErrorCode } : {}),
        },
      })
    }
    // On an account of their own the person pays: it is in no table of the administrator's.
    if (attempt.calls === 0 || model.own !== undefined) return
    const { inputTokens, outputTokens } = attempt.tokens
    if (reach === 'hub-cloud') this.deps.bounds.charge(userId, inputTokens + outputTokens)
    const ok = status === 'done'
    try {
      await this.deps.usage.record({
        ts: startedAt,
        consumer: AI_ASSIST_CONSUMER,
        profileId: profile.id,
        kind: profile.kind,
        model: profile.model,
        inputTokens,
        outputTokens,
        latencyMs: this.deps.now() - startedAt,
        ok,
        ...(!ok && attempt.lastErrorCode !== null ? { errorCode: attempt.lastErrorCode } : {}),
        imageCount: frame.pictures,
        userId,
        ...(frame.appId !== undefined ? { appId: frame.appId } : {}),
        verb: frame.verb,
        reach,
        ...(attempt.functions.length > 0 ? { functions: [...attempt.functions] } : {}),
      })
    } catch (err) {
      this.deps.logger.warn('ai-assist usage row was not written', {
        meta: { verb: frame.verb, userId, error: nameOf(err) },
      })
    }
  }

  /** A gate said no: nothing reached the model, and the log says which gate. */
  private refused(frame: RunFrame, failure: AiAssistFailure, detail: Detail): AiAssistFailure {
    this.logRefused(frame, failure, detail)
    return failure
  }

  private logRefused(frame: RunFrame, failure: { readonly status: string }, detail: Detail): void {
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

  /**
   * Whether the run may send once more: the same model is still served (an online permission
   * withdrawn since the gates ends the run here) and the person's yes still covers where it goes.
   * Answers the model as it reads now, or the refusal; nothing is sent after a refusal.
   */
  async stillServed<M extends ServedModel, TFailure extends { readonly status: string }>(
    frame: RunFrame,
    choose: Choose<M, TFailure>,
    model: M,
    run: LiveRun,
  ): Promise<M | TFailure | AiAssistFailure> {
    const stopped = <F extends { readonly status: string }>(detail: Detail, failure: F): F => {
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
      now = await this.served(frame)
    } catch (err) {
      const failure: AiAssistFailure = { status: 'error' }
      return stopped({ stage: 'policy-read', error: nameOf(err) }, failure)
    }
    const offered = choose(now, model.ref)
    const detail: Detail = now.blockedBy !== null ? { blockedBy: now.blockedBy } : {}
    if (!isOffered(offered)) return stopped(detail, offered)
    const { members, accepted, images } = offered
    const still = members.find(({ ref }) => ref === model.ref)
    if (still === undefined) {
      const failure: AiAssistFailure = { status: 'unavailable', reason: 'hub-not-configured' }
      return stopped({ stage: 'model-not-served', ...detail }, failure)
    }
    if (images !== null && !accepts(still, { reach: accepted.reach, pairs: images })) {
      return stopped({}, consentNeeded('images', members, images))
    }
    const elsewhere =
      accepted.pairs === null &&
      still.reach === 'hub-cloud' &&
      run.onlineAsked !== null &&
      still.candidate?.destinationId !== run.onlineAsked
    if (elsewhere || !accepts(still, accepted)) {
      return stopped({}, consentNeeded('text', members, accepted.pairs ?? []))
    }
    // The model may have moved online since the run began: this sending is its one online then.
    if (still.reach === 'hub-cloud') run.onlineAsked ??= still.candidate?.destinationId ?? null
    return still
  }
}

function isOf(own: OwnAccountName, stop: OwnStop): boolean {
  if (stop.kind === 'everybody') return true
  if (own.userId !== stop.userId) return false
  return stop.kind === 'person' || own.accountId === stop.accountId
}

/** The same offer with the one model only: none, when it is served no more. */
function onlyOf<M extends ServedModel>(offered: Offered<M>, ref: AiModelRef): Offered<M> {
  return { ...offered, members: offered.members.filter((member) => member.ref === ref) }
}

function isOffered<M, TFailure>(value: Offered<M> | TFailure): value is Offered<M> {
  return typeof value === 'object' && value !== null && 'members' in value
}

/** The class of an error, never its message: a message can quote what was sent. */
function nameOf(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown'
}
