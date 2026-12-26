import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { LocaleSchema } from '../i18n/locales.js'
import { RuleDeliverySchema } from '../notification/keep-in-front.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import {
  RuleChangeResultSchema,
  RuleKindSchema,
  RuleTargetsSchema,
  SourceRuleSchema,
} from './notification-source.cap.js'

/**
 * `app-rules` (planning#1504): the ONE door to the notification rules of every addon. The hub
 * reads the `notification-source` providers, decides who may see and change what BEFORE a provider
 * is called, and names an addon that does not answer.
 *
 * - The caller is the signed session, never an input field.
 * - A person sees and changes the rules they own, of `personal` kinds whose feature they hold.
 *   Somebody else's rule is answered `not-found`, exactly like one that does not exist.
 * - An administrator sees and changes all, and may name another `ownerUserId` for a new rule.
 * - A house rule (no owner) is changed by administrators only. A person sees it, read-only, when
 *   its kind is `readable`, they may use the kind and they see every device the rule names. Its
 *   targets are other people's: they are answered `not-shown` and taken out of its `config`.
 * - A rule names only notification targets its owner may use, and devices its owner sees, now.
 * - A device credential, a share link and any token that is not a person or an administrator are
 *   refused with FORBIDDEN.
 *
 * Every refusal of a change is an answer (`AppRuleChangeResult`), so a form can show it.
 */

/**
 * The `code` of every refusal the front door itself gives, each with a text in the asked language.
 * An app shows `message` and needs a code only where it does something else with it.
 */
export const APP_RULE_REFUSAL_CODES = [
  'unavailable',
  'unknown-addon',
  'unknown-kind',
  'cannot-create',
  'already-exists',
  'cannot-test',
  'read-only',
  'rule-unreadable',
  'owner-not-allowed',
  'owner-fixed',
  'owner-not-taken',
  'unknown-owner',
  'users-unreadable',
  'target-not-allowed',
  'targets-unreadable',
  'device-not-visible',
  'devices-unreadable',
  'bad-answer',
] as const
export type AppRuleRefusalCode = (typeof APP_RULE_REFUSAL_CODES)[number]

/**
 * `partial`: the addon answered, and some of its kinds or rules could not be read or judged; the
 * others are there. `unavailable`: it did not answer in time, or nothing of its answer was readable. Neither
 * is ever "no rules".
 */
export const AppRuleSourceStatusSchema = z.object({
  addonId: z.string(),
  status: z.enum(['ok', 'partial', 'unavailable']),
  /** With `partial`: how many were left out. */
  skipped: z.number().int().positive().optional(),
  /** For an administrator, the ids of the ones left out, as far as they have one. */
  skippedIds: z.array(z.string()).optional(),
})
export type AppRuleSourceStatus = z.infer<typeof AppRuleSourceStatusSchema>

export const AppRuleSourceSchema = AppRuleSourceStatusSchema.extend({
  /** The kinds the caller may use; empty while the addon is unavailable. */
  kinds: z.array(RuleKindSchema),
})
export type AppRuleSource = z.infer<typeof AppRuleSourceSchema>

/** A notification target the owner of a rule may use. */
export const AppRuleTargetOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  /** What kind of target it is, for an icon. */
  kindId: z.string().optional(),
  /**
   * Whether the target is switched on; one that is off receives nothing. Absent: not known. A
   * screen then claims nothing: absent is not "on".
   */
  enabled: z.boolean().optional(),
})
export type AppRuleTargetOption = z.infer<typeof AppRuleTargetOptionSchema>

export const AppRuleSourcesSchema = z.object({
  sources: z.array(AppRuleSourceSchema),
  /**
   * The targets a form offers for this owner: the ones that could be read, so it may be incomplete.
   * An id that is missing here says nothing about that target: only a present `knownTargets` says
   * that one is gone. `save` judges a target that is ADDED against the same set, and one it cannot
   * find while some could not be read is refused as `targets-unreadable`, never as not allowed.
   * `null`: there is nothing to offer because targets could not be read. An empty list: every
   * target was read and none is for this owner.
   */
  targetOptions: z.array(AppRuleTargetOptionSchema).nullable(),
})
export type AppRuleSources = z.infer<typeof AppRuleSourcesSchema>

/**
 * Where a rule sends, as a screen is told. `not-shown`: it may send somewhere, and where is not
 * told to this person. Only the front door says it: from an addon it makes the rule unreadable, and
 * a save that sends it for a target field is refused.
 */
export const AppRuleTargetsSchema = z.discriminatedUnion('kind', [
  ...RuleTargetsSchema.options,
  z.object({ kind: z.literal('not-shown') }),
])
export type AppRuleTargets = z.infer<typeof AppRuleTargetsSchema>

/** A notification target a rule names, as it is now. */
export const AppRuleKnownTargetSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  /** One that is switched off receives nothing. */
  enabled: z.boolean(),
})
export type AppRuleKnownTarget = z.infer<typeof AppRuleKnownTargetSchema>

/**
 * The targets in `targets.ids`, with their names and whether they are switched on.
 *
 * - PRESENT: it is about every id of the rule. An id of `targets.ids` that is missing here is gone:
 *   that target does not exist any more. It never means anything else.
 * - ABSENT: nothing is known about any of them, and a screen claims nothing. It is left out as a
 *   whole, never by single entries: when the caller may not see one of the targets, when one could
 *   not be read, and when `targets` names none (`own-devices`, `not-shown`).
 *
 * So "nothing is sent" may be said of `targets.ids: []`, always, and of a rule whose `knownTargets`
 * is present with every id switched off or gone.
 */
