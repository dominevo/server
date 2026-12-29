import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { AI_CHOICE_ABILITIES, AiAbilityWordSchema, AiModelRefSchema } from './ai-abilities.js'
import { AiJsonValueSchema, AiSchema } from './ai-assist-schema.js'
import { AI_CAP_TRANSPORT_TIMEOUT_MS } from './ai-cap-timeouts.js'
import {
  AI_OWN_MAX_SERVICES,
  AiOwnAccountInputSchema,
  AiOwnAccountsSchema,
  AiOwnAddInputSchema,
  AiOwnAddResultSchema,
  AiOwnKeyChangeInputSchema,
  AiOwnKeyChangeSchema,
  AiOwnKeyInputSchema,
  AiOwnKeyTestSchema,
  AiOwnOverviewSchema,
  AiOwnPassedOverSchema,
  AiOwnRetryResultSchema,
  AiOwnUpdateInputSchema,
  AiOwnUpdateResultSchema,
} from './ai-own-accounts.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { HomeProposalSchema } from './home-change.cap.js'
import { HomeAnswerSchema } from './home-read.cap.js'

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
  destinationId: z.string().min(1).max(200),
  provider: z.string(),
})
export type AiAssistChatDestination = z.infer<typeof AiAssistChatDestinationSchema>

/** An opaque name of a model: stable while its profile exists, never the profile's name or address. */
export const AiAssistModelIdSchema = z.string().min(1).max(200)
export type AiAssistModelId = z.infer<typeof AiAssistModelIdSchema>

/**
 * One destination a person said yes to, with the mark they were shown. The hub compares the mark
 * with the one of now: one that was switched on or off since asks again.
 */
export const AiAssistDestinationMarkSchema = z
  .object({
    destinationId: z.string().min(1).max(200),
    /** The provider may use what it is sent, for example to improve its models. */
    usesYourData: z.boolean(),
  })
  .strict()
export type AiAssistDestinationMark = z.infer<typeof AiAssistDestinationMarkSchema>

/** The most destinations one list holds: as many as an Automatic list. */
export const AI_ASSIST_MAX_DESTINATIONS = 20

/** The most destinations one person is offered: an Automatic list, and an account of theirs per service. */
export const AI_ASSIST_MAX_OFFERED_DESTINATIONS = AI_ASSIST_MAX_DESTINATIONS + AI_OWN_MAX_SERVICES

/** One destination Automatic may use, in the order of use. */
export const AiAssistCandidateSchema = AiAssistChatDestinationSchema.extend({
  /** Always `false` for a model of the house. */
  usesYourData: z.boolean(),
  /** Whose account it is. `mine`: the caller's own, and nobody else is offered it. */
  owner: z.enum(['house', 'mine']),
  /** The account has used up what it may: it is passed over until it has room again. */
  resting: z.boolean(),
  /** `null` = available, or resting and nobody said until when. */
  restingUntil: z.number().int().nullable(),
})
export type AiAssistCandidate = z.infer<typeof AiAssistCandidateSchema>

/** `isNew`: the person never said yes to it, or said it when its mark was another one. */
export const AiAssistConsentDestinationSchema = AiAssistCandidateSchema.extend({
  isNew: z.boolean(),
})
export type AiAssistConsentDestination = z.infer<typeof AiAssistConsentDestinationSchema>

export const AiAssistChatImageLimitsSchema = z.object({
  maxPerRun: z.number().int().positive(),
  maxBytes: z.number().int().positive(),
  maxTotalBytes: z.number().int().positive(),
  mimeTypes: z.array(z.string()),
})
export type AiAssistChatImageLimits = z.infer<typeof AiAssistChatImageLimitsSchema>

/** Where a run WITH pictures goes when the chosen model cannot look at them, and what it may carry. */
export const AiAssistChatImagesSchema = AiAssistCandidateSchema.extend({
  ...AiAssistChatImageLimitsSchema.shape,
  /** The name of the model that looks at them, as in the list of `models`. */
  label: z.string().min(1).max(60),
})
export type AiAssistChatImages = z.infer<typeof AiAssistChatImagesSchema>

