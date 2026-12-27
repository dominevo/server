import { z } from 'zod'
import { AI_CAP_TRANSPORT_TIMEOUT_MS } from './ai-cap-timeouts.js'
import { AiJsonValueSchema, AiSchema } from './ai-assist-schema.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { HomeProposalSchema } from './home-change.cap.js'
import { HomeAnswerSchema } from './home-read.cap.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

/** The `ai.assist` feature id: who holds it may send text to the model the hub serves to people. */
export const AI_ASSIST_FEATURE = 'ai.assist'

/**
 * Where a person's text goes once it reached the hub: a model on the operator's own machines, or an
 * online service behind the hub. Computed by the hub on every call, never stored.
 */
export const AiAssistReachSchema = z.enum(['hub-local', 'hub-cloud'])
export type AiAssistReach = z.infer<typeof AiAssistReachSchema>

/**
 * A BCP 47 style tag: a primary subtag and optional script, region or variant subtags. 35
 * characters is the longest tag the standard asks an implementation to hold; without the cap the
 * subtags repeat without end and a tag becomes a place to put text.
 */
export const AiAssistLanguageSchema = z
  .string()
  .max(35)
  .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
export type AiAssistLanguage = z.infer<typeof AiAssistLanguageSchema>

export const AiAssistLimitsSchema = z.object({
  /** The model's context window when the profile states it; `null` = not stated. */
  contextTokens: z.number().int().positive().nullable(),
  maxInputChars: z.number().int().positive(),
  maxOutputChars: z.number().int().positive(),
  maxBatch: z.number().int().positive(),
})
export type AiAssistLimits = z.infer<typeof AiAssistLimitsSchema>

export const AiAssistCapabilitiesSchema = z.object({
  /** `validated`: the hub checks the answer against the schema and repairs once. */
  structured: z.enum(['constrained', 'validated']),
  incremental: z.literal(false),
  offline: z.literal(false),
})
export type AiAssistCapabilities = z.infer<typeof AiAssistCapabilitiesSchema>

/**
 * Where a chat would go, as a person is told it. `destinationId` is opaque: it changes when the
 * model's server changes, a person's consent is bound to it, and it is not the administrator's
 * fingerprint. `provider` is the label of the provider TYPE, never the name an administrator typed.
 * The address is not in it: only administrators read that.
 */
export const AiAssistChatDestinationSchema = z.object({
  reach: AiAssistReachSchema,
  destinationId: z.string().min(1),
  provider: z.string(),
})
export type AiAssistChatDestination = z.infer<typeof AiAssistChatDestinationSchema>

/** What a chat with pictures may carry, and where a run WITH pictures would go. */
export const AiAssistChatImagesSchema = AiAssistChatDestinationSchema.extend({
  maxPerRun: z.number().int().positive(),
  maxBytes: z.number().int().positive(),
  maxTotalBytes: z.number().int().positive(),
  mimeTypes: z.array(z.string()),
})
export type AiAssistChatImages = z.infer<typeof AiAssistChatImagesSchema>

/**
 * What a conversation may be (planning#1563). It is sent to `POST /addon/ai/chat`, not to a method
 * here: a capability call has one answer and a time limit, a conversation has neither.
 */
export const AiAssistChatSchema = z.object({
  maxTurns: z.number().int().positive(),
  /** The instructions and every turn together, in UTF-16 units (a JavaScript string's `length`). */
  maxTotalChars: z.number().int().positive(),
  maxOutputChars: z.number().int().positive(),
  text: AiAssistChatDestinationSchema,
  /** `null` = a run with a picture is refused (`images-not-supported`). */
  images: AiAssistChatImagesSchema.nullable(),
  /** Why, when a model is the reason. Absent with `images: null` = this hub does not take pictures yet. */
  imagesUnavailable: z.enum(['no-vision-model', 'cloud-not-allowed']).optional(),
  /** Always empty: a request cannot name a tool. */
  tools: z.array(z.string()).max(0),
})
export type AiAssistChat = z.infer<typeof AiAssistChatSchema>

/**
 * What a person may expect BEFORE any text is sent. `unknown` means a read failed: it is never
 * reported as "not configured" (D315).
 */
export const AiAssistAvailabilitySchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('available'),
    reach: AiAssistReachSchema,
    limits: AiAssistLimitsSchema,
    capabilities: AiAssistCapabilitiesSchema,
    /** The languages the model declares; `null` = it declares none, every language is tried. */
    languages: z.array(AiAssistLanguageSchema).nullable(),
    /** Absent = no conversations: an older hub, or a model that runs on a node and cannot stream. */
    chat: AiAssistChatSchema.optional(),
  }),
  z.object({
    state: z.literal('unavailable'),
    reason: z.enum(['hub-not-configured', 'hub-not-permitted']),
  }),
  z.object({ state: z.literal('unknown') }),
])
export type AiAssistAvailability = z.infer<typeof AiAssistAvailabilitySchema>

const RunBaseShape = {
  /** Minted by the caller; `cancel` names it. Scoped to the caller: two people may use the same id. */
  requestId: z.string().uuid(),
  /** The reach the person accepted. `hub-cloud` also accepts `hub-local`. */
  acceptedReach: AiAssistReachSchema,
  /** The app that asked. A claim written to the usage row; no gate reads it. */
  appId: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)
    .optional(),
} as const

/** The policy caps are far below these, so the policy answer is a value (`too-long`), not a 400. */
export const AiAssistGenerateInputSchema = z
  .object({
    ...RunBaseShape,
    /** What the app wants done with the text. Sent to the model as untrusted data. */
    instructions: z.string().max(20_000).optional(),
    prompt: z.string().min(1).max(200_000),
    /** The languages of the call: the text's and the answer's. */
    languages: z.array(AiAssistLanguageSchema).min(1).max(8),
    maxOutputChars: z.number().int().positive().optional(),
    /** Ask for a value of this shape instead of text. */
    schema: AiSchema.optional(),
  })
  .strict()
export type AiAssistGenerateInput = z.infer<typeof AiAssistGenerateInputSchema>

export const AiAssistTranslateInputSchema = z
  .object({
    ...RunBaseShape,
    texts: z.array(z.string().min(1).max(200_000)).min(1).max(200),
    from: AiAssistLanguageSchema,
    to: AiAssistLanguageSchema,
    /** What the texts are about, to pick the right word. Sent as untrusted data. */
    context: z.string().max(20_000).optional(),
  })
  .strict()
export type AiAssistTranslateInput = z.infer<typeof AiAssistTranslateInputSchema>

const FAILURE_MEMBERS = [
  z.object({ status: z.literal('cancelled') }),
  /** The model is busy: a concurrency bound, or the service's own rate limit. */
  z.object({ status: z.literal('busy') }),
  z.object({ status: z.literal('error') }),
  /** The answer did not fit the schema, or the count of translations, after one repair. */
  z.object({ status: z.literal('invalid-output') }),
  z.object({ status: z.literal('refused'), by: z.enum(['guardrail', 'model']) }),
  z.object({ status: z.literal('too-long'), limits: AiAssistLimitsSchema }),
  /**
   * The person's own bound; `retryAfterMs` is how long until it frees. `limit` says which one: the
   * runs of a minute, or the tokens of a day, which begins again at midnight UTC. Absent from an
   * addon older than the field.
   */
  z.object({
    status: z.literal('limit-reached'),
    retryAfterMs: z.number().int().nullable(),
    limit: z.enum(['runs-per-minute', 'tokens-per-day']).optional(),
  }),
  /** The text would go further than the person accepted. Nothing ran. */
  z.object({ status: z.literal('consent-needed'), reach: AiAssistReachSchema }),
  z.object({
    status: z.literal('unavailable'),
    /** `hub-not-permitted`: the caller is not a person who holds the feature (a token, a device). */
    reason: z.enum(['hub-not-configured', 'language-not-supported', 'hub-not-permitted']),
  }),
] as const

/** Every way a run ends without a result. A value, never a throw. */
export const AiAssistFailureSchema = z.discriminatedUnion('status', [...FAILURE_MEMBERS])
export type AiAssistFailure = z.infer<typeof AiAssistFailureSchema>

export const AiAssistGenerateDoneSchema = z.object({
  status: z.literal('done'),
  reach: AiAssistReachSchema,
  result: z.discriminatedUnion('kind', [
    /** `truncated`: the answer was cut, by the model's own bound or at `maxOutputChars`. */
    z.object({ kind: z.literal('text'), text: z.string(), truncated: z.boolean() }),
    /** A value the hub validated against the schema of the call. */
    z.object({ kind: z.literal('value'), value: AiJsonValueSchema }),
  ]),
})
export type AiAssistGenerateDone = z.infer<typeof AiAssistGenerateDoneSchema>

