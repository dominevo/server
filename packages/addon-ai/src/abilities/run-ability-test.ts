/**
 * Runs the test of one ability on a saved profile and keeps what it says of it (planning#1665). An
 * administrator asks; a service online is asked only after they said so for this test. What went
 * wrong for a reason that says nothing of the model (a secret nobody can read, an account that takes
 * no more requests) is a refusal, and leaves the ability as it was.
 */
import {
  type AiAbilityState,
  type AiProfileAbility,
  afterTest,
  type LlmErrorCode,
  type LlmGenerateResult,
  type LlmProfile,
  type LlmRunAbilityTestResult,
} from '@dominevo/types'
import { NOTHING_SPENT } from '../assist/bounds.js'
import { reachOfProfile } from '../assist/reach.js'
import type { LlmCallRequest } from '../client/llm-client.js'
import {
  type ModelStreamEnd,
  type OpenStreamOpts,
  type OpenStreamOutcome,
  runModelStream,
} from '../stream/model-stream.js'
import type { UsageRecorder } from '../usage/usage-port.js'
import { type AbilityAnswer, type AbilityQuestion, testAbility } from './ability-tests.js'

/** The name these calls have on the usage page. */
export const ABILITY_TEST_CONSUMER = 'ability-test'

export interface AbilityTestDeps {
  readonly store: {
    getById(id: string): Promise<LlmProfile | null>
    setAbility(id: string, state: AiAbilityState): Promise<void>
  }
  /** Why a secret of the profile cannot be used now; `null` = none is missing. */
  readonly lockOf: (profile: LlmProfile) => string | null
  readonly openStream: (request: LlmCallRequest, opts: OpenStreamOpts) => Promise<OpenStreamOutcome>
  /** For a model that runs on a node, which has no stream. */
  readonly generate: (profile: LlmProfile, question: AbilityQuestion) => Promise<LlmGenerateResult>
  readonly usage: Pick<UsageRecorder, 'record'>
  readonly now: () => number
}

export interface AbilityTestAsk {
  readonly profileId: string
  readonly ability: AiProfileAbility
  readonly confirmOnline: boolean
}

function codeOf(end: Exclude<ModelStreamEnd, { kind: 'done' | 'unsupported' }>): LlmErrorCode {
  switch (end.kind) {
    case 'provider-error':
      return end.code
    case 'network':
    case 'connect-timeout':
      return 'unavailable'
    case 'aborted':
    case 'first-token-timeout':
    case 'idle-timeout':
      return 'timeout'
    default:
      return 'adapter-error'
  }
}

export class AbilityTests {
  /** One test of a profile at a time: two would be judged on each other's load. */
  private readonly running = new Set<string>()

  constructor(private readonly deps: AbilityTestDeps) {}

  async run({
    profileId,
    ability,
    confirmOnline,
  }: AbilityTestAsk): Promise<LlmRunAbilityTestResult> {
    const profile = await this.deps.store.getById(profileId)
    if (profile === null) return { status: 'refused', reason: 'profile-missing' }
    // What this model sees is the node's own word, read with every picture.
    if (ability === 'pictures' && profile.kind === 'apple-foundation') {
      return { status: 'refused', reason: 'node-reports-it' }
    }
    if (reachOfProfile(profile) === 'hub-cloud' && !confirmOnline) {
      return { status: 'refused', reason: 'confirm-needed' }
    }
    if (this.deps.lockOf(profile) !== null) {
      return { status: 'refused', reason: 'secret-unavailable' }
    }
    if (this.running.has(profileId)) return { status: 'refused', reason: 'busy' }
    this.running.add(profileId)
    try {
      return await this.runOn(profile, ability)
    } finally {
      this.running.delete(profileId)
    }
  }

  private async runOn(
    profile: LlmProfile,
    ability: AiProfileAbility,
  ): Promise<LlmRunAbilityTestResult> {
    const ask = (asked: LlmProfile, question: AbilityQuestion) => this.ask(asked, question)
    const test = await testAbility(profile, ability, ask, this.deps.now)
    if ('status' in test) return test
    const now = await this.deps.store.getById(profile.id)
    if (now === null) return { status: 'refused', reason: 'profile-missing' }
    // The administrator chose another model meanwhile: this says nothing of that one.
    if (now.model !== profile.model || now.providerId !== profile.providerId) {
      return { status: 'refused', reason: 'model-changed' }
    }
    const known = now.abilities.find((state) => state.ability === ability)
    const state = afterTest(known ?? { ability, origin: 'declared', on: false, test: null }, test)
    await this.deps.store.setAbility(profile.id, state)
    return { status: 'done', test, state }
  }

  /** One question, one usage row, and never the words in either. */
  private async ask(profile: LlmProfile, question: AbilityQuestion): Promise<AbilityAnswer> {
    const startedAt = this.deps.now()
    const answer = await this.answerOf(profile, question)
    await this.deps.usage.record({
      ts: startedAt,
      consumer: ABILITY_TEST_CONSUMER,
      profileId: profile.id,
      kind: profile.kind,
      model: profile.model,
      ...answer.tokens,
      latencyMs: this.deps.now() - startedAt,
      ok: answer.ok,
      ...(answer.ok ? {} : { errorCode: answer.code }),
      imageCount: question.images?.length ?? 0,
    })
    return answer
  }

  private async answerOf(profile: LlmProfile, question: AbilityQuestion): Promise<AbilityAnswer> {
    let text = ''
    const { prompt, ...rest } = question
    const end = await runModelStream(
      {
        open: (opts) =>
          this.deps.openStream(
            {
              profile,
              prompt,
              ...rest,
              retry: { enabled: false, maxAttempts: 1 },
              // What was confirmed is this address, not where it points to.
              noRedirect: true,
              signal: opts.signal,
            },
            opts,
          ),
        now: this.deps.now,
      },
      {
        connectTimeoutMs: profile.connectTimeoutMs,
        firstTokenTimeoutMs: profile.firstTokenTimeoutMs,
        idleTimeoutMs: profile.idleTimeoutMs,
      },
      {
        onText: (piece) => {
          text += piece
        },
      },
      AbortSignal.timeout(profile.timeoutMs),
    )
    if (end.kind === 'done') {
      const { inputTokens, outputTokens, truncated } = end
      return { ok: true, text, truncated, tokens: { inputTokens, outputTokens } }
    }
    if (end.kind !== 'unsupported') return { ok: false, code: codeOf(end), tokens: NOTHING_SPENT }
    const result = await this.deps.generate(profile, question)
    return result.ok
      ? {
          ok: true,
          text: result.text,
          truncated: result.truncated,
          tokens: {
            inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens,
          },
        }
      : { ok: false, code: result.code, tokens: NOTHING_SPENT }
  }
}
