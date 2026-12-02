import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * ai-actions — the registry of "describe it, get a draft" actions (#375, #747).
 *
 * Each addon that owns an entity kind registers the actions it can draft (the
 * core-blocks owner: automations; the notification-center owner: rules). The
 * mount is a collection, like `action-source`: `listActions` returns an array,
 * so the generated mount concat-fans it across every provider, and `runAction`
 * routes to ONE provider by the required `addonId` of its input (the one each
 * descriptor carries); the router strips it before the provider is called.
 *
 * An action never saves anything. It returns a DRAFT of the entity the editor
 * that already saves that kind opens prefilled; the operator saves it there.
 *
 * Availability is derived from the LLM profiles (D315): an unanswered profile
 * query is `unknown`, never `unavailable`.
 */

/** The entity a draft becomes. Additive: the other kinds join as their actions land. */
export const AiActionEntityKindSchema = z.enum(['automation', 'notification-rule'])
export type AiActionEntityKind = z.infer<typeof AiActionEntityKindSchema>

/** Why an action cannot run now. Only ever stated from a query that ANSWERED. */
export const AiActionUnavailableReasonSchema = z.enum([
  /** No LLM profile exists at all. */
  'no-llm-profile',
  /** Profiles exist but none is enabled with a model chosen. */
  'no-usable-profile',
  /** The action needs a vision model and no usable profile has one. */
  'no-vision-profile',
])
export type AiActionUnavailableReason = z.infer<typeof AiActionUnavailableReasonSchema>

export const AiActionAvailabilitySchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('available') }),
  z.object({ state: z.literal('unavailable'), reason: AiActionUnavailableReasonSchema }),
  /** The profile query did not answer: not-yet-known must never look like not-configured. */
  z.object({ state: z.literal('unknown') }),
])
export type AiActionAvailability = z.infer<typeof AiActionAvailabilitySchema>

export const AiActionDescriptorSchema = z.object({
  /** Stable id local to the provider (`automation.draft`). */
  id: z.string().min(1),
  /** The provider's addon id; pass it back on `runAction` to reach this provider. */
  addonId: z.string().min(1),
  /** English words; the catalog key is `aiActions.<id>.name` / `.description`. */
  name: z.string().min(1),
  description: z.string().min(1),
  /** Admin-ui route prefixes this action belongs to, so a page can rank its own first. */
  appliesTo: z.array(z.string().min(1)),
  requires: z.object({ llm: z.enum(['text', 'vision']) }),
  /** What the operator supplies. `description` is the only kind for now. */
  inputKind: z.enum(['description']),
  output: z.object({
    entityKind: AiActionEntityKindSchema,
    /** The editor that opens the draft, unsaved. */
    editorRoute: z.string().min(1),
  }),
  availability: AiActionAvailabilitySchema,
})
export type AiActionDescriptor = z.infer<typeof AiActionDescriptorSchema>

export const AI_ACTION_DESCRIPTION_MAX_CHARS = 2000

export const AiActionInputSchema = z.object({
  description: z.string().min(1).max(AI_ACTION_DESCRIPTION_MAX_CHARS),
  /** Where the operator is asking from (a route), as a hint; never trusted for access. */
  context: z.object({ route: z.string().min(1).optional() }).optional(),
})
export type AiActionInput = z.infer<typeof AiActionInputSchema>

/** One model call of the staged run, for the UI trace and the eval. */
export const AiActionStepSchema = z.object({
  stage: z.string().min(1),
  /** 0 = the first ask of the stage, 1..2 = a repair round. */
  attempt: z.number().int().min(0),
  /** The choices the code offered (a short rendering of the enum). */
  offered: z.string(),
  /** What the model answered, cut for the wire. */
  answer: z.string(),
  outcome: z.enum(['accepted', 'rejected', 'repaired']),
  issues: z.array(z.string()),
})
export type AiActionStep = z.infer<typeof AiActionStepSchema>

export const AiActionResultSchema = z.object({
  /** The entity input of the kind, or `null` when no stage could produce one. Never saved. */
  draft: z.unknown(),
  valid: z.boolean(),
  issues: z.array(z.string()),
  steps: z.array(AiActionStepSchema),
})
export type AiActionResult = z.infer<typeof AiActionResultSchema>

export const aiActionsCapability = {
  name: 'ai-actions',
  scope: 'system',
  mode: 'collection',
  methods: {
    /** List the AI draft actions the providers offer, each with its availability. */
    listActions: method(z.object({}), z.array(AiActionDescriptorSchema), { auth: 'admin' }),
    /** Run one action on a description and return a draft of the entity. Saves nothing. */
    runAction: method(
      z.object({
        /** The owner of `actionId`: the `addonId` its descriptor carries. The collection router sends the call to THAT provider, never to the first of the fan-out. */
        addonId: z.string().min(1),
        actionId: z.string().min(1),
        input: AiActionInputSchema,
        /** An LLM profile to use instead of the consumer's default. */
        profileId: z.string().min(1).optional(),
      }),
      AiActionResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.UI_PLUMBING },
} as const satisfies CapabilityDefinition

export type IAiActionsProvider = InferProvider<typeof aiActionsCapability>
