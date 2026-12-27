import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { LocaleSchema } from '../i18n/locales.js'
import type { ConfigUISchema } from '../interfaces/config-ui.js'
import { ResolvedRuleDeliverySchema, RuleDeliverySchema } from '../notification/keep-in-front.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { unknownConfigFields } from './source-rule-devices.js'

/**
 * `notification-source` (planning#1504): the notification rules an addon offers. The addon owns
 * the kinds, their form, their texts, the stored rules and WHEN one fires (it then sends through
 * `notification-send`). It changes no core code, no admin page and no app.
 *
 * Collection, one provider per addon, read by the hub's front door `app-rules` ONLY: there is no
 * route of its own (`mount: skip`), so no session reaches a provider without the front door's
 * access checks. A provider still answers `not-found` when a rule is not the named owner's.
 *
 * `config` is opaque to the hub: the addon validates it with its own schema and keeps a stored key
 * it does not know. A refused save is an ANSWER, never a throw; a throw means "could not be read".
 * Every field that has a fallback is `.optional()`, never `.default()`: a default does not run on
 * the addon path.
 *
 * Kinds and rules are read ONE BY ONE, at the hub and in every app: one that cannot be read is left
 * out, counted (`partial`) and logged, and the others stay usable. A later version may therefore
 * add a kind, a field or a value here without taking the whole list from an older reader.
 */

/** A form as the addon declares it; the hub checks its outline and never its fields. */
const RuleFormSchema = z.custom<ConfigUISchema>(
  (value) =>
    z
      .object({ sections: z.array(z.object({ id: z.string(), fields: z.array(z.unknown()) })) })
      .safeParse(value).success,
  'not a settings form',
)

const RuleKindFields = z.object({
  /** Unique within the addon. */
  kindId: z.string().min(1).max(100),
  /** In the asked language. */
  label: z.string().min(1),
  /** A few words: a list shows them under the label. */
  description: z.string().optional(),
  /** What the kind does in full, for the form, which then leaves `description` out. */
  help: z.string().optional(),
  /** A lucide icon name. */
  icon: z.string().min(1),
  /** `personal`: a rule belongs to one person. `admin`: a house rule, which belongs to nobody. */
  level: z.enum(['personal', 'admin']),
  /**
   * Who may have rules of this kind; absent: everyone. Only for a screen to show. It refuses nothing:
   * the addon does, at a save and at a send. Not `level`: a rule of an `admin` audience may be personal.
   */
  audience: z.enum(['everyone', 'admin']).optional(),
  /**
   * Who sees a house rule (`ownerUserId: null`) of this kind. `admin`, also when absent:
   * administrators only. `readable`: also, read-only, a person who holds the kind's feature AND
   * sees every device the rule names. That person is not told its targets (`targetFields`), but
   * does read its `name`, its `summary` and the texts of the form: name no target there. Only an
   * administrator changes one.
   */
  houseRules: z.enum(['admin', 'readable']).optional(),
  cardinality: z.enum(['many', 'one-per-person']),
  /** The app feature a person needs to use this kind. Absent: every signed-in person. */
  feature: z.string().min(1).optional(),
  form: RuleFormSchema,
  /** The `config` a new rule starts with. */
  defaults: z.record(z.string(), z.unknown()),
  /**
   * The top-level `config` keys that hold a device id or a list of them. The front door saves a
   * rule only when its OWNER sees every one of these devices now; the addon asks again when it
   * sends. A name that is neither in the form nor in `defaults` makes the kind unreadable.
   */
  deviceFields: z.array(z.string().min(1)).optional(),
  /**
   * The top-level `config` keys that hold notification targets. The front door judges them on a
   * save, and takes them out of `config`, `defaults` and `form` for a person who may only read a
   * house rule (such a person's kind may name fewer fields here). A target
   * field of the form counts as one also when it is not named here; anything else that holds
   * targets must be. A name that is neither in the form nor in `defaults` makes the kind unreadable.
   */
  targetFields: z.array(z.string().min(1)).optional(),
  canTest: z.boolean(),
  /** `false`: rules of this kind exist on their own and are only edited. */
  canCreate: z.boolean(),
  /**
   * What a rule of this kind does while its `delivery` says nothing. The front door fills it in
   * (`defaultDelivery`), so an addon leaves it out. Absent for an app: this hub has no `delivery`,
   * and the option is not shown.
   */
  defaultDelivery: ResolvedRuleDeliverySchema.optional(),
})
export const RuleKindSchema = RuleKindFields.superRefine((kind, ctx) => {
  for (const name of ['deviceFields', 'targetFields'] as const) {
    for (const field of unknownConfigFields(kind, kind[name])) {
      ctx.addIssue({
        code: 'custom',
        path: [name],
        message: `'${field}' is neither a field of the form nor a default`,
      })
    }
  }
})
export type RuleKind = z.infer<typeof RuleKindSchema>

