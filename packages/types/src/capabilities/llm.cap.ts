/**
 * `llm` — consumer-facing LLM surface (spec §1-§3). Collection-mode: array
 * methods concat-fan across providers; single-row methods route to ONE
 * provider by the `addonId` in the call input (the notification-output
 * posture, notification-output.cap.ts:215-250). Provided by `addon-ai`
 * (hub-placed); the cap stays open for future providers.
 *
 * Profiles are ROWS (data), not addons: one row = one usable model endpoint.
 * A row is common fields plus `providerConfig`, which the provider owning the
 * row's kind declares (`connectionSchema`) and validates. The kind is an open
 * id declared by that provider (D893). A `password` field of the provider's
 * schema is a secret — providers REDACT it on read and merge on write; a
 * stored key NEVER round-trips to a client.
 */
import { z } from 'zod'
import { AccountQuotaSchema, AccountQuotaStateSchema } from './account-quota.js'
import {
  AiAbilityStateSchema,
  AiAbilityTestSchema,
  AiProfileAbilitySchema,
} from './ai-abilities.js'
import { AI_CAP_TRANSPORT_TIMEOUT_MS } from './ai-cap-timeouts.js'
import type { ConfigUISchema } from '../interfaces/config-ui.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import {
  AppleFmAvailabilitySchema,
  LlmNodeModelSchema,
  LlmRuntimeDiskUsageSchema,
  LlmRuntimeStatusSchema,
  ManagedModelRefSchema,
} from './llm-runtime.cap.js'
import {
  LlmGenerateBaseInputSchema,
  LlmGenerateResultSchema,
  LlmImageSchema,
  LlmRetryPolicySchema,
} from './llm-shared.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

/**
 * A profile kind is an OPEN id, declared by the provider that serves it
 * (`integration-instances.describe().kinds`). The cap names no kind: a new provider ships a new kind
 * without a framework change. Lower-case, digits and dashes, so it stays safe
 * as a URL segment, a record field and a CSS hook.
 */
export const LLM_PROFILE_KIND_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
export const LlmProfileKindSchema = z
  .string()
  .regex(LLM_PROFILE_KIND_PATTERN, 'a kind id is lower-case letters, digits and dashes')
export type LlmProfileKind = z.infer<typeof LlmProfileKindSchema>

/** What a model (or, by default, every model of a kind) can do. */
export const LlmModelFeaturesSchema = z.object({
  vision: z.boolean(),
  tools: z.boolean(),
  streaming: z.boolean(),
  /** Whether the model thinks before it answers. `null` = the endpoint does not
   *  say; an editor then still offers the switch (unknown is not "no"). */
  reasoning: z.boolean().nullable().optional(),
})
export type LlmModelFeatures = z.infer<typeof LlmModelFeaturesSchema>

/** How hard a model thinks before it answers; `off` switches thinking off where the wire can. */
export const LlmReasoningEffortSchema = z.enum(['off', 'low', 'medium', 'high'])

/**
 * What a profile on this model starts with. Applied to a profile field only while that field is
 * unset, so an operator's own value is never overwritten. A reasoning model on a local server
 * defaults to `off` and a `maxTokens` that leaves room for the answer: a thinking model can spend
 * the whole completion on reasoning and return an empty reply.
 */
export const LlmModelDefaultsSchema = z.object({
  maxTokens: z.number().int().positive().optional(),
  contextLength: z.number().int().positive().optional(),
  reasoningEffort: LlmReasoningEffortSchema.optional(),
  /** Whether the built-in table says the model looks at pictures: the `table` origin of `pictures`. */
  supportsVision: z.boolean().optional(),
  toolsEnabled: z.boolean().optional(),
})
export type LlmModelDefaults = z.infer<typeof LlmModelDefaultsSchema>

