/**
 * The staged slot-filling runner (#375, #747): a pure loop that fills one entity
 * from several SHORT model calls, each answering one question from a list the
 * code built, then assembles the entity in code and judges it with the real
 * validator. Reliability comes from the pipeline, not from the model, so it
 * works on 1-4B local models.
 *
 * The model is injected as {@link StageGenerate}; nothing here calls a hub, a
 * clock or a network. Repair is per stage: a refused answer is asked again
 * with the reasons (at most {@link MAX_STAGE_REPAIRS} times), and an entity the
 * validator refuses sends ONLY the blamed stage back, at most that many rounds.
 *
 * The result always carries the per-call trace: what was offered, what the
 * model said, whether it was accepted, rejected, or accepted after a repair.
 */
import type { AiActionStep } from '../../../capabilities/ai-actions.cap.js'
import { buildRepairPrompt } from '../draft-prompt.js'
import { parseJsonReply } from '../draft-json.js'
import type { DraftValidation, JsonSchema } from '../draft-types.js'

/** Every call: no reasoning, near-greedy sampling, a small budget. */
export const STAGE_SAMPLING = {
  temperature: 0.1,
  reasoningEffort: 'off',
  maxTokens: 320,
} as const

export const MAX_STAGE_REPAIRS = 2

/**
 * The trace issue of a reply with no text. Its own reason, apart from a schema
 * or JSON failure: a reasoning model that spends its whole budget thinking
 * returns nothing (`truncated`), and the benchmark must say so.
 */
export const EMPTY_REPLY_ISSUE = 'the model returned an empty reply'
export const TRUNCATED_REPLY_ISSUE = `${EMPTY_REPLY_ISSUE} (cut off at the token limit)`
const ANSWER_TRACE_CHARS = 400

export interface StageGenerateRequest {
  readonly system: string
  readonly prompt: string
  readonly jsonSchema: JsonSchema
  readonly temperature: number
  readonly reasoningEffort: 'off'
  readonly maxTokens: number
}

export type StageGenerateOutcome =
  | {
      readonly ok: true
      readonly text: string
      /** The backend stopped at the token limit. */
      readonly truncated?: boolean
    }
  | { readonly ok: false; readonly message: string }

/** `generate(prompt, jsonSchema)`, with the sampling the runner fixes. Never throws on a model refusal. */
export type StageGenerate = (request: StageGenerateRequest) => Promise<StageGenerateOutcome>

export interface StagePrompt {
  readonly system: string
  readonly user: string
  readonly schema: JsonSchema
  /** The choices on offer, as one short line for the trace. */
  readonly offered: string
  readonly maxTokens?: number
}

export type StageAccept<S> =
  | { readonly ok: true; readonly state: S }
  | { readonly ok: false; readonly issues: readonly string[] }

export interface StageDef<S> {
  readonly id: string
  /** A stage that does not apply to this state is skipped without a call. */
  readonly applies?: (state: S) => boolean
  readonly prompt: (state: S) => StagePrompt
  /** Judge the parsed answer against what was offered; the next state, or what was wrong. */
  readonly accept: (answer: unknown, state: S) => StageAccept<S>
}

export interface StagedPlan<S> {
  readonly initial: S
  readonly stages: readonly StageDef<S>[]
  /** The entity input, built in code from the filled slots. */
  readonly assemble: (state: S) => unknown
  /** The real schema and site checks. */
  readonly validate: (entity: unknown) => DraftValidation
  /** Which stage an issue of the assembled entity belongs to; `undefined` when none can be named. */
  readonly blame: (issue: string, state: S) => string | undefined
}

export interface StagedResult {
  readonly draft: unknown
  readonly valid: boolean
  readonly issues: readonly string[]
  readonly steps: readonly AiActionStep[]
}

interface Ask<S> {
  readonly accepted: StageAccept<S>
}