export const AiAssistGenerateResultSchema = z.discriminatedUnion('status', [
  AiAssistGenerateDoneSchema,
  ...FAILURE_MEMBERS,
])
export type AiAssistGenerateResult = z.infer<typeof AiAssistGenerateResultSchema>

export const AiAssistTranslateDoneSchema = z.object({
  status: z.literal('done'),
  reach: AiAssistReachSchema,
  /** Same count and order as the input. All or nothing. */
  texts: z.array(z.string()),
  /** What translated: a general model, not a dedicated translator. */
  engine: z.literal('model'),
})
export type AiAssistTranslateDone = z.infer<typeof AiAssistTranslateDoneSchema>

export const AiAssistTranslateResultSchema = z.discriminatedUnion('status', [
  AiAssistTranslateDoneSchema,
  ...FAILURE_MEMBERS,
])
export type AiAssistTranslateResult = z.infer<typeof AiAssistTranslateResultSchema>

/** The defaults a hub serves people with until an administrator changes them. */
export const AI_ASSIST_POLICY_DEFAULTS = {
  profileId: null,
  allowCloud: false,
  runsPerMinute: 6,
  concurrentPerPerson: 1,
  dailyTokensPerPerson: 50_000,
  maxInputChars: 6000,
  maxOutputChars: 4000,
  maxBatch: 20,
} as const

/** What the administrator decides about the assistant people use. */
export const AiAssistPolicySchema = z.object({
  /** The profile people are served with; `null` = none chosen. There is no fallback to a default. */
  profileId: z.string().min(1).nullable(),
  /** Whether that profile may be an online service. */
  allowCloud: z.boolean(),
  runsPerMinute: z.number().int().min(1).max(120),
  concurrentPerPerson: z.number().int().min(1).max(4),
  dailyTokensPerPerson: z.number().int().min(1000),
  maxInputChars: z.number().int().min(200).max(100_000),
  maxOutputChars: z.number().int().min(200).max(20_000),
  maxBatch: z.number().int().min(1).max(100),
})
export type AiAssistPolicy = z.infer<typeof AiAssistPolicySchema>

/**
 * Where the chosen profile sends text, as an administrator is shown it. It carries no credentials,
 * no query and no header: nothing in it is a secret.
 */
export const AiAssistDestinationSchema = z.object({
  providerType: z.string(),
  /** Scheme, host, port and path the hub dials; `null` = the provider type's own endpoint, which the hub cannot name. */
  address: z.string().nullable(),
  /**
   * Everything the online permission is bound to (the profile, the provider type, the address,
   * the extra headers) as one opaque value the hub computes under a key it never sends. A save
   * echoes it and the hub compares it; it is not for display and never for a log.
   */
  fingerprint: z.string().min(1),
})
export type AiAssistDestination = z.infer<typeof AiAssistDestinationSchema>

/** What the policy amounts to right now: where text would go, and why people are not served. */
export const AiAssistVerdictSchema = z.object({
  /** `null` = no profile to classify. */
  reach: AiAssistReachSchema.nullable(),
  /** `null` = no profile chosen, or one whose destination the hub cannot name. */
  destination: AiAssistDestinationSchema.nullable(),
  servedToPeople: z.boolean(),
  /**
   * `secret-unavailable`: a stored secret of the profile's provider (an extra header value)
   * cannot be read right now, so where the text would go is UNKNOWN. The destination is `null`
   * and `policy.allowCloud` reads `false` whatever is stored: unknown is never "allowed", and
   * the stored permission is left as it is.
   */
  blockedBy: z
    .enum(['no-profile', 'profile-disabled', 'cloud-not-allowed', 'secret-unavailable'])
    .nullable(),
})
export type AiAssistVerdict = z.infer<typeof AiAssistVerdictSchema>

export const AiAssistPolicyViewSchema = z.object({
  policy: AiAssistPolicySchema,
  verdict: AiAssistVerdictSchema,
})
export type AiAssistPolicyView = z.infer<typeof AiAssistPolicyViewSchema>

/**
 * What an administrator saves: the policy, and the destination they were SHOWN when the online
 * switch is on (`verdict.destination` of the read the page drew). `null` with the switch off.
 */