/** One model a provider offers. `features` overrides the kind's defaults, per field. */
export const LlmModelInfoSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  contextLength: z.number().int().positive().optional(),
  features: LlmModelFeaturesSchema.partial().optional(),
  /** The starting values of a profile on this model (see {@link LlmModelDefaultsSchema}). */
  defaults: LlmModelDefaultsSchema.optional(),
})
export type LlmModelInfo = z.infer<typeof LlmModelInfoSchema>

/**
 * The provider-specific part of a profile, validated by the provider that owns
 * the kind (saving an instance refuses what it does not accept). A field its
 * `connectionSchema` declares `type: 'password'` is a secret: it is held in the
 * keychain, never in the row, and reads back as the redaction marker.
 */
export const LlmProviderConfigSchema = z.record(z.string(), z.unknown())
export type LlmProviderConfig = z.infer<typeof LlmProviderConfigSchema>

export const LlmProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The provider-declared kind (`LlmProfileKindDescriptor.kind`). */
  kind: LlmProfileKindSchema,
  /** Stamped by the provider — keeps the fanned catalog routable. */
  addonId: z.string(),
  enabled: z.boolean(),
  /** Vendor model id, or the managed runtime's loaded model. */
  model: z.string(),
  /**
   * What the model can do, each with who says so. One with no entry is off. A call with a picture
   * against a profile without `pictures` on is REFUSED, never degraded to text — that shipped once
   * and produced a confident answer to a question about a picture nobody sent.
   */
  abilities: z.array(AiAbilityStateSchema).default([]),

  // ── sampling ────────────────────────────────────────────────────────
  temperature: z.number().min(0).max(2).optional(),
  /** Nucleus sampling. Every wire we speak has it. */
  topP: z.number().min(0).max(1).optional(),
  /** Top-k sampling. Carried only by the wires that have it — a kind offers the
   *  field in its editor only when its descriptor lists it in `profileFields`. */
  topK: z.number().int().positive().optional(),
  maxTokens: z.number().int().positive().optional(),
  /** How hard the model "thinks" before it answers. Omitted = the model's own
   *  default. `off` matters for structured output: a thinking model can spend
   *  the whole completion on reasoning and return an empty `content`. Carried
   *  only by the wires that have it — a kind offers the field in its editor
   *  only when its descriptor lists it in `profileFields`. */
  reasoningEffort: z.enum(['off', 'low', 'medium', 'high']).optional(),
  /** Prompt context window. Advisory for cloud kinds (they enforce their own). */
  contextLength: z.number().int().positive().optional(),
  /** Default system prompt. A caller's `system` REPLACES it (never appends —
   *  two system prompts fighting is worse than either alone). */
  systemPrompt: z.string().optional(),

  // ── the four bounds (LlmTimeoutDefaults) ────────────────────────────
  /** Total generation bound — the only one a unary call has. */
  timeoutMs: z.number().int().positive().default(60_000),
  /** The TCP handshake only — "is the port even open". NOT the wait for
   *  response headers: on the LM Studio / llama-server wire those are written
   *  once the model has finished loading, so they belong to the bound below. */
  connectTimeoutMs: z.number().int().positive().default(10_000),
  /** Accepted, but no output yet — response headers included, because a cold
   *  GPU load is exactly what happens before them. */
  firstTokenTimeoutMs: z.number().int().positive().default(120_000),
  /** Output started then stopped. */
  idleTimeoutMs: z.number().int().positive().default(60_000),

  // ── policy ──────────────────────────────────────────────────────────
  /** Profile-level default. The per-consumer table and a per-call override
   *  both beat it — see `resolveRetryPolicy`. */
  retry: LlmRetryPolicySchema.default({ enabled: false, maxAttempts: 1 }),
  /** Whether this profile may use tools. The tool-call plumbing rides the
   *  library; the REGISTRY of callable tools is ours and is empty in v1, so a
   *  `true` here buys the wiring, not behaviour, until tools are registered. */
  toolsEnabled: z.boolean().default(false),

  /** Everything the kind's provider owns (endpoint, key, node, runtime…). */
  providerConfig: LlmProviderConfigSchema.default({}),
  /** The provider record (account or machine) this profile was composed from. */
  providerId: z.string().optional(),
  /** The provider's catalog type (`anthropic`, `lmstudio`...); `kind` is its wire. */
  providerType: z.string().optional(),
})
export type LlmProfile = z.infer<typeof LlmProfileSchema>