function cut(text: string): string {
  return text.length <= ANSWER_TRACE_CHARS ? text : `${text.slice(0, ANSWER_TRACE_CHARS)}…`
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function callModel(
  generate: StageGenerate,
  request: StageGenerateRequest,
): Promise<StageGenerateOutcome> {
  try {
    return await generate(request)
  } catch (error: unknown) {
    return { ok: false, message: errorMessage(error) }
  }
}

/** One model call for one stage, with the trace row it produces. */
async function askStage<S>(
  stage: StageDef<S>,
  state: S,
  generate: StageGenerate,
  steps: AiActionStep[],
  attempt: number,
  issues: readonly string[],
): Promise<Ask<S>> {
  const prompt = stage.prompt(state)
  const user = issues.length === 0 ? prompt.user : `${prompt.user}\n\n${buildRepairPrompt(issues)}`
  const reply = await callModel(generate, {
    system: prompt.system,
    prompt: user,
    jsonSchema: prompt.schema,
    temperature: STAGE_SAMPLING.temperature,
    reasoningEffort: STAGE_SAMPLING.reasoningEffort,
    maxTokens: prompt.maxTokens ?? STAGE_SAMPLING.maxTokens,
  })
  const accepted = ((): StageAccept<S> => {
    if (!reply.ok) return { ok: false, issues: [`the model call failed: ${reply.message}`] }
    if (reply.text.trim() === '') {
      return {
        ok: false,
        issues: [reply.truncated === true ? TRUNCATED_REPLY_ISSUE : EMPTY_REPLY_ISSUE],
      }
    }
    const parsed = parseJsonReply(reply.text)
    if (!parsed.ok) return { ok: false, issues: [parsed.issue] }
    return stage.accept(parsed.value, state)
  })()
  steps.push({
    stage: stage.id,
    attempt,
    offered: prompt.offered,
    answer: cut(reply.ok ? reply.text : ''),
    outcome: !accepted.ok ? 'rejected' : attempt > 0 ? 'repaired' : 'accepted',
    issues: accepted.ok ? [] : [...accepted.issues],
  })
  return { accepted }
}

/** Fill one stage, repairing it up to {@link MAX_STAGE_REPAIRS} times. */
async function fillStage<S>(
  stage: StageDef<S>,
  state: S,
  generate: StageGenerate,
  steps: AiActionStep[],
): Promise<StageAccept<S>> {
  let issues: readonly string[] = []
  for (let attempt = 0; attempt <= MAX_STAGE_REPAIRS; attempt += 1) {
    const { accepted } = await askStage(stage, state, generate, steps, attempt, issues)
    if (accepted.ok) return accepted
    issues = accepted.issues
  }
  return { ok: false, issues }
}

function blamedStage<S>(
  plan: StagedPlan<S>,
  issues: readonly string[],
  state: S,
): string | undefined {
  const named = new Set(issues.flatMap((i) => plan.blame(i, state) ?? []))
  return plan.stages.find((s) => named.has(s.id))?.id
}

export async function runStagedDraft<S>(
  plan: StagedPlan<S>,
  generate: StageGenerate,
): Promise<StagedResult> {
  const steps: AiActionStep[] = []
  let state = plan.initial

  for (const stage of plan.stages) {
    if (stage.applies !== undefined && !stage.applies(state)) continue
    const filled = await fillStage(stage, state, generate, steps)
    if (!filled.ok) {
      return {
        draft: null,
        valid: false,
        issues: filled.issues.map((i) => `${stage.id}: ${i}`),
        steps,
      }
    }
    state = filled.state
  }

  let entity = plan.assemble(state)
  let verdict = plan.validate(entity)
  for (let round = 1; !verdict.ok && round <= MAX_STAGE_REPAIRS; round += 1) {
    const stageId = blamedStage(plan, verdict.issues, state)
    const stage = plan.stages.find((s) => s.id === stageId)
    if (stage === undefined) break
    const { accepted } = await askStage(stage, state, generate, steps, round, verdict.issues)
    if (accepted.ok) {
      state = accepted.state
      entity = plan.assemble(state)
      verdict = plan.validate(entity)
    }
  }

  return verdict.ok
    ? { draft: verdict.draft, valid: true, issues: [], steps }
    : { draft: entity, valid: false, issues: verdict.issues, steps }
}