/**
 * Where a rule sends. `ids`: to exactly these; an empty list means NONE, nothing is sent.
 * `own-devices`: to every device of its owner, the ones added later included (never on a house
 * rule, which has no owner). Only a choice the person made in so many words: never the answer for
 * an empty list.
 */
export const RuleTargetsSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('own-devices') }),
  z.object({ kind: z.literal('ids'), ids: z.array(z.string().min(1)) }),
])
export type RuleTargets = z.infer<typeof RuleTargetsSchema>

export const SourceRuleSchema = z.object({
  /** Unique within the addon, stable for the life of the rule. */
  id: z.string().min(1),
  kindId: z.string().min(1),
  name: z.string(),
  enabled: z.boolean(),
  /** Only what somebody chose: an absent key follows the kind's `defaultDelivery`. */
  delivery: RuleDeliverySchema.optional(),
  /** `null` = a house rule (a kind of level `admin`). */
  ownerUserId: z.string().min(1).nullable(),
  config: z.record(z.string(), z.unknown()),
  /** Grows with every stored change; `ifRev` of a save is compared with it. */
  rev: z.number().int().nonnegative(),
  /** EVERY notification target the rule sends to, wherever `config` keeps it. */
  targets: RuleTargetsSchema,
  /** One line for the list, in the asked language. */
  summary: z.string().optional(),
  /** Shown, never changed through the front door. */
  readOnly: z.boolean().optional(),
  /** When this rule last sent something, epoch ms. Absent: never, or the addon does not say. */
  lastSentAt: z.number().int().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
})
export type SourceRule = z.infer<typeof SourceRuleSchema>

export const RuleIssueSchema = z.object({
  /** The form field, dotted for a nested one. */
  path: z.string(),
  message: z.string(),
})
export type RuleIssue = z.infer<typeof RuleIssueSchema>

/** The answer of every change. `done` is the success of a verb that leaves no rule to show. */
export const RuleChangeResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved'), rule: SourceRuleSchema }),
  z.object({ status: z.literal('done') }),
  z.object({ status: z.literal('invalid'), issues: z.array(RuleIssueSchema).min(1) }),
  /** The rule changed since it was read; `rule` is what is stored now. */
  z.object({ status: z.literal('conflict'), rule: SourceRuleSchema }),
  z.object({ status: z.literal('not-found') }),
  z.object({
    status: z.literal('refused'),
    /** The front door's own codes are `APP_RULE_REFUSAL_CODES`; an addon may answer others. */
    code: z.string().min(1),
    /** In the asked language. */
    message: z.string(),
    /** With `device-not-visible`: the named devices the owner may not see. */
    deviceIds: z.array(z.number().int()).optional(),
  }),
])
export type RuleChangeResult = z.infer<typeof RuleChangeResultSchema>

export const ListRuleKindsInputSchema = z.object({
  locale: LocaleSchema.optional(),
  /**
   * The person the form is for: every choice in it is one THEY may see. Absent: nobody in
   * particular, for a read that shows no form.
   */
  ownerUserId: z.string().min(1).optional(),
})
export type ListRuleKindsInput = z.infer<typeof ListRuleKindsInputSchema>