/**
 * The common profile fields a kind's editor offers. The editor owns how each
 * one is drawn; the provider says which of them mean something on its wire.
 */
export const LlmProfileFieldSchema = z.enum([
  'temperature',
  'topP',
  'topK',
  'maxTokens',
  'reasoningEffort',
  'contextLength',
  'systemPrompt',
  'timeoutMs',
  'connectTimeoutMs',
  'firstTokenTimeoutMs',
  'idleTimeoutMs',
  'retry',
  'toolsEnabled',
])
export type LlmProfileField = z.infer<typeof LlmProfileFieldSchema>

/**
 * A provider-drawn part of the editor, by a generic widget id the admin UI
 * registers (`ai/apple-node`). `placement: 'model'` replaces the generic model
 * picker: that widget owns the model choice.
 */
export const LlmProviderWidgetSchema = z.object({
  id: z.string(),
  placement: z.enum(['connection', 'model']),
  /** `providerConfig` keys this widget must fill before the profile can be saved. */
  requires: z.array(z.string()).optional(),
})
export type LlmProviderWidget = z.infer<typeof LlmProviderWidgetSchema>

/** ConfigUISchema tree passed through unvalidated on the wire; typed so the router's inferred
 *  output carries `ConfigUISchema` (the integration-instances `z.custom` precedent). */
const ConfigSchemaPassthrough = z.custom<ConfigUISchema>()

export const LlmProfileKindDescriptorSchema = z.object({
  kind: LlmProfileKindSchema,
  label: z.string(),
  /** A generic icon name (`cloud`, `plug`, `cpu`) — never a glyph or a logo. */
  icon: z.string(),
  /** Stamped by each provider so the concat-fanned catalog stays routable. */
  addonId: z.string(),
  /** The provider's own fields (`providerConfig`); `password` fields are keychain-held. */
  connectionSchema: ConfigSchemaPassthrough,
  /** Provider fields that belong under "Advanced" (extra headers, runtime tuning). */
  advancedSchema: ConfigSchemaPassthrough.optional(),
  /** The kind's defaults; a model from `listModels` may override any of them. */
  features: LlmModelFeaturesSchema,
  /** `false` = the provider reads `pictures` from what a node reports; nobody declares it. */
  visionEditable: z.boolean(),
  /** Where the model list comes from: `listModels`, `staticModels`, or nowhere. */
  modelCatalog: z.enum(['fetch', 'static', 'none']),
  staticModels: z.array(LlmModelInfoSchema).optional(),
  /** The common fields that mean something on this kind's wire. */
  profileFields: z.array(LlmProfileFieldSchema),
  providerWidgets: z.array(LlmProviderWidgetSchema).optional(),
})
export type LlmProfileKindDescriptor = z.infer<typeof LlmProfileKindDescriptorSchema>

/**
 * `listModels` input: the models of a SAVED provider (`providerId`) or of an unsaved draft
 * (`providerType` + `connection`, the editor's form). With `providerId` too, a secret the draft
 * leaves untouched (absent or the redaction marker) is resolved server-side from the stored
 * provider; the browser never receives it.
 */
export const LlmListModelsInputSchema = z.object({
  addonId: z.string(),
  providerId: z.string().optional(),
  providerType: z.string().optional(),
  connection: LlmProviderConfigSchema.optional(),
})
export type LlmListModelsInput = z.infer<typeof LlmListModelsInputSchema>

