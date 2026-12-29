import { z } from 'zod'

/**
 * The accounts a person has with an online AI service (planning#1699, D1320). The person adds a key,
 * and only their own chat uses it. Nothing here carries a key back: it goes in, and never out.
 */

/** An open list on the wire: a reader that does not know a word reads it as `unknown`. */
export const AI_OWN_STATES = ['works', 'key-refused', 'quota-over', 'unknown'] as const
export const AiOwnStateSchema = z.enum(AI_OWN_STATES)
export type AiOwnState = z.infer<typeof AiOwnStateSchema>

/** The most models one account lists. */
export const AI_OWN_MAX_MODELS = 40

/** One account per person and service, and this many services at most. */
export const AI_OWN_MAX_SERVICES = 8

const ModelIdSchema = z.string().min(1).max(200)

const ModelShape = {
  /** The same id the model has in the offer of the chat. */
  id: ModelIdSchema,
  label: z.string().min(1).max(60),
  /** It can look at photos. */
  images: z.boolean(),
} as const

export const AiOwnModelSchema = z.object({
  ...ModelShape,
  /** The person ticked it: it is offered in their chat. */
  picked: z.boolean(),
})
export type AiOwnModel = z.infer<typeof AiOwnModelSchema>

const ServiceShape = {
  /** An id of the hub's closed list of services. */
  service: z.string().min(1).max(40),
  name: z.string(),
  company: z.string(),
  /** Where a key is made. From the hub's own list, never from a service's answer or a person. */
  keysUrl: z.string(),
} as const

export const AiOwnServiceSchema = z.object(ServiceShape)
export type AiOwnService = z.infer<typeof AiOwnServiceSchema>

export const AiOwnAccountSchema = z.object({
  ...ServiceShape,
  /** Opaque, and derived per person: it names nothing for anybody else. */
  accountId: z.string(),
  /** Where the limit is raised. From the hub's own list. */
  limitsUrl: z.string(),
  state: AiOwnStateSchema,
  /** When `state` began to hold, in ms; `null` = not known. */
  since: z.number().int().nullable(),
  /** Only with `quota-over`, and only when the service said until when. */
  until: z.number().int().nullable(),
  lastAnswerAt: z.number().int().nullable(),
  /** The person's word: the service may use what it is sent. */
  usesYourData: z.boolean(),
  /** Every chat model of the account, ticked or not. */
  models: z.array(AiOwnModelSchema),
})
export type AiOwnAccount = z.infer<typeof AiOwnAccountSchema>

export const AiOwnAccountsSchema = z.object({
  /** They may use accounts of their own: the administrator's switch, and `mayUse`. */
  allowed: z.boolean(),
  /** The assistant is there for this person. With `false`, `allowed` says nothing of the switch. */
  mayUse: z.boolean(),
  /** What can be added; `[]` when not allowed. */
  services: z.array(AiOwnServiceSchema),
  /** `[]` = the hub looked, and there is none. */
  accounts: z.array(AiOwnAccountSchema),
})
export type AiOwnAccounts = z.infer<typeof AiOwnAccountsSchema>

const REFUSALS = [
  /** The service said no to the key. */
  z.object({ status: z.literal('key-refused') }),
  /** No answer from the service: it says nothing about the key. */
  z.object({ status: z.literal('not-reached') }),
  /** The hub's own limit on tries. */
  z.object({ status: z.literal('too-many'), retryAfterMs: z.number().int().nonnegative() }),
  /** The administrator's switch is off. */
  z.object({ status: z.literal('not-allowed') }),
  /** Only when adding: one account per person and service. */
  z.object({ status: z.literal('already-there') }),
  /** The keychain cannot keep a secret now: nothing was saved. */
  z.object({ status: z.literal('locked') }),
  /** The service, the account or a named model does not exist for this caller. */
  z.object({ status: z.literal('gone') }),
] as const

export const AiOwnRefusalSchema = z.discriminatedUnion('status', [...REFUSALS])
export type AiOwnRefusal = z.infer<typeof AiOwnRefusalSchema>

/** Why a key that was typed is not taken: also because the account behind it has no credit left. */
const KEY_REFUSALS = [
  ...REFUSALS,
  /** The credit or the quota of the account is used up: it says nothing against the key. */
  z.object({ status: z.literal('quota-over') }),
] as const

