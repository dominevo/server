/**
 * The `ai-actions` provider, built over injected ports (#375, #747): the owning
 * addon supplies how to read the LLM profiles and how to call `llm.generate`;
 * this module owns the rest — availability, the sampling every stage uses, and
 * the refusal of an action the provider does not own.
 */
import type {
  AiActionDescriptor,
  AiActionResult,
  IAiActionsProvider,
} from '../../../capabilities/ai-actions.cap.js'
import type { LlmGenerateBaseInput, LlmGenerateResult } from '../../../capabilities/llm-shared.js'
import type { IScopedLogger } from '../../../interfaces/logging.js'
import { type AiProfileFacts, aiActionAvailability } from './ai-availability.js'
import type { StageGenerate, StagedResult } from './stage-runner.js'

/** An action's static facts; availability is added at list time. */
export type AiActionDescriptorBase = Omit<AiActionDescriptor, 'availability'>

export interface AiActionRunArgs {
  readonly description: string
  readonly generate: StageGenerate
}

export interface AiActionDefinition {
  readonly descriptor: AiActionDescriptorBase
  /** The `consumer` name every call of this action carries on `llm.generate`. */
  readonly consumer: string
  readonly run: (args: AiActionRunArgs) => Promise<StagedResult>
}

export interface AiActionsPorts {
  /** The LLM profile facts, or `undefined` when the read did not answer. */
  readonly profiles: () => Promise<AiProfileFacts>
  readonly generate: (input: LlmGenerateBaseInput) => Promise<LlmGenerateResult>
}

/** A `StageGenerate` over `llm.generate`: one profile, one consumer, the runner's sampling. */
export function stageGenerateOver(
  generate: AiActionsPorts['generate'],
  consumer: string,
  profileId: string | undefined,
): StageGenerate {
  return async (request) => {
    const result = await generate({
      consumer,
      system: request.system,
      prompt: request.prompt,
      jsonSchema: { ...request.jsonSchema },
      temperature: request.temperature,
      reasoningEffort: request.reasoningEffort,
      maxTokens: request.maxTokens,
      ...(profileId === undefined ? {} : { profileId }),
    })
    return result.ok
      ? { ok: true, text: result.text, truncated: result.truncated }
      : { ok: false, message: `[${result.code}] ${result.message}` }
  }
}

export function buildAiActionsProvider(
  definitions: readonly AiActionDefinition[],
  ports: AiActionsPorts,
  logger: IScopedLogger,
): IAiActionsProvider {
  /** The profile facts, or `undefined` (an `unknown` answer, D315) when the read failed — said in the log, never silent. */
  const readProfiles = async (): Promise<AiProfileFacts> => {
    try {
      return await ports.profiles()
    } catch (error) {
      logger.warn('ai-actions: the LLM profile read failed, availability is unknown', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return undefined
    }
  }
  return {
    listActions: async () => {
      const facts = await readProfiles()
      return definitions.map(
        (d): AiActionDescriptor => ({
          ...d.descriptor,
          availability: aiActionAvailability(facts, d.descriptor.requires.llm),
        }),
      )
    },
    runAction: async ({ actionId, input, profileId }): Promise<AiActionResult> => {
      const definition = definitions.find((d) => d.descriptor.id === actionId)
      if (definition === undefined)
        throw new Error(`ai-actions: no action "${actionId}" on this provider`)
      const facts = await readProfiles()
      const availability = aiActionAvailability(facts, definition.descriptor.requires.llm)
      if (availability.state === 'unavailable') {
        throw new Error(`ai-actions: "${actionId}" is unavailable (${availability.reason})`)
      }
      const result = await definition.run({
        description: input.description,
        generate: stageGenerateOver(ports.generate, definition.consumer, profileId),
      })
      return {
        draft: result.draft,
        valid: result.valid,
        issues: [...result.issues],
        steps: [...result.steps],
      }
    },
  }
}