export const LlmListModelsErrorCodeSchema = z.enum([
  /** The endpoint refused the credentials (401/403). */
  'auth',
  /** Unreachable, timed out, or answered something that is not a model list. */
  'network',
  /** This kind has no model list to fetch. */
  'unsupported',
  /** The draft is not a connection this kind accepts (missing base URL, unknown kind…). */
  'invalid',
])
export type LlmListModelsErrorCode = z.infer<typeof LlmListModelsErrorCodeSchema>

/** A RESULT, never a throw: "wrong key" is an answer the editor renders inline. */
export const LlmListModelsResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    models: z.array(LlmModelInfoSchema),
    /** `live` = the endpoint's own list; `catalog` = the built-in fallback list. */
    source: z.enum(['live', 'catalog']).optional(),
  }),
  z.object({
    ok: z.literal(false),
    code: LlmListModelsErrorCodeSchema,
    message: z.string(),
  }),
])
export type LlmListModelsResult = z.infer<typeof LlmListModelsResultSchema>

/** What a provider type speaks. `node` = hosted by a node of this cluster, no HTTP wire. */
export const LlmProviderWireSchema = z.enum(['openai', 'anthropic', 'google', 'node'])
export type LlmProviderWire = z.infer<typeof LlmProviderWireSchema>

/**
 * One provider type of the built-in catalog: how to draw its form, where its icon is, what its
 * endpoint defaults to and which models it is known to offer when the endpoint cannot list them.
 */
export const LlmProviderCatalogEntrySchema = z.object({
  type: LlmProfileKindSchema,
  label: z.string(),
  /** Absolute path on the hub serving the brand (or neutral) mark; it draws with `currentColor`. */
  iconUrl: z.string(),
  wire: LlmProviderWireSchema,
  /** The profile kind (the wire's client) a profile on this provider has. */
  kind: LlmProfileKindSchema,
  /** `true` = an account with a vendor; `false` = a machine the operator runs. */
  cloud: z.boolean(),
  defaultBaseUrl: z.string().optional(),
  baseUrlEditable: z.boolean(),
  keyRequired: z.boolean(),
  nodeHosted: z.boolean(),
  /** The provider's own fields (`name` is always asked); `password` fields are keychain-held. */
  connectionSchema: ConfigSchemaPassthrough,
  advancedSchema: ConfigSchemaPassthrough.optional(),
  features: LlmModelFeaturesSchema,
  visionEditable: z.boolean(),
  modelCatalog: z.enum(['fetch', 'static', 'none']),
  /** The common profile fields that mean something on this wire. */
  profileFields: z.array(LlmProfileFieldSchema),
  providerWidgets: z.array(LlmProviderWidgetSchema).optional(),
  /** Known models with their per-model defaults; what `listModels` answers when it cannot ask. */
  fallbackModels: z.array(LlmModelInfoSchema),
})
export type LlmProviderCatalogEntry = z.infer<typeof LlmProviderCatalogEntrySchema>

/**
 * A provider as a client sees it: an account or a machine. No secret travels: `hasKey` says whether
 * a key is stored, an extra header carries its name and the redaction marker for its value, and
 * `keyLocked` carries why the keychain cannot serve a stored secret (key or header) right now.
 */
export const LlmProviderSchema = z.object({
  id: z.string(),
  addonId: z.string(),
  providerType: LlmProfileKindSchema,
  name: z.string(),
  /** `baseUrl`, `nodeId`, runtime tuning, and `extraHeaders` with every value redacted. */
  providerConfig: LlmProviderConfigSchema,
  hasKey: z.boolean(),
  keyLocked: z.string().optional(),
  /**
   * It has an account online: a vendor's service, an address outside the house, or a server at home
   * that a profile uses for a model it only forwards.
   */
  online: z.boolean(),
  /**
   * The provider may use what it is sent for ends of its own, by an administrator's word. People are
   * shown it, and are asked again when it changes. Always `false` when it is not `online`.
   */
  usesYourData: z.boolean(),
  /** What an administrator declared of the account; `null` = nothing, and always when it is not `online`. */
  quota: AccountQuotaSchema.nullable(),
  /**
   * What the account used and whether it rests. `null` = nothing to count (not `online`), or the count
   * cannot be read now, which is never "nothing used".
   */
  quotaState: AccountQuotaStateSchema.nullable(),
})
export type LlmProvider = z.infer<typeof LlmProviderSchema>