/** A model a person may pick for a conversation. */
export const AiAssistChatModelSchema = AiAssistChatDestinationSchema.extend({
  id: AiAssistModelIdSchema,
  /** What the person reads: the name the administrator gave the profile, on one line. */
  label: z.string().min(1).max(60),
  usesYourData: z.boolean(),
  owner: z.enum(['house', 'mine']),
  /** The limits for pictures; `null` = it cannot look at them. */
  images: AiAssistChatImageLimitsSchema.nullable(),
  /** An open list of words. One that is not in it is off. */
  abilities: z.array(AiAbilityWordSchema).max(32),
  /** What else it may do for people (`AI_FEATURE_WORDS`). */
  features: z.array(AiAbilityWordSchema).max(32),
  contextTokens: z.number().int().positive().nullable(),
  /** Absent = the ones of the chat. */
  maxTotalChars: z.number().int().positive().optional(),
  maxOutputChars: z.number().int().positive().optional(),
})
export type AiAssistChatModel = z.infer<typeof AiAssistChatModelSchema>

/**
 * What a conversation may be (planning#1563). It is sent to `POST /addon/ai/chat`, not to a method
 * here: a capability call has one answer and a time limit, a conversation has neither.
 */
export const AiAssistChatSchema = z.object({
  maxTurns: z.number().int().positive(),
  /** The instructions and every turn together, in UTF-16 units (a JavaScript string's `length`). */
  maxTotalChars: z.number().int().positive(),
  maxOutputChars: z.number().int().positive(),
  /** What Automatic uses, in order: the first one available answers. `[]` = no chat. */
  text: z.array(AiAssistCandidateSchema).max(AI_ASSIST_MAX_OFFERED_DESTINATIONS),
  /** The first of them that can look at pictures; `null` = none can (`images-not-supported`). */
  images: AiAssistChatImagesSchema.nullable(),
  /** Why there is none. */
  imagesUnavailable: z.enum(['no-vision-model', 'cloud-not-allowed']).optional(),
  /** The models THIS person may pick, their own accounts' included. One that needs their yes is in it. */
  models: z.array(AiAssistChatModelSchema).max(400).optional(),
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
  /**
   * The online destinations they said yes to. Absent = one destination under `hub-cloud`: the first
   * online of the list, and no other when it rests. Never a provider that may use what it is sent:
   * that one is only ever accepted by name.
   */
  accepted: z
    .array(AiAssistDestinationMarkSchema)
    .max(AI_ASSIST_MAX_OFFERED_DESTINATIONS)
    .optional(),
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

/**
 * The run came to a destination the person did not say yes to, and stopped there: nothing was sent
 * to it, and nothing after it was tried. `destinations` is everything the run may use, so one yes
 * covers the group. `for`: the text of the conversation, its photos, or what is read in the home.
 */
export const AiAssistConsentNeededSchema = z.object({
  status: z.literal('consent-needed'),
  reach: AiAssistReachSchema,
  for: z.enum(['text', 'images', 'home']),
  destinations: z.array(AiAssistConsentDestinationSchema).max(AI_ASSIST_MAX_OFFERED_DESTINATIONS),
})
export type AiAssistConsentNeeded = z.infer<typeof AiAssistConsentNeededSchema>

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
   * The person's own bound, or (`reason: 'quotas-resting'`) every model that could answer waits for
   * its account. `retryAfterMs` is how long until it frees. `limit` says which bound of theirs: the
   * runs of a minute, or the tokens of a day, which begins again at midnight UTC.
   */
  z.object({
    status: z.literal('limit-reached'),
    retryAfterMs: z.number().int().nullable(),
    limit: z.enum(['runs-per-minute', 'tokens-per-day']).optional(),
    reason: z.literal('quotas-resting').optional(),
    /** With `reason`: when the first of them is back; `null` = nobody said. */
    retryAt: z.number().int().nullable().optional(),
  }),
  AiAssistConsentNeededSchema,
  z.object({
    status: z.literal('unavailable'),
    /**
     * `model-preparing`: the model runs at home and is being fetched to its node; ask again later.
     * `hub-not-permitted`: the caller is not a person who holds the feature (a token, a device).
     * `model-not-available`: the model the request names is not one this person may use now.
     */
    reason: z.enum([
      'hub-not-configured',
      'language-not-supported',
      'hub-not-permitted',
      'model-not-available',
      'model-preparing',
    ]),
    /** With `model-preparing`: how far the download is, 0..1; `null` = not known yet. */
    progress: z.number().min(0).max(1).nullable().optional(),
  }),
] as const

/** Every way a run ends without a result. A value, never a throw. */
export const AiAssistFailureSchema = z.discriminatedUnion('status', [...FAILURE_MEMBERS])
export type AiAssistFailure = z.infer<typeof AiAssistFailureSchema>

/** The model that answered, as a person is told of it. */
export const AiAssistModelNameSchema = z.object({
  id: AiAssistModelIdSchema,
  label: z.string().min(1).max(60),
})
export type AiAssistModelName = z.infer<typeof AiAssistModelNameSchema>

export const AiAssistGenerateDoneSchema = z.object({
  status: z.literal('done'),
  reach: AiAssistReachSchema,
  /** Who answered. Absent = a hub from before it was told. */
  model: AiAssistModelNameSchema.optional(),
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
  /** Who answered. Absent = a hub from before it was told. */
  model: AiAssistModelNameSchema.optional(),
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
  automatic: {},
  features: {},
  runsPerMinute: 6,
  concurrentPerPerson: 1,
  dailyTokensPerPerson: null,
  maxInputChars: 6000,
  maxOutputChars: 4000,
  maxBatch: 20,
}

/**
 * Per ability, the models Automatic may use, in order: the first available one answers. No entry is
 * an empty list, and a word the hub does not know is kept and does nothing.
 */
export const AiAssistAutomaticSchema = z.record(
  AiAbilityWordSchema,
  z.array(AiModelRefSchema).max(AI_ASSIST_MAX_DESTINATIONS),
)
export type AiAssistAutomatic = z.infer<typeof AiAssistAutomaticSchema>

/** What the administrator decides about the assistant people use. */
export const AiAssistPolicySchema = z.object({
  automatic: AiAssistAutomaticSchema,
  /** What else each model may do for people (`AI_FEATURE_WORDS`). One not named may do none of it. */
  features: z.record(AiModelRefSchema, z.array(AiAbilityWordSchema).max(32)),
  runsPerMinute: z.number().int().min(1).max(120),
  concurrentPerPerson: z.number().int().min(1).max(4),
  /** Counts models online only. `null` = no limit. */
  dailyTokensPerPerson: z.number().int().min(1000).nullable(),
  maxInputChars: z.number().int().min(200).max(100_000),
  maxOutputChars: z.number().int().min(200).max(20_000),
  maxBatch: z.number().int().min(1).max(100),
})
export type AiAssistPolicy = z.infer<typeof AiAssistPolicySchema>

/**
 * Where a profile sends text, as an administrator is shown it. It carries no credentials,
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

/** Where one profile sends text, and why people are not served with it. */
export const AiAssistProfileVerdictSchema = z.object({
  model: AiModelRefSchema,
  /** `null` = the profile is gone: there is nothing to classify. */
  reach: AiAssistReachSchema.nullable(),
  /** `null` = the hub cannot name where it goes. Nothing can be allowed then. */
  destination: AiAssistDestinationSchema.nullable(),
  /** A permission for exactly this destination stands. Always `false` for a model of the house. */
  onlinePermitted: z.boolean(),
  /**
   * `secret-unavailable`: a stored secret of the profile's provider (an extra header value) cannot
   * be read right now, so where the text would go is UNKNOWN: it is never "allowed", and a stored
   * permission is left as it is. `ability-off`: it stands in a list of an ability it does not have.
   * `quota-not-declared`: its account is for its free quota only, and no quota is declared for it.
   */
  blockedBy: z
    .enum([
      'profile-missing',
      'profile-disabled',
      'cloud-not-allowed',
      'secret-unavailable',
      'ability-off',
      'quota-not-declared',
    ])
    .nullable(),
})
export type AiAssistProfileVerdict = z.infer<typeof AiAssistProfileVerdictSchema>

/** What the policy amounts to right now. */
export const AiAssistVerdictSchema = z.object({
  /**
   * Every profile of the hub, in a list or not, and every listed one that is gone: an administrator
   * is shown where a profile goes BEFORE it enters a list.
   */
  profiles: z.array(AiAssistProfileVerdictSchema),
  /** At least one profile of the chat list can answer. */
  servedToPeople: z.boolean(),
})
export type AiAssistVerdict = z.infer<typeof AiAssistVerdictSchema>

export const AiAssistPolicyViewSchema = z.object({
  policy: AiAssistPolicySchema,
  /** Names the policy as it stood at this read. Opaque: a save sends it back. */
  revision: z.string().min(1),
  verdict: AiAssistVerdictSchema,
})
export type AiAssistPolicyView = z.infer<typeof AiAssistPolicyViewSchema>

/**
 * What an administrator saves: the policy, and for every ONLINE profile whose destination was on
 * their screen that destination (from the verdict of the read the page drew). Naming it is the yes to
 * it. An online profile that was in the list already and is not named stays as it was, allowed or not.
 */
export const AiAssistPolicyWriteSchema = AiAssistPolicySchema.extend({
  /** The read the edits were made on. A save replaces the policy whole, so an older one is refused. */
  revision: z.string().min(1),
  onlineDestinations: z.record(AiModelRefSchema, AiAssistDestinationSchema),
})
export type AiAssistPolicyWrite = z.infer<typeof AiAssistPolicyWriteSchema>

/**
 * A save is a value, and a refused one wrote NOTHING. `destination-changed`: a profile goes
 * somewhere else than was shown (its address, provider type or extra headers moved); read the policy
 * again. `online-not-shown`: an online profile enters a list without its destination. `ability-off`
 * and `quota-not-declared` too are about a profile that ENTERS a list, never one that stands in it.
 * `policy-changed`: somebody saved after the read this one was made on (`models` is empty); read again.
 */
export const AiAssistPolicyWriteResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved') }),
  z.object({
    status: z.literal('refused'),
    reason: z.enum([
      'destination-changed',
      'online-not-shown',
      'ability-off',
      'profile-missing',
      'quota-not-declared',
      'policy-changed',
    ]),
    models: z.array(AiModelRefSchema),
  }),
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

/** What every method of the person's own accounts shares: who asks comes from the session. */
const OWN = {
  auth: 'protected',
  role: { feature: AI_ASSIST_FEATURE },
  caller: 'required',
} as const

/** The same, and theirs whoever may use the assistant: which accounts they have, and removing one. */
const ALWAYS_OWN = { ...OWN, role: 'baseline' } as const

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
 * translation on a profile the administrator put in the list for people, and cancel their own run.
 * The caller cannot name a profile, a system prompt or a sampling value: the inputs are closed. A
 * chat may name a model of the offer by an opaque id.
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
/**
 * Why an answer is without the home, although its model could have looked: `declined`, the person
 * said no for this question; `nobody-asked`, the yes was needed and the app could not ask for it,
 * because it did not read `getChatLooks` for this question. A word may be added: a reader that does
 * not know one says only that the home was left out.
 */
export const AI_ASSIST_HOME_LEFT_OUT = ['declined', 'nobody-asked'] as const
export type AiAssistHomeLeftOut = (typeof AI_ASSIST_HOME_LEFT_OUT)[number]

export const AiAssistChatLooksSchema = z.object({
  /** Another run of the same question has another id. */
  runId: z.string(),
  /** How long ago it began: a run older than the caller's own is one of before, with the same words. */
  ageMs: z.number().int().nonnegative(),
  looks: z.array(AiAssistChatLookSchema),
  /** The run stopped before it read the home: these are what it may go to, with those it needs a yes for. */
  homeConsent: z
    .array(AiAssistConsentDestinationSchema)
    .max(AI_ASSIST_MAX_OFFERED_DESTINATIONS)
    .nullable(),
  /** One of `AI_ASSIST_HOME_LEFT_OUT`, or a newer word; `null` = the answer has it all, or is not over. */
  homeLeftOut: AiAbilityWordSchema.nullable(),
  /**
   * The caller's own accounts that Automatic tried, or skipped, before another model answered.
   * Reasons: `key-refused`, `quota-over`, `no-answer`, or a newer word. Absent = none.
   */
  ownPassedOver: z.array(AiOwnPassedOverSchema).optional(),
})
export type AiAssistChatLooks = z.infer<typeof AiAssistChatLooksSchema>

export const AiAssistHomeConsentAnswerSchema = z
  .object({
    /**
     * The online destinations they were shown, with their marks. A yes for one is no yes for another.
     * A model at home needs none and is never what the question is about. `ask-again` needs none
     * named: it is about every yes of the person.
     */
    destinations: z.array(AiAssistDestinationMarkSchema).max(AI_ASSIST_MAX_OFFERED_DESTINATIONS),
    /**
     * `allow` stands until it is taken back, the hub restarts or the destination moves.
     * `not-this-time`: the next run is without the home, and the one after asks again.
     * `ask-again` takes back all the person said, also for a destination that is not offered now:
     * the next run that needs a yes asks.
     */
    answer: z.enum(['allow', 'not-this-time', 'ask-again']),
  })
  .strict()
  .refine(({ destinations, answer }) => answer === 'ask-again' || destinations.length > 0, {
    message: 'name the destinations this answer is about',
    path: ['destinations'],
  })
export type AiAssistHomeConsentAnswer = z.infer<typeof AiAssistHomeConsentAnswerSchema>

/** One destination of the caller's chats, and whether what is read in the home may go there. */
export const AiAssistHomeConsentSchema = z.object({
  destination: AiAssistCandidateSchema,
  /** The yes that stands. Always `false` for a model of the house: nothing leaves, nothing is asked. */
  allowed: z.boolean(),
})
export type AiAssistHomeConsent = z.infer<typeof AiAssistHomeConsentSchema>

/** What a person picked for one ability: Automatic, or a model of the offer. */
export const AiAssistChoiceSchema = z.union([z.literal('auto'), AiAssistModelIdSchema])
export type AiAssistChoice = z.infer<typeof AiAssistChoiceSchema>

/**
 * The person's own choices, for the abilities the hub knows, as they picked them. A model that is not
 * offered now is still their choice, and named in `notAvailable`: the app says so and lets them
 * choose again. The app sends the one it follows with each request: a request without a model is
 * Automatic, and one that names a model not offered is refused (`model-not-available`).
 */
export const AiAssistChoicesSchema = z.object({
  chat: AiAssistChoiceSchema,
  talk: AiAssistChoiceSchema,
  read: AiAssistChoiceSchema,
  'make-pictures': AiAssistChoiceSchema,
  /** The abilities whose chosen model is not offered now: gone, or switched off. `auto` never is. */
  notAvailable: z.array(z.enum(AI_CHOICE_ABILITIES)),
  /** Accounts of their own come before the administrator's list; `false` = not in Automatic. */
  ownFirst: z.boolean(),
})
export type AiAssistChoices = z.infer<typeof AiAssistChoicesSchema>

export const AiAssistSetChoiceResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved') }),
  z.object({ status: z.literal('refused'), reason: z.literal('model-not-available') }),
])
export type AiAssistSetChoiceResult = z.infer<typeof AiAssistSetChoiceResultSchema>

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
    /** Text in, text or a validated value out, on the first available profile of the chat list. */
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
    /**
     * One destination of the caller's chats; absent = the first of Automatic. `null`: it is not one
     * they are offered now, no chat is offered, or the caller did not sign in themselves.
     */
    getHomeConsent: method(
      z.object({ destinationId: z.string().min(1).max(200).optional() }).strict(),
      AiAssistHomeConsentSchema.nullable(),
      {
        kind: 'query',
        auth: 'protected',
        role: { feature: AI_ASSIST_FEATURE },
        caller: 'required',
      },
    ),
    /**
     * The caller's own yes or no to sending what is read in the home to models online. Apart from
     * the consent to chat with them. Kept in memory only: after a restart the hub asks again. Only a
     * person who signed in is heard, no token of theirs, and only about what they are offered now.
     */
    answerHomeConsent: method(AiAssistHomeConsentAnswerSchema, z.void(), {
      kind: 'mutation',
      auth: 'protected',
      role: { feature: AI_ASSIST_FEATURE },
      caller: 'required',
    }),
    /** The caller's own choice of a model for each ability. */
    getChoices: method(z.object({}).strict(), AiAssistChoicesSchema, {
      kind: 'query',
      auth: 'protected',
      role: { feature: AI_ASSIST_FEATURE },
      caller: 'required',
    }),
    /** Choose who answers for one ability: Automatic, or a model of the caller's offer. */
    setChoice: method(
      z.object({ ability: AiAbilityWordSchema, choice: AiAssistChoiceSchema }).strict(),
      AiAssistSetChoiceResultSchema,
      {
        kind: 'mutation',
        auth: 'protected',
        role: { feature: AI_ASSIST_FEATURE },
        caller: 'required',
      },
    ),
    /** Whether the caller's own accounts come before the administrator's list. */
    setOwnFirst: method(z.object({ ownFirst: z.boolean() }).strict(), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      role: { feature: AI_ASSIST_FEATURE },
      caller: 'required',
    }),
    /** The caller's own accounts, as the hub knows them. It asks no service. */
    getOwnAccounts: method(z.object({}).strict(), AiOwnAccountsSchema, {
      kind: 'query',
      ...ALWAYS_OWN,
    }),
    /**
     * Try a key, and save nothing. A mutation, so that a key is in a request body and never in an
     * address or a cache.
     */
    testOwnKey: method(AiOwnKeyInputSchema, AiOwnKeyTestSchema, { kind: 'mutation', ...OWN }),
    /** Link an account. The hub tries the key again itself, and saves only one that works. */
    addOwnAccount: method(AiOwnAddInputSchema, AiOwnAddResultSchema, { kind: 'mutation', ...OWN }),
    /** The old key stays until the new one has passed. */
    changeOwnKey: method(AiOwnKeyChangeInputSchema, AiOwnKeyChangeSchema, {
      kind: 'mutation',
      ...OWN,
    }),
    /** Which models are ticked, and whether the service uses what it is sent. Never the key. */
    updateOwnAccount: method(AiOwnUpdateInputSchema, AiOwnUpdateResultSchema, {
      kind: 'mutation',
      ...OWN,
    }),
    /** Ask the service again whether the key works. */
    retryOwnAccount: method(AiOwnAccountInputSchema, AiOwnRetryResultSchema, {
      kind: 'mutation',
      ...OWN,
    }),
    /** Always possible, also without the feature or with accounts not allowed. A repeat is harmless. */
    removeOwnAccount: method(AiOwnAccountInputSchema, z.object({ status: z.literal('removed') }), {
      kind: 'mutation',
      ...ALWAYS_OWN,
    }),
    /** Who linked an account with which service. No key, state, model or time of theirs. */
    getOwnAccountsOverview: method(z.object({}).strict(), AiOwnOverviewSchema, {
      kind: 'query',
      auth: 'admin',
    }),
    /** Whether people may use accounts of their own. Off also stops the runs in progress on them. */
    setOwnAccountsAllowed: method(z.object({ allowed: z.boolean() }).strict(), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),
    /**
     * A person was deleted: their own accounts with the keys, their choices and what they agreed to
     * go. Refused while the person still exists: it is no way to remove somebody's account.
     */
    removeUser: method(
      z.object({ userId: z.string().min(1) }).strict(),
      z.object({ removed: z.number().int().min(0) }),
      { kind: 'mutation', auth: 'admin' },
    ),
    /** The policy and what it amounts to right now. */
    getPolicy: method(z.object({}).strict(), AiAssistPolicyViewSchema, {
      kind: 'query',
      auth: 'admin',
    }),
    /**
     * Replace the policy: the ordered lists people are served from, what each profile may do, the
     * bounds. An online profile is accepted only with the destination the administrator was shown.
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
