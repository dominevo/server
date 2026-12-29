/**
 * `ai-engines` — the engines and models the house runs itself: what can run on which node, what is
 * installed, and starting or stopping it. Apart from `llm`, which only asks a model things: a
 * caller that generates never needs these methods, and an engine that makes no text has no place in
 * a language model capability.
 *
 * Hub only and for administrators. Every method that touches a node goes through that node's
 * `ai-engine-runtime`. The node is `targetNodeId`: a field named `nodeId` is a route pin, which the
 * router takes away and follows, and this capability is only on the hub.
 *
 * Most installs are never asked for here: saving or enabling a profile that runs at home, or using
 * one whose model is missing, starts the download by itself.
 */
import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { AI_CAP_TRANSPORT_TIMEOUT_MS, AI_MODEL_INSTALL_TIMEOUT_MS } from './ai-cap-timeouts.js'
import { AiModelCatalogSchema, AiModelPreparationSchema } from './ai-engine-model.js'
import {
  AiEngineRuntimeDiskUsageSchema,
  AiEngineRuntimeStatusSchema,
  AppleFmAvailabilitySchema,
  LlmNodeModelSchema,
  ManagedModelRefSchema,
} from './ai-engine-runtime.cap.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * The outcome of turning one operator-typed Hugging Face reference into a
 * download plan. A RESULT, never a throw: "this repo has 24 quantizations and
 * I will not pick for you" is a normal answer the UI has to render, not an
 * exception.
 *
 * `candidates` is the whole reason the refusal is usable — every string in it
 * is a tag that resolves when pasted back as `<org>/<repo>:<TAG>`.
 */
export const HfModelResolutionSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** Ready to hand to `installModel` unchanged. */
    model: ManagedModelRefSchema,
    label: z.string(),
    repo: z.string(),
    quantization: z.string(),
    purpose: z.enum(['text', 'vision']),
    totalBytes: z.number(),
    /** mmproj + shards, for the preview: an operator approving 23 GB should
     *  see that 0.9 GB of it is a projector they did not name. */
    extraFilenames: z.array(z.string()),
  }),
  z.object({
    ok: z.literal(false),
    code: z.string(),
    message: z.string(),
    candidates: z.array(z.string()).optional(),
    /** Set when the refusal was only the ceiling: re-calling with
     *  `maxBytes: requiredBytes` is the operator's explicit override. */
    requiredBytes: z.number().optional(),
  }),
])
export type HfModelResolution = z.infer<typeof HfModelResolutionSchema>

export const AiEngineRuntimeNodeSchema = z.object({
  nodeId: z.string(),
  reachable: z.boolean(),
  /** The node runs a version from before it could be asked: it answers after its update. */
  needsUpdate: z.boolean().optional(),
  status: AiEngineRuntimeStatusSchema.optional(),
  disk: AiEngineRuntimeDiskUsageSchema.optional(),
  error: z.string().optional(),
  /** Absent = the node did not answer the question (render as unknown). */
  apple: AppleFmAvailabilitySchema.optional(),
})
export type AiEngineRuntimeNode = z.infer<typeof AiEngineRuntimeNodeSchema>

/** An enabled profile that runs on the model a caller wants to remove. */
export const AiModelUserSchema = z.object({ profileId: z.string(), name: z.string() })
export type AiModelUser = z.infer<typeof AiModelUserSchema>

/**
 * `in-use`: nothing was removed, because enabled profiles run on the model and the caller did not
 * confirm. Removed, it is not fetched again until one of them is saved or used.
 */
export const AiModelDeleteResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('removed') }),
  z.object({ status: z.literal('in-use'), profiles: z.array(AiModelUserSchema) }),
])
export type AiModelDeleteResult = z.infer<typeof AiModelDeleteResultSchema>

const ProfileIdInputSchema = z.object({ profileId: z.string() })

export const aiEnginesCapability = {
  name: 'ai-engines',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /**
     * The built-in models as they apply to one node: whether each build fits there and why not, how
     * fast it was measured to be, and the one recommended for each ability. A node that does not
     * answer is said to be not reachable, without a list.
     */
    listModelCatalog: method(z.object({ targetNodeId: z.string() }), AiModelCatalogSchema, {
      auth: 'admin',
    }),
    /** List the nodes that can run a model of the house, with the state of their engine. */
    listRuntimeNodes: method(z.object({}), z.array(AiEngineRuntimeNodeSchema), { auth: 'admin' }),
    /** List the model files installed on one node. */
    listNodeModels: method(z.object({ targetNodeId: z.string() }), z.array(LlmNodeModelSchema), {
      auth: 'admin',
    }),
    /**
     * One typed Hugging Face reference → a pinned, verified `ManagedModelRef`.
     *
     * Runs on the HUB, not on the target node: resolution needs egress to
     * huggingface.co, and an agent that cannot reach it still installs fine
     * through the model-distributor relay. Nothing is downloaded here — this is
     * a tree read plus a HEAD, so the operator sees the size, the quantization
     * and the mmproj BEFORE approving a multi-GB pull.
     */
    resolveModelRef: method(
      z.object({
        /** `https://huggingface.co/<org>/<repo>/resolve/main/<f>.gguf`,
         *  `<org>/<repo>/<f>.gguf`, `<org>/<repo>` or `<org>/<repo>:<QUANT>`. */
        ref: z.string(),
        /** Explicit ceiling override, in bytes. Absent = the built-in ceiling. */
        maxBytes: z.number().positive().optional(),
      }),
      HfModelResolutionSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Install a model and its engine on a node, and wait for the outcome: a value, never a throw. A
     * download of the same model already running there is joined, not repeated.
     */
    installModel: method(
      z.object({ targetNodeId: z.string(), model: ManagedModelRefSchema }),
      AiModelPreparationSchema,
      { kind: 'mutation', auth: 'admin', timeoutMs: AI_MODEL_INSTALL_TIMEOUT_MS },
    ),
    /**
     * Remove an installed model from a node. When enabled profiles run on it they are named and
     * nothing is removed, unless `confirm` is set.
     */
    deleteModel: method(
      z.object({ targetNodeId: z.string(), file: z.string(), confirm: z.boolean().optional() }),
      AiModelDeleteResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Whether the engine behind a profile is running, and its state. */
    getRuntimeStatus: method(ProfileIdInputSchema, AiEngineRuntimeStatusSchema, { auth: 'admin' }),
    /** Start the engine behind a profile. A missing model is fetched first, in the background. */
    startRuntime: method(ProfileIdInputSchema, AiEngineRuntimeStatusSchema, {
      kind: 'mutation',
      auth: 'admin',
      timeoutMs: AI_CAP_TRANSPORT_TIMEOUT_MS,
    }),
    /** Stop the engine behind a profile. */
    stopRuntime: method(ProfileIdInputSchema, z.void(), { kind: 'mutation', auth: 'admin' }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.ML },
} as const satisfies CapabilityDefinition

export type IAiEnginesProvider = InferProvider<typeof aiEnginesCapability>
