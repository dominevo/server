import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { LocaleSchema } from '../i18n/locales.js'
import type { ConfigUISchema } from '../interfaces/config-ui.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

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
 */

/** A form as the addon declares it; the hub checks its outline and never its fields. */
const RuleFormSchema = z.custom<ConfigUISchema>(
  (value) =>
    z
      .object({ sections: z.array(z.object({ id: z.string(), fields: z.array(z.unknown()) })) })
      .safeParse(value).success,
  'not a settings form',
)

export const RuleKindSchema = z.object({
  /** Unique within the addon. */
  kindId: z.string().min(1).max(100),
  /** In the asked language. */
  label: z.string().min(1),
  description: z.string().optional(),
  /** A lucide icon name. */
  icon: z.string().min(1),
  /** `personal`: a rule belongs to one person. `admin`: a house rule, administrators only. */
  level: z.enum(['personal', 'admin']),
  cardinality: z.enum(['many', 'one-per-person']),
  /** The app feature a person needs to use this kind. Absent: every signed-in person. */
  feature: z.string().min(1).optional(),
  form: RuleFormSchema,
  /** The `config` a new rule starts with. */
  defaults: z.record(z.string(), z.unknown()),
  canTest: z.boolean(),
  /** `false`: rules of this kind exist on their own and are only edited. */
  canCreate: z.boolean(),
})
export type RuleKind = z.infer<typeof RuleKindSchema>

export const SourceRuleSchema = z.object({
  /** Unique within the addon, stable for the life of the rule. */
  id: z.string().min(1),
  kindId: z.string().min(1),
  name: z.string(),
  enabled: z.boolean(),
  /** `null` = a house rule (a kind of level `admin`). */
  ownerUserId: z.string().min(1).nullable(),
  config: z.record(z.string(), z.unknown()),
  /** Grows with every stored change; `ifRev` of a save is compared with it. */
  rev: z.number().int().nonnegative(),
  /** EVERY notification target the rule sends to, wherever `config` keeps it. */
  targetIds: z.array(z.string().min(1)),
  /** One line for the list, in the asked language. */
  summary: z.string().optional(),
  /** Shown, never changed through the front door. */
  readOnly: z.boolean().optional(),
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
  z.object({ status: z.literal('refused'), code: z.string().min(1), message: z.string() }),
])
export type RuleChangeResult = z.infer<typeof RuleChangeResultSchema>

export const ListRuleKindsInputSchema = z.object({ locale: LocaleSchema.optional() })
export type ListRuleKindsInput = z.infer<typeof ListRuleKindsInputSchema>

export const ListSourceRulesInputSchema = z.object({
  kindId: z.string().min(1).optional(),
  /**
   * Only this person's rules, a `one-per-person` rule they never saved included (with the kind's
   * defaults and `rev: 0`). Absent: every stored rule.
   */
  ownerUserId: z.string().min(1).optional(),
  /** The language of `summary`. */
  locale: LocaleSchema.optional(),
})
export type ListSourceRulesInput = z.infer<typeof ListSourceRulesInputSchema>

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
  config: z.record(z.string(), z.unknown()),
})
export type SaveSourceRuleInput = z.infer<typeof SaveSourceRuleInputSchema>

export const TestSourceRuleInputSchema = z.object({
  kindId: z.string().min(1),
  ownerUserId: z.string().min(1).nullable(),
  config: z.record(z.string(), z.unknown()),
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
    /** A failed read THROWS: an empty list means there is no rule. */
    listRules: method(ListSourceRulesInputSchema, z.array(SourceRuleSchema).readonly(), {
      auth: 'admin',
    }),
    /** Store a new rule or a changed one, for the named owner. */
    saveRule: method(SaveSourceRuleInputSchema, RuleChangeResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Switch one rule on or off. */
    setRuleEnabled: method(
      z.object({ id: z.string().min(1), enabled: z.boolean() }),
      RuleChangeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Delete one rule. */
    deleteRule: method(z.object({ id: z.string().min(1) }), RuleChangeResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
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