export const AiOwnKeyRefusalSchema = z.discriminatedUnion('status', [...KEY_REFUSALS])
export type AiOwnKeyRefusal = z.infer<typeof AiOwnKeyRefusalSchema>

export const AiOwnFoundModelSchema = z.object({ ...ModelShape, suggested: z.boolean() })
export type AiOwnFoundModel = z.infer<typeof AiOwnFoundModelSchema>

export const AiOwnKeyTestSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('works'), models: z.array(AiOwnFoundModelSchema) }),
  ...KEY_REFUSALS,
])
export type AiOwnKeyTest = z.infer<typeof AiOwnKeyTestSchema>

export const AiOwnAddResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved'), accountId: z.string() }),
  ...KEY_REFUSALS,
])
export type AiOwnAddResult = z.infer<typeof AiOwnAddResultSchema>

export const AiOwnKeyChangeSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved') }),
  ...KEY_REFUSALS,
])
export type AiOwnKeyChange = z.infer<typeof AiOwnKeyChangeSchema>

export const AiOwnUpdateResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved') }),
  z.object({ status: z.literal('gone') }),
])
export type AiOwnUpdateResult = z.infer<typeof AiOwnUpdateResultSchema>

export const AiOwnRetryResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('asked'),
    state: AiOwnStateSchema,
    until: z.number().int().nullable(),
  }),
  ...REFUSALS,
])
export type AiOwnRetryResult = z.infer<typeof AiOwnRetryResultSchema>

/**
 * A key as it is typed. Bounded, and no space or control character inside. The message is fixed: a
 * refused input must never be repeated in an error.
 */
export const AiOwnKeySchema = z
  .string()
  .min(8, 'the key is too short')
  .max(400, 'the key is too long')
  .regex(/^[\x21-\x7e]*$/, 'the key holds a character no key has')

const ServiceIdSchema = z.string().min(1).max(40)
const AccountIdSchema = z.string().min(1).max(200)
const PickedSchema = z.array(ModelIdSchema).max(AI_OWN_MAX_MODELS)

/** None of these inputs names a person: the hub takes who asks from the session. */
export const AiOwnKeyInputSchema = z
  .object({ service: ServiceIdSchema, key: AiOwnKeySchema })
  .strict()
export type AiOwnKeyInput = z.infer<typeof AiOwnKeyInputSchema>

export const AiOwnAddInputSchema = AiOwnKeyInputSchema.extend({
  /** Ids the hub found for this key. `[]` = none is offered yet. */
  models: PickedSchema,
  usesYourData: z.boolean(),
}).strict()
export type AiOwnAddInput = z.infer<typeof AiOwnAddInputSchema>

export const AiOwnAccountInputSchema = z.object({ accountId: AccountIdSchema }).strict()
export type AiOwnAccountInput = z.infer<typeof AiOwnAccountInputSchema>

export const AiOwnKeyChangeInputSchema = AiOwnAccountInputSchema.extend({
  key: AiOwnKeySchema,
}).strict()
export type AiOwnKeyChangeInput = z.infer<typeof AiOwnKeyChangeInputSchema>

export const AiOwnUpdateInputSchema = AiOwnAccountInputSchema.extend({
  models: PickedSchema.optional(),
  usesYourData: z.boolean().optional(),
}).strict()
export type AiOwnUpdateInput = z.infer<typeof AiOwnUpdateInputSchema>

/** One of the caller's accounts Automatic did not answer with. `reason` is an open list of words. */
export const AiOwnPassedOverSchema = z.object({ name: z.string(), reason: z.string() })
export type AiOwnPassedOver = z.infer<typeof AiOwnPassedOverSchema>

/** Who linked an account with which service, for an administrator. Nothing else about it. */
export const AiOwnOverviewPersonSchema = z.object({
  userId: z.string(),
  name: z.string(),
  /** Ids of the hub's closed list of services. */
  services: z.array(z.string()),
})
export type AiOwnOverviewPerson = z.infer<typeof AiOwnOverviewPersonSchema>

export const AiOwnOverviewSchema = z.object({
  allowed: z.boolean(),
  people: z.array(AiOwnOverviewPersonSchema),
})
export type AiOwnOverview = z.infer<typeof AiOwnOverviewSchema>