export const ListSourceRulesInputSchema = z.object({
  kindId: z.string().min(1).optional(),
  /**
   * Only this person's rules, a `one-per-person` rule they never saved included (with the kind's
   * defaults and `rev: 0`). `null`: only the house rules. Absent: every stored rule.
   */
  ownerUserId: z.string().min(1).nullable().optional(),
  /** The language of `summary`. */
  locale: LocaleSchema.optional(),
})
export type ListSourceRulesInput = z.infer<typeof ListSourceRulesInputSchema>

/** The language of the answer: its issues, its refusal and the rule's `summary`. */
const ChangeLocale = LocaleSchema.optional()

/** A stored rule the addon could not read: named, so it is not mistaken for one that is gone. */
export const UnreadableSourceRuleSchema = z.object({
  id: z.string().min(1),
  kindId: z.string().min(1).optional(),
  /** Absent when the row does not say it any more. */
  ownerUserId: z.string().min(1).nullable().optional(),
})
export type UnreadableSourceRule = z.infer<typeof UnreadableSourceRuleSchema>

export const SourceRuleListSchema = z.object({
  rules: z.array(SourceRuleSchema),
  /** For one person: only rows known to be theirs. */
  unreadable: z.array(UnreadableSourceRuleSchema).optional(),
})
export type SourceRuleList = z.infer<typeof SourceRuleListSchema>

export const SaveSourceRuleInputSchema = z.object({
  kindId: z.string().min(1),
  /** Absent: a new rule. */
  id: z.string().min(1).optional(),
  /** Save only when the stored `rev` is this one; otherwise the answer is `conflict`. */
  ifRev: z.number().int().nonnegative().optional(),
  /** The owner, decided by the front door. A stored rule never changes owner. */
  ownerUserId: z.string().min(1).nullable(),
  name: z.string().max(200),
  enabled: z.boolean(),
  /** Stored beside the name, never in `config`. Absent: keep what is stored; `{}`: back to the default. */
  delivery: RuleDeliverySchema.optional(),
  config: z.record(z.string(), z.unknown()),
  locale: ChangeLocale,
})
export type SaveSourceRuleInput = z.infer<typeof SaveSourceRuleInputSchema>

export const TestSourceRuleInputSchema = z.object({
  kindId: z.string().min(1),
  ownerUserId: z.string().min(1).nullable(),
  config: z.record(z.string(), z.unknown()),
  locale: ChangeLocale,
})
export type TestSourceRuleInput = z.infer<typeof TestSourceRuleInputSchema>

export const notificationSourceCapability = {
  name: 'notification-source',
  scope: 'system',
  mode: 'collection',
  internal: true,
  mount: { kind: 'skip' },
  methods: {
    /** The rule kinds this addon offers, with their form, in the asked language. */
    listKinds: method(ListRuleKindsInputSchema, z.array(RuleKindSchema).readonly(), {
      auth: 'admin',
    }),
    /** A failed read THROWS: an empty list means there is no rule. One bad row is `unreadable`. */
    listRules: method(ListSourceRulesInputSchema, SourceRuleListSchema, { auth: 'admin' }),
    /** Store a new rule or a changed one, for the named owner. */
    saveRule: method(SaveSourceRuleInputSchema, RuleChangeResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Switch one rule on or off. */
    setRuleEnabled: method(
      z.object({ id: z.string().min(1), enabled: z.boolean(), locale: ChangeLocale }),
      RuleChangeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Delete one rule. */
    deleteRule: method(
      z.object({ id: z.string().min(1), locale: ChangeLocale }),
      RuleChangeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Send now, once, what a rule with this `config` would send. Nothing is stored. */
    testRule: method(TestSourceRuleInputSchema, RuleChangeResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** The person was deleted: their rules go. */
    removeUser: method(z.object({ userId: z.string().min(1) }), RuleChangeResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.UI_PLUMBING },
} as const satisfies CapabilityDefinition

export type INotificationSourceProvider = InferProvider<typeof notificationSourceCapability>