export const AiAssistPolicyWriteSchema = AiAssistPolicySchema.extend({
  cloudDestination: AiAssistDestinationSchema.nullable(),
})
export type AiAssistPolicyWrite = z.infer<typeof AiAssistPolicyWriteSchema>

/**
 * A save is a value. `destination-changed`: the switch was on for a destination whose fingerprint
 * is not the profile's now (its address, provider type or extra headers moved), or for none, and
 * NOTHING was written; read the policy again.
 */
export const AiAssistPolicyWriteResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved') }),
  z.object({ status: z.literal('refused'), reason: z.enum(['destination-changed']) }),
])
export type AiAssistPolicyWriteResult = z.infer<typeof AiAssistPolicyWriteResultSchema>

/** One person's use on one day through one app. Counts only: no text is kept anywhere. */
export const AiAssistPeopleUsageRowSchema = z.object({
  /** UTC day, `YYYY-MM-DD`. */
  day: z.string(),
  userId: z.string(),
  appId: z.string().nullable(),
  calls: z.number().int().nonnegative(),
  okCalls: z.number().int().nonnegative(),
  inputTokens: z.number().nonnegative(),
  outputTokens: z.number().nonnegative(),
})
export type AiAssistPeopleUsageRow = z.infer<typeof AiAssistPeopleUsageRowSchema>

/** What the two runs share. `kind` stays on each method: the codegen reads it from the call. */
const RUN = {
  auth: 'protected',
  role: { feature: AI_ASSIST_FEATURE },
  caller: 'required',
  timeoutMs: AI_CAP_TRANSPORT_TIMEOUT_MS,
} as const

/**
 * `ai-assist` (planning#1520) — a model the hub serves to PEOPLE, for the apps they run.
 *
 * A cap of its own and not methods on `llm`: `llm` is the administrator's surface (profiles, keys,
 * any profile, any system prompt, sampling), and a capability scope reaches every method of its
 * cap. Here a person can do three things: ask what is on offer, run a bounded generation or
 * translation on the ONE profile the administrator chose for people, and cancel their own run.
 * The caller cannot name a profile, a system prompt or a sampling value: the inputs are closed.
 *
 * Every outcome of a run is a value. The read answers before any text travels, and says where the
 * text would go (`reach`); a run names the reach the person accepted and is refused, unrun, when
 * the hub's is wider. Prompts, instructions and answers are never logged and never stored.
 */
/** One look at the home for an answer. The figures an app shows come from `block`, never from the text. */
export const AiAssistChatLookSchema = z.object({
  id: z.string(),
  function: z.string(),
  state: z.enum(['looking', 'done', 'refused', 'failed']),
  about: HomeAnswerSchema.shape.about.optional(),
  block: HomeAnswerSchema.shape.block.optional(),
  more: HomeAnswerSchema.shape.more.optional(),
  credit: HomeAnswerSchema.shape.credit.optional(),
  unread: HomeAnswerSchema.shape.unread.optional(),
  /** A change the model proposed, or why there is none: the card is drawn from this and nothing else. */
  proposal: HomeProposalSchema.optional(),
})
export type AiAssistChatLook = z.infer<typeof AiAssistChatLookSchema>

/** What one chat run of the caller looked at (planning#1665), while it runs and shortly after. */
export const AiAssistChatLooksSchema = z.object({
  /** Another run of the same question has another id. */
  runId: z.string(),
  /** How long ago it began: a run older than the caller's own is one of before, with the same words. */
  ageMs: z.number().int().nonnegative(),
  looks: z.array(AiAssistChatLookSchema),
  /** The run stopped before it read the home, because this model online needs the person's yes. */
  homeConsent: AiAssistChatDestinationSchema.nullable(),
})
export type AiAssistChatLooks = z.infer<typeof AiAssistChatLooksSchema>

export const AiAssistHomeConsentAnswerSchema = z
  .object({
    /** The destination they were shown. A yes for one is no yes for another. */
    destinationId: z.string().min(1).max(200),
    /**
     * `allow` stands until it is taken back, the hub restarts or the destination moves.
     * `not-this-time`: the next run is without the home, and the one after asks again.
     * `ask-again` takes back what was said: the next run that needs it asks.
     */
    answer: z.enum(['allow', 'not-this-time', 'ask-again']),
  })
  .strict()
export type AiAssistHomeConsentAnswer = z.infer<typeof AiAssistHomeConsentAnswerSchema>