const KnownTargetsField = z.array(AppRuleKnownTargetSchema).optional()

export const AppRuleSchema = SourceRuleSchema.extend({
  targets: AppRuleTargetsSchema,
  knownTargets: KnownTargetsField,
  /** The addon the rule belongs to; with `id` it names the rule. */
  addonId: z.string(),
  /** The owner's name, for an administrator. Absent when it is not known. */
  ownerName: z.string().optional(),
})
export type AppRule = z.infer<typeof AppRuleSchema>

export const AppRuleListSchema = z.object({
  rules: z.array(AppRuleSchema),
  sources: z.array(AppRuleSourceStatusSchema),
})
export type AppRuleList = z.infer<typeof AppRuleListSchema>

const ChangedRuleSchema = SourceRuleSchema.extend({ knownTargets: KnownTargetsField })
const [SavedSchema, DoneSchema, InvalidSchema, ConflictSchema, NotFoundSchema, RefusedSchema] =
  RuleChangeResultSchema.options

/**
 * The answer of every change at the door: the addon's own (`RuleChangeResult`), and the rule in it
 * carries the same `knownTargets` as `list`.
 */
export const AppRuleChangeResultSchema = z.discriminatedUnion('status', [
  SavedSchema.extend({ rule: ChangedRuleSchema }),
  DoneSchema,
  InvalidSchema,
  ConflictSchema.extend({ rule: ChangedRuleSchema }),
  NotFoundSchema,
  RefusedSchema,
])
export type AppRuleChangeResult = z.infer<typeof AppRuleChangeResultSchema>

/** The language of the answer: its issues, its refusal and the rule's `summary`. */
const ChangeLocale = LocaleSchema.optional()

const RuleRefSchema = z.object({
  addonId: z.string().min(1),
  id: z.string().min(1),
  locale: ChangeLocale,
})

const OwnerField = z
  .string()
  .min(1)
  .optional()
  .describe('Administrators only: the person the rule is for. Absent: the caller.')

export const SaveAppRuleInputSchema = z.object({
  addonId: z.string().min(1),
  kindId: z.string().min(1),
  /** Absent: a new rule. */
  id: z.string().min(1).optional(),
  /** Save only when the stored `rev` is this one; otherwise the answer is `conflict`. */
  ifRev: z.number().int().nonnegative().optional(),
  ownerUserId: OwnerField,
  name: z.string().max(200),
  enabled: z.boolean(),
  /** Absent: keep what is stored (a new rule follows its kind); `{}`: back to the kind's default. */
  delivery: RuleDeliverySchema.optional(),
  /**
   * Merged by top-level key over the stored `config` (over the kind's `defaults` for a new rule):
   * an absent key keeps its value, `null` clears an optional one. A client that cannot draw a
   * field therefore cannot erase it.
   */
  config: z.record(z.string(), z.unknown()),
  locale: ChangeLocale,
})
export type SaveAppRuleInput = z.infer<typeof SaveAppRuleInputSchema>

export const appRulesCapability = {
  name: 'app-rules',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** The rule kinds of every addon the caller may use, and the targets the owner may use. */
    listSources: method(
      z.object({ locale: LocaleSchema.optional(), ownerUserId: OwnerField }),
      AppRuleSourcesSchema,
      {
        auth: 'protected',
        caller: 'required',
        role: 'baseline',
      },
    ),
    /**
     * The caller's rules and the house rules they may read; every rule for an administrator.
     * `sources` names to a person exactly the addons `listSources` shows them.
     */
    list: method(
      z.object({
        addonId: z.string().min(1).optional(),
        /** Only the rules the caller owns, for an administrator too (an app's own page). */
        mine: z.boolean().optional(),
        locale: LocaleSchema.optional(),
      }),
      AppRuleListSchema,
      { auth: 'protected', caller: 'required', role: 'baseline' },
    ),
    /** Create a rule, or change one the caller may change. */
    save: method(SaveAppRuleInputSchema, AppRuleChangeResultSchema, {
      kind: 'mutation',
      auth: 'protected',
      caller: 'required',
      role: 'baseline',
    }),
    /** Switch one rule on or off. */
    setEnabled: method(RuleRefSchema.extend({ enabled: z.boolean() }), AppRuleChangeResultSchema, {
      kind: 'mutation',
      auth: 'protected',
      caller: 'required',
      role: 'baseline',
    }),
    /** Delete one rule. */
    delete: method(RuleRefSchema, AppRuleChangeResultSchema, {
      kind: 'mutation',
      auth: 'protected',
      caller: 'required',
      role: 'baseline',
    }),
    /** Send now, once, what a rule with this `config` would send. Nothing is stored. */
    test: method(
      z.object({
        addonId: z.string().min(1),
        kindId: z.string().min(1),
        ownerUserId: OwnerField,
        config: z.record(z.string(), z.unknown()),
        locale: ChangeLocale,
      }),
      AppRuleChangeResultSchema,
      { kind: 'mutation', auth: 'protected', caller: 'required', role: 'baseline' },
    ),
    /** A person was deleted: tell every addon to remove their rules. */
    removeUser: method(
      z.object({ userId: z.string().min(1) }),
      z.object({ unavailable: z.array(z.string()) }),
      { kind: 'mutation', auth: 'admin' },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.UI_PLUMBING },
} as const satisfies CapabilityDefinition

export type IAppRulesProvider = InferProvider<typeof appRulesCapability>