/**
 * Create or edit a provider. Without `id` one is minted. The secret field (`apiKey`) of
 * `providerConfig` follows the usual rule: absent, empty or the redaction marker keeps the stored
 * key, `{ $secretClear: true }` clears it, any other string replaces it. The value of each
 * `extraHeaders` row follows the same rule, matched by header name: a header left out of the list is
 * removed with its value, and a new or renamed one needs a value. The provider type of a saved
 * provider never changes.
 */
export const LlmSaveProviderInputSchema = z.object({
  addonId: z.string(),
  id: z.string().optional(),
  providerType: LlmProfileKindSchema,
  name: z.string().min(1),
  providerConfig: LlmProviderConfigSchema.default({}),
  /** Absent keeps what is stored. Refused as `true` for one that is not `online`. */
  usesYourData: z.boolean().optional(),
  /** Absent keeps what is stored, `null` clears it. Refused for one that is not `online`. */
  quota: AccountQuotaSchema.nullable().optional(),
})
export type LlmSaveProviderInput = z.infer<typeof LlmSaveProviderInputSchema>

export const LlmDefaultSelectorSchema = z.union([
  z.object({ consumer: z.string() }),
  z.object({ purpose: z.enum(['text', 'vision']) }),
])
export type LlmDefaultSelector = z.infer<typeof LlmDefaultSelectorSchema>

export const LlmDefaultSchema = z.object({
  selector: LlmDefaultSelectorSchema,
  profileId: z.string(),
})
export type LlmDefault = z.infer<typeof LlmDefaultSchema>

/**
 * Why a stored default answers nobody: its profile is gone, switched off, runs on no provider the
 * hub has, names no model, or cannot read the images its purpose is for.
 */
export const LlmDefaultProblemSchema = z.enum([
  'missing',
  'disabled',
  'not-served',
  'no-model',
  'no-vision',
])
export type LlmDefaultProblem = z.infer<typeof LlmDefaultProblemSchema>

/** A default as `getDefaults` answers it. No `problem` = its profile answers. */
export const LlmDefaultStatusSchema = LlmDefaultSchema.extend({
  problem: LlmDefaultProblemSchema.optional(),
})
export type LlmDefaultStatus = z.infer<typeof LlmDefaultStatusSchema>

/** Server-side rollup row — getUsage never dumps raw call rows (spec §6). */
export const LlmUsageRollupSchema = z.object({
  day: z.string(), // YYYY-MM-DD (UTC)
  consumer: z.string(),
  profileId: z.string(),
  calls: z.number(),
  okCalls: z.number(),
  errorCalls: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  avgLatencyMs: z.number(),
})
export type LlmUsageRollup = z.infer<typeof LlmUsageRollupSchema>

/** LLM-facing view over the reused ModelCatalogEntry mechanism (spec §4.2). */
export const ManagedModelCatalogEntrySchema = z.object({
  id: z.string(),
  label: z.string(),
  family: z.string(),
  purpose: z.enum(['text', 'vision']),
  url: z.string(),
  sha256: z.string(),
  sizeBytes: z.number(),
  quantization: z.string(), // 'Q4_K_M', …
  /** Load-time guidance shown in the picker. */
  minRamBytes: z.number(),
  contextSizeDefault: z.number().int(),
  /** Vision models: companion projector file. */
  mmprojUrl: z.string().optional(),
})
export type ManagedModelCatalogEntry = z.infer<typeof ManagedModelCatalogEntrySchema>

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