/** Where the caller's chats go now, and whether what is read in the home may go there. */
export const AiAssistHomeConsentSchema = z.object({
  destination: AiAssistChatDestinationSchema,
  /** The yes that stands. Always `false` for a model of the house: nothing leaves, nothing is asked. */
  allowed: z.boolean(),
})
export type AiAssistHomeConsent = z.infer<typeof AiAssistHomeConsentSchema>

export const aiAssistCapability = {
  name: 'ai-assist',
  scope: 'system',
  mode: 'singleton',
  mount: { kind: 'hub-only' },
  // The router parses an input as declared only in this mode; otherwise it loosens every object so
  // a routing `nodeId` survives, and a closed input would let `profileId` or `system` through.
  nodeIdMode: 'data',
  features: [
    {
      id: AI_ASSIST_FEATURE,
      app: 'viewer',
      label: { key: 'feature.ai.assist', fallback: 'AI assistant' },
      description: {
        key: 'feature.ai.assist.description',
        fallback:
          'Send text to the model the hub offers to people, for example to draft, summarise or translate in an app.',
      },
      defaultRoles: ['admin', 'viewer'],
    },
  ],
  methods: {
    /**
     * What the hub offers this person, read before any text is sent: no input, so none can travel.
     * A person without the feature reads `hub-not-permitted` here, as a value.
     */
    getAvailability: method(z.object({}).strict(), AiAssistAvailabilitySchema, {
      kind: 'query',
      auth: 'protected',
      role: 'baseline',
      caller: 'required',
    }),
    /** Text in, text or a validated value out, on the profile chosen for people. */
    generate: method(AiAssistGenerateInputSchema, AiAssistGenerateResultSchema, {
      kind: 'mutation',
      ...RUN,
    }),
    /** A batch of texts from one language to another: every text or none. */
    translate: method(AiAssistTranslateInputSchema, AiAssistTranslateResultSchema, {
      kind: 'mutation',
      ...RUN,
    }),
    /** Stop the caller's own run. Never throws; an id that is not theirs changes nothing. */
    cancel: method(z.object({ requestId: z.string().uuid() }).strict(), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      role: { feature: AI_ASSIST_FEATURE },
      caller: 'required',
    }),
    /**
     * What the caller's newest run of a question looked at in the home; `null` = none is known.
     * `question` is `chatQuestionKey` of the person's last turn. Only for a person who signed in.
     */
    getChatLooks: method(
      z.object({ question: z.string().min(1).max(40) }).strict(),
      AiAssistChatLooksSchema.nullable(),
      {
        kind: 'query',
        auth: 'protected',
        role: { feature: AI_ASSIST_FEATURE },
        caller: 'required',
      },
    ),
    /** `null`: no chat is offered, or the caller did not sign in themselves. */
    getHomeConsent: method(z.object({}).strict(), AiAssistHomeConsentSchema.nullable(), {
      kind: 'query',
      auth: 'protected',
      role: { feature: AI_ASSIST_FEATURE },
      caller: 'required',
    }),
    /**
     * The caller's own yes or no to sending what is read in the home to a model online. Apart from
     * the consent to chat with it. Kept in memory only: after a restart the hub asks again. Only a
     * person who signed in is heard, no token of theirs.
     */
    answerHomeConsent: method(AiAssistHomeConsentAnswerSchema, z.void(), {
      kind: 'mutation',
      auth: 'protected',
      role: { feature: AI_ASSIST_FEATURE },
      caller: 'required',
    }),
    /** The policy and what it amounts to right now. */
    getPolicy: method(z.object({}).strict(), AiAssistPolicyViewSchema, {
      kind: 'query',
      auth: 'admin',
    }),
    /**
     * Replace the policy: the profile people are served with, the online-service switch, the bounds.
     * The switch is accepted only for the destination the administrator was shown.
     */
    setPolicy: method(AiAssistPolicyWriteSchema.strict(), AiAssistPolicyWriteResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Calls and tokens per person, day and app. */
    getPeopleUsage: method(
      z.object({ since: z.number().optional(), until: z.number().optional() }).strict(),
      z.array(AiAssistPeopleUsageRowSchema),
      { kind: 'query', auth: 'admin' },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.ML },
} as const satisfies CapabilityDefinition
export type IAiAssistProvider = InferProvider<typeof aiAssistCapability>