export const LlmRuntimeNodeSchema = z.object({
  nodeId: z.string(),
  reachable: z.boolean(),
  status: LlmRuntimeStatusSchema.optional(),
  disk: LlmRuntimeDiskUsageSchema.optional(),
  error: z.string().optional(),
  /** Absent = the node did not answer the question (render as unknown). */
  apple: AppleFmAvailabilitySchema.optional(),
})
export type LlmRuntimeNode = z.infer<typeof LlmRuntimeNodeSchema>

const GenerateVisionInputSchema = LlmGenerateBaseInputSchema.extend({
  images: z.array(LlmImageSchema).min(1),
})
/** `test-needed`: a declared ability, or one whose test failed, is switched on only by a test. */
export const LlmDeclareAbilityResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved'), state: AiAbilityStateSchema }),
  z.object({
    status: z.literal('refused'),
    reason: z.enum(['test-needed', 'profile-missing', 'node-reports-it']),
  }),
])
export type LlmDeclareAbilityResult = z.infer<typeof LlmDeclareAbilityResultSchema>

/**
 * A refusal says nothing of the model and leaves the ability as it was. `confirm-needed`: the model
 * is online and the administrator did not say that this test may ask it. `busy`: a test of this
 * model is running, or its account takes no more requests now. From `unreachable` on the model was
 * asked and gave no answer to judge: `model-refused` in its own words, `not-supported` = its service
 * turned the question away as it stood, `no-answer` = nothing, or cut before it came to the point.
 */
export const LlmRunAbilityTestResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('done'),
    test: AiAbilityTestSchema,
    state: AiAbilityStateSchema,
  }),
  z.object({
    status: z.literal('refused'),
    reason: z.enum([
      'confirm-needed',
      'profile-missing',
      'busy',
      'secret-unavailable',
      'model-changed',
      'node-reports-it',
      'unreachable',
      'timeout',
      'model-refused',
      'not-supported',
      'no-answer',
      'error',
    ]),
  }),
])
export type LlmRunAbilityTestResult = z.infer<typeof LlmRunAbilityTestResultSchema>

const ProfileRefInputSchema = z.object({
  addonId: z.string(),
  profileId: z.string(),
})

export const llmCapability = {
  name: 'llm',
  scope: 'system',
  mode: 'collection',
  internal: false,
  providerKind: 'ai',
  /** `nodeId` inputs below are DATA (the hub provider pins itself), never routing. */
  nodeIdMode: 'data',
  methods: {
    /** Run a text generation on a language model profile and return the result. */
    generate: method(LlmGenerateBaseInputSchema, LlmGenerateResultSchema, {
      kind: 'mutation',
      timeoutMs: AI_CAP_TRANSPORT_TIMEOUT_MS,
    }),
    /** Run a generation that includes images on a vision-capable model profile. */
    generateVision: method(GenerateVisionInputSchema, LlmGenerateResultSchema, {
      kind: 'mutation',
      timeoutMs: AI_CAP_TRANSPORT_TIMEOUT_MS,
    }),
    /**
     * Stop a generation started with a `requestId`.
     *
     * Idempotent and always successful: cancelling an id that already finished,
     * never existed, or was cancelled a moment ago is a no-op. A caller that has
     * given up must never have to handle an error from giving up.
     */
    cancel: method(
      // `addonId` optional for the same reason `generate` has it optional: the
      // caller knows the id it minted, not which provider picked it up.
      z.object({ addonId: z.string().optional(), requestId: z.string() }),
      z.void(),
      { kind: 'mutation' },
    ),
    // NOTE: embedText is OUT of v1 (operator decision #6).
    // Profiles are `integration-instances` of the `ai` provider (functionCap `llm`): the cap keeps
    // no profile CRUD, no kind list and no connection test.
    /**
     * The models a kind offers, for a SAVED profile or an unsaved draft
     * (`connection`). A mutation, not a query: a draft may carry a key, and a
     * query's input travels in the URL. Admin: it dials whatever endpoint the
     * draft names and may resolve a stored key to do it. The answer never
     * carries a secret — failures are a typed result, never a throw.
     */
    listModels: method(LlmListModelsInputSchema, LlmListModelsResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** The built-in provider types: forms, icons, default endpoints and known models. */
    listProviderCatalog: method(z.object({}), z.array(LlmProviderCatalogEntrySchema)),
    /** The saved providers (accounts and machines); no key is ever returned. */
    listProviders: method(z.object({}), z.array(LlmProviderSchema)),
    /** Create or edit a provider; answers it without its key. */
    saveProvider: method(LlmSaveProviderInputSchema, LlmProviderSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Delete a provider that no profile uses. A provider with profiles is refused, naming them. */
    deleteProvider: method(z.object({ addonId: z.string(), id: z.string() }), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),
    /**
     * Test the connection of a saved provider by listing its models. A RESULT, never a throw:
     * a wrong key is an answer the editor renders inline.
     */
    testProvider: method(
      z.object({ addonId: z.string(), providerId: z.string() }),
      LlmListModelsResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** The default model profile chosen for each LLM use, with the reason when it cannot answer. */
    getDefaults: method(z.object({}), z.array(LlmDefaultStatusSchema)),
    /**
     * Choose the default model profile for one LLM use, or clear it with null. A profile that is
     * missing, switched off or not served is refused.
     */
    setDefault: method(
      z.object({
        selector: LlmDefaultSelectorSchema,
        profileId: z.string().nullable(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Say that a profile's model has an ability, or switch one on or off. One that is only declared
     * stays off until its test passes.
     */
    declareAbility: method(
      z.object({
        addonId: z.string(),
        profileId: z.string(),
        ability: AiProfileAbilitySchema,
        on: z.boolean(),
      }),
      LlmDeclareAbilityResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Ask a profile's model a fixed question about a fixture and keep whether it answered right: a
     * pass proves the ability and switches it on, a failure switches it off. Nothing of the home is
     * sent and no function runs. A model online is asked only with `confirmOnline`.
     */
    runAbilityTest: method(
      z.object({
        addonId: z.string(),
        profileId: z.string(),
        ability: AiProfileAbilitySchema,
        confirmOnline: z.boolean().optional(),
      }),
      LlmRunAbilityTestResultSchema,
      { kind: 'mutation', auth: 'admin', timeoutMs: AI_CAP_TRANSPORT_TIMEOUT_MS },
    ),
    /** Token usage rolled up per consumer and profile, optionally within a time window. */
    getUsage: method(
      z.object({
        since: z.number().optional(),
        until: z.number().optional(),
        consumer: z.string().optional(),
        profileId: z.string().optional(),
      }),
      z.array(LlmUsageRollupSchema),
    ),
    // managed runtime — operator surface (hub provider fans/pins to llm-runtime, spec §4)
    /** List the models that can be installed on a runtime node. */
    listModelCatalog: method(z.object({}), z.array(ManagedModelCatalogEntrySchema)),
    /** List the nodes that can host a local LLM runtime. */
    listRuntimeNodes: method(z.object({}), z.array(LlmRuntimeNodeSchema)),
    /** List the model files installed on one node. */
    listNodeModels: method(z.object({ nodeId: z.string() }), z.array(LlmNodeModelSchema)),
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
    /** Install a catalog model on a node. */
    installModel: method(z.object({ nodeId: z.string(), model: ManagedModelRefSchema }), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Delete an installed model file from a node. */
    deleteModel: method(z.object({ nodeId: z.string(), file: z.string() }), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Whether the local runtime behind a profile is running, and its state. */
    getRuntimeStatus: method(ProfileRefInputSchema, LlmRuntimeStatusSchema),
    /** Start the local runtime behind a profile. */
    startRuntime: method(ProfileRefInputSchema, LlmRuntimeStatusSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Stop the local runtime behind a profile. */
    stopRuntime: method(ProfileRefInputSchema, z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.ML },
} as const satisfies CapabilityDefinition

export type ILlmProvider = InferProvider<typeof llmCapability>
