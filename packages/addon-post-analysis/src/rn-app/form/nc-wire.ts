/**
 * nc-wire — the notification-rules wire shapes the form model reads. Every schema the cap declares
 * is the SHARED one (`@dominevo/types/client`); only what the cap does not publish as a value
 * (the digest rule, the viewer's `readOnly` extensions, the per-item tolerant parsers) is declared here.
 */
import { z } from 'zod'
import {
  AttachmentMediaTypeSchema,
  LocaleSchema,
  StoredKeepInFrontMinSchema,
  StoredNcTargetOverridesSchema,
  TimelapseRuleSchema,
  NC_AUDIO_DBFS_FLOOR,
  NC_COMMAND_ACTOR_KINDS,
  NC_COMMAND_OUTCOMES,
  NC_CONFIRM_DEFAULT_MAX_IMAGE_PX,
  NC_CONFIRM_DEFAULT_TIMEOUT_MS,
  NC_CONFIRM_MAX_TIMEOUT_MS,
  NC_CONFIRM_MIN_TIMEOUT_MS,
  NC_DEFAULT_SNOOZE_MINUTES,
  NC_GROUP_WITHIN_MAX_SEC,
  NC_SNOOZE_MAX_MINUTES,
  NC_SNOOZE_PAYLOAD_KEY_MAX,
  NC_SNOOZE_PAYLOAD_MATCH_MAX_KEYS,
  NC_SNOOZE_PAYLOAD_VALUE_MAX,
  NcActionIdSchema,
  NcAudioConditionSchema,
  NcConditionDescriptorSchema,
  NcConditionsSchema,
  NcConfirmExpectSchema,
  NcConfirmSchema,
  NcDeliverySchema,
  NcDeviceReadingConditionSchema,
  NcDeviceStateConditionSchema,
  NcHookActionIdsSchema,
  NcLinkedCameraModeSchema,
  NcMediaImageSchema,
  NcMediaPolicySchema,
  NcOccupancyConditionSchema,
  NcPlateMatcherSchema,
  NcRuleActionsSchema,
  NcRuleClearableKeySchema,
  NcRuleInputSchema,
  NcRuleKindSchema,
  NcRuleNotificationButtonSchema,
  NcRulePatchSchema,
  NcRuleSchema,
  NcRuleTargetSchema,
  NcSceneConditionSchema,
  NcScheduleSchema,
  NcScheduleWindowSchema,
  NcSnoozeInputSchema,
  NcSnoozePayloadMatchSchema,
  NcSnoozeSchema,
  NcSnoozeScopeSchema,
  NcStateSummarySplitSchema,
  NcSystemEventConditionSchema,
  NcSystemEventDeliveryModeSchema,
  NcSystemEventDeliverySchema,
  NcSystemEventKindSchema,
  NcTargetAttachmentSchema,
  NcTargetOverrideSchema,
  NcTargetOverridesSchema,
  TagIdsFieldSchema,
  TagsFieldSchema,
  NcTaxonomyEntrySchema,
  NcTaxonomySchema,
  NcTemplateFamilySchema,
  NcTemplateFieldSchema,
  NcTemplateVarContextSchema,
  NcTemplateVarDescriptorSchema,
  NcTemplateVarGroupSchema,
  NcTemplateVarKindSchema,
  NcThrottleGranularitySchema,
  NcThrottleSchema,
  NcZoneConditionSchema,
  NotificationFieldSchema,
  TargetKindAttachmentsCapsSchema,
  TargetKindCapsSchema,
  TargetKindLevelSchema,
  TargetKindSchema,
  TargetKindTextCapsSchema,
  TargetSchema,
} from '@dominevo/types/client'

export {
  NC_AUDIO_DBFS_FLOOR,
  NC_COMMAND_ACTOR_KINDS,
  NC_COMMAND_OUTCOMES,
  NC_CONFIRM_DEFAULT_MAX_IMAGE_PX,
  NC_CONFIRM_DEFAULT_TIMEOUT_MS,
  NC_CONFIRM_MAX_TIMEOUT_MS,
  NC_CONFIRM_MIN_TIMEOUT_MS,
  NC_DEFAULT_SNOOZE_MINUTES,
  NC_GROUP_WITHIN_MAX_SEC,
  NC_SNOOZE_MAX_MINUTES,
  NC_SNOOZE_PAYLOAD_KEY_MAX,
  NC_SNOOZE_PAYLOAD_MATCH_MAX_KEYS,
  NC_SNOOZE_PAYLOAD_VALUE_MAX,
  NcActionIdSchema,
  NcAudioConditionSchema,
  NcConditionDescriptorSchema,
  NcConditionsSchema,
  NcConfirmExpectSchema,
  NcConfirmSchema,
  NcDeliverySchema,
  NcDeviceReadingConditionSchema,
  NcDeviceStateConditionSchema,
  NcHookActionIdsSchema,
  NcLinkedCameraModeSchema,
  NcMediaImageSchema,
  NcMediaPolicySchema,
  NcOccupancyConditionSchema,
  NcPlateMatcherSchema,
  NcRuleActionsSchema,
  NcRuleClearableKeySchema,
  NcRuleInputSchema,
  NcRuleKindSchema,
  NcRuleNotificationButtonSchema,
  NcRulePatchSchema,
  NcRuleSchema,
  NcRuleTargetSchema,
  NcSceneConditionSchema,
  NcScheduleSchema,
  NcScheduleWindowSchema,
  NcSnoozeInputSchema,
  NcSnoozePayloadMatchSchema,
  NcSnoozeSchema,
  NcSnoozeScopeSchema,
  NcStateSummarySplitSchema,
  NcSystemEventConditionSchema,
  NcSystemEventDeliveryModeSchema,
  NcSystemEventDeliverySchema,
  NcSystemEventKindSchema,
  NcTargetAttachmentSchema,
  NcTargetOverrideSchema,
  NcTargetOverridesSchema,
  NcTaxonomyEntrySchema,
  NcTaxonomySchema,
  NcTemplateFamilySchema,
  NcTemplateFieldSchema,
  NcTemplateVarContextSchema,
  NcTemplateVarDescriptorSchema,
  NcTemplateVarGroupSchema,
  NcTemplateVarKindSchema,
  NcThrottleGranularitySchema,
  NcThrottleSchema,
  NcZoneConditionSchema,
  NotificationFieldSchema,
  TargetKindAttachmentsCapsSchema,
  TargetKindCapsSchema,
  TargetKindLevelSchema,
  TargetKindSchema,
  TargetKindTextCapsSchema,
  TargetSchema,
}

// ── Geometry (mirrors @dominevo/types mask-shape.ts) ───────────────────────

/** A normalized 0..1 point (top-left origin). */
export const NcMaskPointSchema = z.object({ x: z.number(), y: z.number() })
export type NcMaskPoint = z.infer<typeof NcMaskPointSchema>

/** Free polygon — an ordered list of normalized vertices. Personal-rule zones. */
export const NcMaskPolygonShapeSchema = z.object({
  kind: z.literal('polygon'),
  points: z.array(NcMaskPointSchema),
})
export type NcMaskPolygonShape = z.infer<typeof NcMaskPolygonShapeSchema>

// ── Rule domain (mirrors notification-rules.cap.ts + A1 additive fields) ────

/** The trigger/urgency of a rule — which persistence moment evaluates it. */
export type NcDelivery = z.infer<typeof NcDeliverySchema>

/**
 * The stable NC vocabulary over infrastructure/liveness events (mirrors the
 * cap's `NcSystemEventKindSchema` MEMBER FOR MEMBER, legacy tail included).
 *
 * A rule is parsed PER RULE: a kind this build cannot decode does not cost the
 * condition one field, it costs the operator the WHOLE rule — `safeParse` fails
 * and the rule disappears from the list. So the enum carries everything the hub
 * can serve, and the AUTHORABLE subset (what the editor offers) is a separate
 * list in `rule-editor.ts`.
 */
export type NcSystemEventKind = z.infer<typeof NcSystemEventKindSchema>

/** How a settled command can be filtered (D1022). Mirrors `NC_COMMAND_OUTCOMES`. */
export type NcSystemEventCondition = z.infer<typeof NcSystemEventConditionSchema>

/** One weekly activation window. */
export type NcScheduleWindow = z.infer<typeof NcScheduleWindowSchema>

/** Weekly schedule — OR of windows; absence on the rule = always active. */
export type NcSchedule = z.infer<typeof NcScheduleSchema>

/**
 * How a `device-events` / `system` rule speaks (D647): a notification per
 * event (`instant`, the only behaviour before D647), or a STATE SUMMARY sent
 * when each window of `schedule` CLOSES — the current state of its kinds, and
 * nothing at all when there is nothing to report. The alarm stays instant.
 */
export type NcSystemEventDeliveryMode = z.infer<typeof NcSystemEventDeliveryModeSchema>

/**
 * How a summary window is SENT (D698): `rule` (absent) = one message with every
 * category; `section` = one notification per category with something to say.
 */
export type NcStateSummarySplit = z.infer<typeof NcStateSummarySplitSchema>

export type NcSystemEventDelivery = z.infer<typeof NcSystemEventDeliverySchema>

/**
 * Fuzzy plate matcher (OCR noise makes exact match useless).
 *
 * `values` HAS NO `.min(1)`, and that absence is the contract: an EMPTY list
 * means **any plate the pipeline could read** — the switch that says the rule is
 * about vehicles that were IDENTIFIED rather than merely seen. A subject
 * carrying no plate still fails.
 *
 * The `.min(1)` this mirror used to carry did not merely make that state
 * unauthorable from the phone — `safeParse` FAILED on such a rule, and a rule
 * that fails to parse is dropped from the list entirely (see
 * {@link NcListRulesResultSchema}). A rule the admin UI authored as "any
 * readable plate" was invisible on the phone, not merely uneditable.
 */
export type NcPlateMatcher = z.infer<typeof NcPlateMatcherSchema>

/**
 * Admin-zone membership condition (zone IDs as stamped by the ZoneEngine).
 *
 * `match` is READ, never written: the any/all quantifier left both editors on
 * 2026-10-01 (a zone is simply included or excluded), and the hub reads an
 * absent one as any. It stays optional here so a stored rule still parses —
 * no `.default()`, which would make every re-save WRITE the key.
 */
export type NcZoneCondition = z.infer<typeof NcZoneConditionSchema>

/**
 * Gate on ANOTHER device's current state — the alarm armed, a switch on.
 * Mirrored the moment the cap gained it: an unmirrored field is STRIPPED when
 * the rule is saved from the phone, which is how this rule set once lost its
 * media policy.
 */
export type NcDeviceStateCondition = z.infer<typeof NcDeviceStateConditionSchema>

/**
 * Gate on ANOTHER device's NUMBER — "only while it rains". Read-only on the phone,
 * and it round-trips because the shared `NcConditionsSchema` carries it.
 */
export type NcDeviceReadingCondition = z.infer<typeof NcDeviceReadingConditionSchema>

/**
 * Gate on a SCENE's state — "only while the bin is still out".
 *
 * A GATE, not a trigger: it narrows a rule that already has one, exactly like
 * `deviceState` above and unlike `occupancy` / `audio`, which discriminate what
 * their rule fires on.
 *
 * `sceneId` is the scene monitor's uuid; `latched` ABSENT means "follow the
 * scene's own `emit` setting", which is a third, authorable state and not a
 * missing boolean — so it must round-trip as absent rather than being
 * normalised to `false`.
 *
 * Mirrored the moment the cap gained it: an unmirrored field is STRIPPED when
 * the rule is saved from the phone, which is how this rule set once lost its
 * media policy and then every occupancy condition after it.
 */
export type NcSceneCondition = z.infer<typeof NcSceneConditionSchema>

/**
 * A ZoneAnalytics count edge — "the driveway became occupied by 2 people and
 * stayed that way for 15 seconds". Rides the existing `device-event` delivery.
 *
 * The five fields only mean anything as a SET (a threshold without its op is
 * not a condition), which is why the widget edits them together. Defaults
 * mirror `NcOccupancyConditionSchema` verbatim — an untouched sub-field must
 * author exactly what the hub would have applied.
 */
export type NcOccupancyCondition = z.infer<typeof NcOccupancyConditionSchema>

/**
 * The dBFS floor the analyzer reports on digital silence (mirrors the cap's
 * `NC_AUDIO_DBFS_FLOOR`).
 *
 * The scale is dBFS and it is NEGATIVE-GOING: `0` is full scale and silence
 * reads as a large negative number. A control that let an operator author `60`
 * meaning "quite loud" would write a threshold no sample can ever reach, and
 * the rule would look broken rather than mis-configured — so the bound is here,
 * on the schema, and the widget clamps to it.
 */
export type NcAudioCondition = z.infer<typeof NcAudioConditionSchema>

/** The P1 condition set — a flat AND of groups; absent group = pass. */
export type NcConditions = z.infer<typeof NcConditionsSchema>

/** One delivery target: a `notification-output` Target ref + passthrough params. */
export type NcRuleTarget = z.infer<typeof NcRuleTargetSchema>

/**
 * The notification's PICTURE (mirrors `NcMediaImageSchema`, D897): one mode,
 * rendered by the hub at send time from the clean frame of the moment.
 *  - `clean` — the whole scene (the default)
 *  - `crop`  — the subject cut out of the frame
 *  - `none`  — no picture
 * Nothing is drawn on it (D1249).
 */
export type NcMediaImage = z.infer<typeof NcMediaImageSchema>

/**
 * How a SENSOR notification shows the cameras linked to the sensor (mirrors
 * `NcLinkedCameraModeSchema`): `mosaic` = one composed image, `each` = one
 * image per camera where the notifier has room for them all, else the composed one.
 * Absent = the hub's `linkedCamerasDefault` setting, read by the hub — never a default here.
 */
export type NcLinkedCameraMode = z.infer<typeof NcLinkedCameraModeSchema>

/** Stream profile the footage is cut from (mirrors `CamProfileSchema`). */
export const NcCamProfileSchema = z.enum(['high', 'mid', 'low'])
export type NcCamProfile = z.infer<typeof NcCamProfileSchema>

/**
 * Media attachment policy. Mirrors the cap's `NcMediaPolicySchema` IN FULL —
 * it deliberately did not, and because Zod strips unknown keys the viewer used
 * to read a rule, drop `gif`/`clip`/`profile` on the way in,
 * and write them back missing on the way out. Every optional field here is
 * absent-means-default, so a rule the operator never touched round-trips byte
 * identical.
 */
export type NcMediaPolicy = z.infer<typeof NcMediaPolicySchema>

/** Cooldown GRANULARITY over the subject's class (mirrors
 *  `NcThrottleGranularitySchema`). Absent = `per-class` since 2026-10-01 (the
 *  hub's operator default, D36's dated note) — it used to read as `shared`.
 *  The viewer authors no control for this field; it only preserves whatever a
 *  rule already carries (`rule-editor.ts`), so a rule created HERE stays
 *  absent and inherits the hub's default unchanged. */
export type NcThrottleGranularity = z.infer<typeof NcThrottleGranularitySchema>

/** Throttle — cooldown survives restarts. */
export type NcThrottle = z.infer<typeof NcThrottleSchema>

// ── Snooze bounds (mirrors the cap's own hoisted block) ────────────────────
//
// Declared HERE rather than in the snooze section below, exactly as the cap
// declares them: the rule schema bounds its `snoozeOptions` on the ceiling, and
// a Zod schema is built at module init — a const declared further down is in
// its temporal dead zone by then.

/** Hard ceiling on a window (24h). A snooze that could not expire would be an
 *  outage the operator asked for once and forgot. */
export const NC_SNOOZE_OPTIONS_MAX = 4

export const NcNotificationActionIconSchema = z.enum([
  'acknowledge',
  'dismiss',
  'silence',
  'snooze',
  'view',
  'play',
  'open',
  'close',
  'lock',
  'unlock',
  'arm',
  'arm-home',
  'arm-away',
  'arm-night',
  'disarm',
  'light',
  'alert',
  'camera',
])
export type NcNotificationActionIcon = z.infer<typeof NcNotificationActionIconSchema>

/** The hub's bounds on an actions block, shared with the editor's validator
 *  (`rule-action-form.ts`) so the two cannot disagree. */
export const NC_ACTION_BUTTON_ID_MAX = 64
export const NC_ACTION_BUTTON_LABEL_MAX = 40
export const NC_ACTION_BUTTONS_MAX = 8

/** Most Actions one hook edge may start (the schema's `.max(4)`). */
export const NC_HOOK_ACTIONS_MAX = 4

/** One Action id. The centre runs the Action; the rule only names it. */
export type NcHookActionIds = z.infer<typeof NcHookActionIdsSchema>

/** A notification button that runs one Action, by id. */
export type NcRuleNotificationButton = z.infer<typeof NcRuleNotificationButtonSchema>

/**
 * What a rule runs, by hook edge, plus its notification buttons:
 * `onActivation` / `onDeactivation` (the rule switched on / off), `onTrigger`
 * (a positive / raised match), `onTriggerOff` (a clear / leave match).
 */
export type NcRuleActions = z.infer<typeof NcRuleActionsSchema>

// ── AI confirm gate (mirrors notification-rules.cap.ts ~1046-1107) ─────────
//
// `NcConfirmExpectSchema` / `NcConfirmSchema` and their constants, copied field
// for field INCLUDING the `.default()`s: a parsed confirm always carries
// `enabled`, `timeoutMs`, `onTimeout` and `maxImagePx`, exactly as the hub's
// parse does, so an edit re-emits what the hub stored.

export type NcConfirmExpect = z.infer<typeof NcConfirmExpectSchema>

/** A vision model judges the picture about to ship. Fail-open by default. */
export type NcConfirm = z.infer<typeof NcConfirmSchema>

/** `{{var}}` templating over camera/class/label/zones/confidence/time. */
export const NcRuleTemplateSchema = z.object({
  title: z.string().max(500).optional(),
  body: z.string().max(2000).optional(),
})
export type NcRuleTemplate = z.infer<typeof NcRuleTemplateSchema>

/** Which picture kind one target receives (#487). */
export type NcTargetAttachment = z.infer<typeof NcTargetAttachmentSchema>

/**
 * One target's own settings (#487, D1032) — the base rule of every delivery.
 * Mirrored so an edit from the phone carries them through untouched; the app
 * does not author them yet.
 */
export type NcTargetOverride = z.infer<typeof NcTargetOverrideSchema>

/** Per-target settings keyed by target id (#487). */
export type NcTargetOverrides = z.infer<typeof NcTargetOverridesSchema>

export type NcRuleInput = z.infer<typeof NcRuleInputSchema>

/**
 * Partial patch for `updateRule` — any subset of the input fields, with NO
 * defaults.
 *
 * **Hand-written, and NOT `NcRuleInputSchema.partial()`.** Zod 4 `.partial()`
 * KEEPS the inner `.default()`, so the derived schema parsed `{ name: 'x' }`
 * into six keys — `enabled`, `conditions`, `media`, `throttle` and `priority`
 * materialised out of nothing. That is commit `e0921ac6e`, found in production
 * on 2026-08-12, where the hub's merge (`{ ...existing, ...patch }`) wrote the
 * resurrected defaults over the rule and a camera- and zone-scoped rule
 * silently became one that matched everything.
 *
 * The hub's own `NcRulePatchSchema` was fixed then and parses `{ name }` to one
 * key. THIS mirror was not, and had drifted into disagreeing with the thing it
 * mirrors: nothing parsed a patch through it here (the editor sends a full
 * input and the hub re-parses), so the bug was latent rather than live — which
 * is exactly how it would have been rediscovered, by the first call site that
 * started using it as a patch schema. `notification-center.spec.ts` now pins
 * the one-key round trip for this schema and for the digest one beside it.
 */
export type NcRulePatch = z.infer<typeof NcRulePatchSchema>

/**
 * Mirror of the hub's `NcRuleClearableKeySchema` — keys `nc.updateRule` may empty.
 * `waitForEnhancement` and `groupIdleSec` are RETIRED (D692) but the hub still
 * accepts them, and the server's mirror guard compares sets, so they stay.
 */
export type NcRuleClearableKey = z.infer<typeof NcRuleClearableKeySchema>

/** A persisted rule. */
export type NcRule = z.infer<typeof NcRuleSchema>

/** A rule as served to the viewer — carries the server's `readOnly` verdict
 *  (admin/global rules are read-only in the viewer; personal rules editable). */
export const NcViewerRuleSchema = NcRuleSchema.extend({ readOnly: z.boolean() })
export type NcViewerRule = z.infer<typeof NcViewerRuleSchema>

// ── The rule's AI section (mirrors the addon's `rule-ai.ts`) ────────────────
//
// A SIDE TABLE on the hub, keyed by rule id, read and written through its own
// pair of bridge actions — NOT a field on `NcRule`. The addon's reason is worth
// repeating here because it decides how this app has to save: `NcRule` lives in
// `@dominevo/types`, which the addon resolves from the `@dominevo/server`
// closure at runtime, so a new key on `NcRuleInputSchema` is silently STRIPPED
// at save until a framework train lands. The AI block lives in the addon
// instead, which is why `nc.setRuleAi` is a second call after the rule save and
// not part of it.
//
// A viewer-local mirror for the same reason every schema in this file is one:
// this app ships on a THIRD train (EAS OTA) and must tolerate a hub that is
// ahead of it. Zod strips unknown keys, so a field a newer hub grew is invisible
// here — and `nc.setRuleAi` takes the WHOLE section rather than a diff, so a
// field this build cannot see would be dropped on save. That is the one place
// this mirror is not free, and it is why every field the hub declares today is
// mirrored below even where this app does not author it (`maxImagePx`,
// `timeoutMs` ride through an edit untouched).

/** The answer's language. The hub's `NC_LANGUAGES`, member for member. */
export const NcRuleAiLanguageSchema = LocaleSchema
export type NcRuleAiLanguage = z.infer<typeof NcRuleAiLanguageSchema>

/** The bounds the hub enforces on the word cap (`NC_RULE_AI_WORDS_MIN/MAX`). */
export const NC_RULE_AI_WORDS_MIN = 12
export const NC_RULE_AI_WORDS_MAX = 120

/**
 * The AI section of one ordinary rule.
 *
 * No `.default()` anywhere, exactly as the hub declares it: the block is frozen
 * onto a durable outbox row at enqueue, and a default materialised at parse
 * time would be a number the operator never chose pinned onto a row for days.
 * Absence means "the hub's own fallback, whatever it is on the day the row
 * drains" — which is what keeps this app correct against a hub it is older than.
 */
export const NcRuleAiSchema = z.object({
  enabled: z.boolean(),
  profileId: z.string().optional(),
  /** The operator's own QUESTION. It replaces the question and never the
   *  contract: the answer schema and the anti-injection clauses live in the
   *  system turn the hub builds, where nothing authorable reaches them. */
  prompt: z.string().max(2_000).optional(),
  language: NcRuleAiLanguageSchema.optional(),
  /** Absent = derived from the delivery TARGET's declared body budget. */
  maxWords: z.number().int().min(NC_RULE_AI_WORDS_MIN).max(NC_RULE_AI_WORDS_MAX).optional(),
  maxImagePx: z.number().int().min(64).max(2_048).optional(),
  timeoutMs: z.number().int().min(1_000).max(30_000).optional(),
})
export type NcRuleAi = z.infer<typeof NcRuleAiSchema>

/** `nc.getRuleAi` — the sections of the rules the caller may see. A rule with
 *  no section is simply ABSENT from the list, never a disabled row. */
export const NcRuleAiSectionSchema = z.object({ ruleId: z.string(), ai: NcRuleAiSchema })
export type NcRuleAiSection = z.infer<typeof NcRuleAiSectionSchema>

export const NcGetRuleAiResultSchema = z.object({ sections: z.array(NcRuleAiSectionSchema) })
export type NcGetRuleAiResult = z.infer<typeof NcGetRuleAiResultSchema>

/** One vision profile a section may be pinned to (`nc.listAiProfiles`). The hub
 *  narrows the list to the ENABLED, VISION-CAPABLE rows — a vision call against
 *  a text profile is refused there, never degraded. */
export const NcAiProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  model: z.string(),
})
export type NcAiProfile = z.infer<typeof NcAiProfileSchema>

export const NcListAiProfilesResultSchema = z.object({ profiles: z.array(NcAiProfileSchema) })
export type NcListAiProfilesResult = z.infer<typeof NcListAiProfilesResultSchema>

// ── Condition catalog (mirrors NcConditionDescriptorSchema + A1 polygonDraw) ─

export type NcConditionDescriptor = z.infer<typeof NcConditionDescriptorSchema>

// ── Picker taxonomy (mirrors @dominevo/types catalogs/nc-taxonomy.ts) ───────
//
// The fixed class/label vocabulary the rule editor renders as pickers instead
// of free text. Served ADDITIVELY on the getConditionCatalog response, so it is
// `.optional()` here — a stale hub that predates the field still validates and
// the editor falls back to free-text tag inputs.

export type NcTaxonomyEntry = z.infer<typeof NcTaxonomyEntrySchema>

export type NcTaxonomy = z.infer<typeof NcTaxonomySchema>

// ── Target domain (mirrors notification-output.cap.ts) ─────────────────────

/** A persisted target. `config` holds redacted secrets + the ownership key. */
export type Target = z.infer<typeof TargetSchema>

export type TargetKindLevel = z.infer<typeof TargetKindLevelSchema>

export type TargetKindAttachmentsCaps = z.infer<typeof TargetKindAttachmentsCapsSchema>

/** Which TEXT fields a kind delivers (#483) — a speaker says a title only.
 *  Mirrors the cap's `TargetKindTextCapsSchema`; absent = title AND body. */
export type TargetKindTextCaps = z.infer<typeof TargetKindTextCapsSchema>

/** The message fields a rule can author for a target (mirrors the cap's
 *  `NotificationFieldSchema`), in the order an editor meets them. */
export type NotificationField = z.infer<typeof NotificationFieldSchema>

export type TargetKindCaps = z.infer<typeof TargetKindCapsSchema>

/** A per-kind capability descriptor. `configSchema` is a passthrough tree the
 *  admin FormBuilder consumes; validated as `unknown` at this boundary. */
export type TargetKind = z.infer<typeof TargetKindSchema>

// ── Bridge response envelopes ──────────────────────────────────────────────

/**
 * Rules are parsed PER RULE, and one this build cannot decode is DROPPED rather
 * than fatal.
 *
 * Same boundary, same hazard as the condition catalog below — and worse here,
 * because the loss is the operator's own configuration. `z.array(Rule).parse()`
 * rejects the WHOLE list on one unknown member, and the rule schema mirrors
 * several of the cap's enums by hand (`delivery`, the media policy, the
 * conditions). So the day the hub gains a delivery kind or a media field this
 * build has never heard of, ONE rule using it would empty the entire rules
 * list on the phone.
 *
 * Nothing had hit it yet. It is fixed before something does, because the
 * catalog hit exactly this twice and each time it looked like an empty screen
 * rather than a parse error.
 */
/**
 * THE PER-ELEMENT PARSE, written once.
 *
 * Four list boundaries need it (rules, the condition catalog, snooze windows,
 * and — since the timelapse and digest families reached this app — two more), so
 * a fifth hand-rolled copy of the loop is a fifth place to forget the warning.
 * The behaviour is the contract:
 *
 *  - one undecodable element costs THAT element, never the response;
 *  - the loss is NAMED. A branch that drops work silently reads as "the hub
 *    served nothing", which is exactly how the catalog failure looked twice.
 */
function parsePerItem<T>(items: readonly unknown[], schema: z.ZodType<T>, label: string): T[] {
  const parsed: T[] = []
  const skipped: string[] = []
  for (const item of items) {
    const result = schema.safeParse(item)
    if (result.success) {
      parsed.push(result.data)
      continue
    }
    const id =
      typeof item === 'object' && item !== null && 'id' in item
        ? String((item as { id: unknown }).id)
        : '<unidentified>'
    skipped.push(id)
  }
  if (skipped.length > 0) {
    console.warn(
      `[nc] ${label}: ${skipped.length} item(s) this build cannot decode were skipped: ${skipped.join(', ')}`,
    )
  }
  return parsed
}

export const NcListRulesResultSchema = z.object({
  rules: z
    .array(z.unknown())
    .transform((items) => parsePerItem(items, NcViewerRuleSchema, 'rules')),
})
export type NcListRulesResult = z.infer<typeof NcListRulesResultSchema>

/**
 * The catalog is parsed PER DESCRIPTOR, and one the app does not understand is
 * DROPPED rather than fatal.
 *
 * This boundary has now failed twice the same way. `z.array(Schema).parse()`
 * rejects the whole array on a single unknown member, so when the hub began
 * serving `occupancy` the rule editor lost all of its conditions, and when it
 * began serving `crossingSelect` it lost them again — the app mirrors the cap's
 * schemas locally, so ANY condition the hub adds before the app is rebuilt is
 * an unknown member.
 *
 * Adding the missing name fixes one instance. Dropping the unknown descriptor
 * fixes the class: a condition the app cannot render costs that one condition,
 * and `ConditionField` already returns null for a `valueType` it has no widget
 * for. The count is surfaced so the gap is visible rather than merely survived.
 */
export const NcConditionCatalogResultSchema = z.object({
  catalog: z
    .array(z.unknown())
    .transform((items) => parsePerItem(items, NcConditionDescriptorSchema, 'condition catalog')),
  taxonomy: NcTaxonomySchema.optional(),
})
export type NcConditionCatalogResult = z.infer<typeof NcConditionCatalogResultSchema>

export const NcRuleResultSchema = z.object({ rule: NcRuleSchema })
export type NcRuleResult = z.infer<typeof NcRuleResultSchema>

// ── Template-variable catalog (mirrors notification-rules.cap.ts) ─────────
//
// `NcTemplateVarDescriptorSchema` below is a field-for-field mirror of
// `NcTemplateVarDescriptorSchema` in `@dominevo/types` (the source of
// `NC_TEMPLATE_VARS`) — pinned by the spec that parses the shared catalog
// through it. Resolved from PUBLISHED `node_modules`, per this file's header;
// never imported here directly. A field this mirror does not accept is a
// template variable the picker and the preview silently lose.

/**
 * The rule kinds, as data. Mirrors the cap's `NcRuleKindSchema` (guarded by
 * `scripts/check-nc-mirrors-in-sync.ts`). A `system-event` rule is one of the
 * three families (D637) — `device-events`, `system`, `alarm` — or `mixed`, a
 * stored rule whose kinds span families: derived, read-only, never authored.
 */
export type NcRuleKind = z.infer<typeof NcRuleKindSchema>

/**
 * The kinds a SERVED template-var descriptor may name — the frozen pre-D637
 * five, the cap's `NcTemplateVarKindSchema`. Deliberately NOT
 * {@link NcRuleKindSchema}: the hub serves `system` for every system rule kind
 * and the match widens it (`templateVarKindApplies`). A descriptor enum that
 * lacked a served kind would fail the WHOLE catalog parse; this one accepting
 * exactly the wire's five is what the mirrors guard checks.
 */
export type NcTemplateVarKind = z.infer<typeof NcTemplateVarKindSchema>

/** Which producer renders a template: an ordinary rule, a timelapse, a digest. */
export type NcTemplateFamily = z.infer<typeof NcTemplateFamilySchema>

/** Which text field of that producer. `previewText` is the timelapse frame
 *  caption, `captionText` the digest mosaic caption — both see fewer vars. */
export type NcTemplateField = z.infer<typeof NcTemplateFieldSchema>

export type NcTemplateVarGroup = z.infer<typeof NcTemplateVarGroupSchema>

/**
 * Mirror of `NcTemplateVarDescriptorSchema` in `@dominevo/types` — pinned by
 * the spec that parses the shared catalog through it.
 *
 * `families` / `fields` / `kinds` / `deliveries` / `systemEventKinds` say
 * WHERE the variable has a value; absent = no restriction on that axis.
 * `dynamic` declares a FAMILY of names (`count_<class>`): the descriptor's
 * `name` is the example member.
 */
export type NcTemplateVarDescriptor = z.infer<typeof NcTemplateVarDescriptorSchema>

/** What an editor knows about the field being edited — the picker/preview
 *  context sent to `previewTemplate` and used to filter the catalog. */
export type NcTemplateVarContext = z.infer<typeof NcTemplateVarContextSchema>

/**
 * The draft title/body text sent to `previewTemplate`. Outbound only — this
 * app composes it and the hub never sends it back — so it is a plain named
 * type rather than a parsed schema.
 */
export interface NcTemplatePreviewInput {
  readonly title?: string
  readonly body?: string
}

/** The declared `{{var}}` vocabulary; editors filter it with `templateVarsFor`
 *  semantics client-side (family/field/kind/delivery/systemEventKinds). */
export const NcTemplateCatalogResultSchema = z.object({
  vars: z.array(NcTemplateVarDescriptorSchema),
})
export type NcTemplateCatalogResult = z.infer<typeof NcTemplateCatalogResultSchema>

/** Render a template with example values, through the hub's text catalog. */
export const NcTemplatePreviewResultSchema = z.object({
  title: z.string().nullable(),
  body: z.string().nullable(),
  /** Names the template uses that this context never fills — they render empty. */
  unknown: z.array(z.string()),
})
export type NcTemplatePreviewResult = z.infer<typeof NcTemplatePreviewResultSchema>

// ── Scheduled timelapse (the SHARED schema, not a mirror) ─────────────────
//
// The one rule family whose schema this file does NOT mirror, and deliberately:
// `TimelapseRule` lives in `@dominevo/types` (`notification/timelapse-rule.ts`)
// and the viewer already depends on the package, so mirroring it would be a
// second copy of a shape the server and this app can simply share. It is not the
// exception to the mirroring rule so much as the reason the rule exists — the
// mirrors below exist because those shapes live in a CAP or in an ADDON, on
// trains this app does not ride.
//
// What the app still owns is the TOLERANCE. `z.array(Schema).parse()` rejects
// the whole list on one unknown member, so the list is parsed PER RULE exactly
// like `NcListRulesResultSchema` — a rule this build cannot decode costs that
// one rule, never the screen.

/** A timelapse rule as served to the viewer — carries the server's verdict. */
export const NcViewerTimelapseRuleSchema = TimelapseRuleSchema.extend({
  readOnly: z.boolean(),
})
export type NcViewerTimelapseRule = z.infer<typeof NcViewerTimelapseRuleSchema>

/** Parsed PER RULE — see the note above. */
export const NcListTimelapseRulesResultSchema = z.object({
  rules: z
    .array(z.unknown())
    .transform((items) => parsePerItem(items, NcViewerTimelapseRuleSchema, 'timelapse rules')),
})
export type NcListTimelapseRulesResult = z.infer<typeof NcListTimelapseRulesResultSchema>

/**
 * Mirror of the addon's `TimelapseRuleClearableKeySchema`
 * (`packages/addon-post-analysis/src/notification-center/timelapse/timelapse-rule-clear.ts`)
 * — the optional fields `nc.upsertTimelapseRule` may REMOVE on an edit. The
 * list is addon-local (a timelapse rides no cap), so it is mirrored here like
 * every other bridge shape, not imported.
 */
export const NcTimelapseRuleClearableKeySchema = z.enum([
  'template',
  'previewText',
  'reportClasses',
  'denseCadenceSec',
  'minDwellSec',
  'opensOn',
])
export type NcTimelapseRuleClearableKey = z.infer<typeof NcTimelapseRuleClearableKeySchema>

export const NcTimelapseRuleResultSchema = z.object({ rule: TimelapseRuleSchema })
export type NcTimelapseRuleResult = z.infer<typeof NcTimelapseRuleResultSchema>

// ── Multi-camera digest (mirrors the ADDON's summary-rule.ts) ─────────────
//
// A mirror, unlike the timelapse above, because that schema deliberately lives
// in `addon-post-analysis` and NOT in `@dominevo/types` — so a field added to it
// is live on the next `dominevo deploy` rather than on the next framework train
// (see `summary/summary-rule.ts`). This app therefore cannot import it and would
// not want to: it ships on a THIRD train (EAS OTA) and has to tolerate a hub
// that is ahead of it.
//
// Consequence, and the reason it is safe: Zod STRIPS unknown keys, so a field a
// newer hub grew is invisible here — and the patch this app sends is a DIFF, so
// a field it cannot see is a field it never sends and the stored value survives
// the edit untouched. The same argument the admin's timelapse editor makes.
// One limit, shared with the admin editor: `filters`, `template` and `ai` are
// replaced WHOLE when the operator changes them, so a key a newer hub grew
// INSIDE one of them does not survive an edit of that section.

/** How the digest window is defined — schedule bands, or rolling motion. */
export const NcSummaryWindowSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('schedule'), schedule: NcScheduleSchema }),
  z.object({
    kind: z.literal('motion'),
    quietSeconds: z.number().int().min(30).max(3600),
    maxWindowSeconds: z.number().int().min(60).max(86_400),
  }),
])
export type NcSummaryWindow = z.infer<typeof NcSummaryWindowSchema>

// ── The rule's sections — `summary-rule.ts:46-290` in addon-post-analysis ──
//
// FULL PARITY with the admin editor, the operator's 2026-09-24 decision: the
// phone now authors every field a digest rule has. The mirror therefore carries
// every one of them — a field it forgot would be read as absent and written
// back wrong. Bounds are the addon's own, copied verbatim; `.default()` appears
// NOWHERE here, because a defaulted key would be materialised on parse and a
// patch built from it would retune a rule the operator never touched (the
// `.partial()` trap the addon's docblock describes). Every defaulted field of
// the addon's Input is `.optional()` here: an older hub may not store it, and
// an untouched field is ABSENT on a create so the hub applies its own default.

/** `{{var}}` templating for the notification's title and body. */
export const NcSummaryTemplateSchema = z.object({
  title: z.string().max(500).optional(),
  body: z.string().max(2000).optional(),
})
export type NcSummaryTemplate = z.infer<typeof NcSummaryTemplateSchema>

/** What enters the window — evaluated on TRACKS. `zones` is flat and scoped
 *  per camera by the hub. `includeStationary` absent = off. */
export const NcSummaryFiltersSchema = z.object({
  classes: z.array(z.string().min(1).max(40)).max(20).optional(),
  classesExclude: z.array(z.string().min(1).max(40)).max(20).optional(),
  zones: z.array(z.string()).max(40).optional(),
  minImportance: z.number().min(0).max(1).optional(),
  minDwellSeconds: z.number().min(0).max(3600).optional(),
  includeStationary: z.boolean().optional(),
})
export type NcSummaryFilters = z.infer<typeof NcSummaryFiltersSchema>

/** How tiles are chosen when the window holds more tracks than the budget. */
export const NcSummaryRankSchema = z.enum(['importance', 'recency', 'dwell'])
export type NcSummaryRank = z.infer<typeof NcSummaryRankSchema>

/** How much TEXT is burnt into the mosaic; `none` (absent) is the default. */
export const NcSummaryCaptionsSchema = z.enum(['none', 'tiles', 'all'])
export type NcSummaryCaptions = z.infer<typeof NcSummaryCaptionsSchema>

export const NcSummaryAiLanguageSchema = LocaleSchema
export type NcSummaryAiLanguage = z.infer<typeof NcSummaryAiLanguageSchema>
export const NcSummaryAiOnFailureSchema = z.enum(['deliver-without-text', 'skip'])
export type NcSummaryAiOnFailure = z.infer<typeof NcSummaryAiOnFailureSchema>

/** The joint AI pass over the window's frames. Absent = the rule has none. */
export const NcSummaryAiSchema = z.object({
  enabled: z.boolean(),
  profileId: z.string().optional(),
  prompt: z.string().max(2_000).optional(),
  language: NcSummaryAiLanguageSchema.optional(),
  maxImagePx: z.number().int().min(64).max(2_048).optional(),
  timeoutMs: z.number().int().min(10_000).max(600_000).optional(),
  onFailure: NcSummaryAiOnFailureSchema.optional(),
})
export type NcSummaryAi = z.infer<typeof NcSummaryAiSchema>

/** The fields every shape below shares — declared once. */
const NcSummaryAuthoredShape = {
  /** Per-target settings keyed by target id; absent = every target follows the rule. */
  targetOverrides: StoredNcTargetOverridesSchema.optional(),
  /** Operator labels, admin-only; absent keeps the stored ones, `[]` clears. */
  tags: TagsFieldSchema.optional(),
  tagIds: TagIdsFieldSchema.optional(),
  filters: NcSummaryFiltersSchema.optional(),
  maxTiles: z.number().int().min(1).max(24).optional(),
  maxAiImages: z.number().int().min(1).max(8).optional(),
  rank: NcSummaryRankSchema.optional(),
  barrierSeconds: z.number().int().min(0).max(3600).optional(),
  template: NcSummaryTemplateSchema.optional(),
  captions: NcSummaryCaptionsSchema.optional(),
  /** `''` is reachable and means "no caption at all"; absent = the default. */
  captionText: z.string().max(200).optional(),
  deliverEmpty: z.boolean().optional(),
  /** Minutes in front of the others (planning#1636). A value this app does not know reads as none. */
  keepInFrontMin: StoredKeepInFrontMinSchema,
  ai: NcSummaryAiSchema.optional(),
}

/** A digest rule as the hub stores it — every field (see above). */
export const NcSummaryRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  deviceIds: z.array(z.number()),
  window: NcSummaryWindowSchema,
  targets: z.array(NcRuleTargetSchema),
  priority: z.number().int().min(1).max(5),
  ...NcSummaryAuthoredShape,
  /** Epoch-ms of the END of the last window delivered. Absent = never. */
  generatedAt: z.number().optional(),
  /** Absent = an admin/global rule; present = personal, owned by this user. */
  ownerUserId: z.string().optional(),
  createdBy: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type NcSummaryRule = z.infer<typeof NcSummaryRuleSchema>

/** What a create sends. Server-stamped fields are absent by construction; an
 *  absent optional field takes the hub's own default. */
export const NcSummaryRuleInputSchema = z.object({
  name: z.string().min(1).max(200),
  enabled: z.boolean(),
  deviceIds: z.array(z.number()).min(1).max(64),
  window: NcSummaryWindowSchema,
  targets: z.array(NcRuleTargetSchema).min(1),
  priority: z.number().int().min(1).max(5),
  ...NcSummaryAuthoredShape,
})
export type NcSummaryRuleInput = z.infer<typeof NcSummaryRuleInputSchema>

/**
 * What an edit sends — a DIFF. An absent key means "leave it alone".
 *
 * Hand-written like the addon's, because three keys take a value `.partial()`
 * cannot express: `template`, `filters` and `ai` are CLEARABLE with `null`.
 * The one optional field `null` cannot remove, `captionText`, travels as
 * `clear` beside the patch ({@link NcSummaryRuleClearableKeySchema}).
 */
export const NcSummaryRulePatchSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  enabled: z.boolean().optional(),
  deviceIds: z.array(z.number()).min(1).max(64).optional(),
  window: NcSummaryWindowSchema.optional(),
  targets: z.array(NcRuleTargetSchema).min(1).optional(),
  priority: z.number().int().min(1).max(5).optional(),
  ...NcSummaryAuthoredShape,
  filters: NcSummaryFiltersSchema.nullable().optional(),
  template: NcSummaryTemplateSchema.nullable().optional(),
  ai: NcSummaryAiSchema.nullable().optional(),
})
export type NcSummaryRulePatch = z.infer<typeof NcSummaryRulePatchSchema>

/**
 * Mirror of the addon's `SummaryRuleClearableKeySchema`
 * (`addon-post-analysis/src/notification-center/summary/summary-rule-clear.ts`)
 * — the optional fields `nc.upsertSummaryRule` may REMOVE on an edit.
 */
export const NcSummaryRuleClearableKeySchema = z.enum(['captionText'])
export type NcSummaryRuleClearableKey = z.infer<typeof NcSummaryRuleClearableKeySchema>

/** A digest rule as served to the viewer — carries the server's verdict. */
export const NcViewerSummaryRuleSchema = NcSummaryRuleSchema.extend({ readOnly: z.boolean() })
export type NcViewerSummaryRule = z.infer<typeof NcViewerSummaryRuleSchema>

/**
 * The digest list, plus THE CAPABILITY PROBE.
 *
 * `canAuthor` is `.optional()` and that is the whole degrade path: an older hub
 * still has `nc.upsertSummaryRule` as `auth: 'admin'` and says nothing, so
 * `undefined` means "this hub refuses your write". The app then shows the list
 * READ-ONLY with a note rather than offering a form whose only feedback would be
 * a 403 taken after the operator filled it in.
 */
export const NcListSummaryRulesResultSchema = z.object({
  rules: z
    .array(z.unknown())
    .transform((items) => parsePerItem(items, NcViewerSummaryRuleSchema, 'summary rules')),
  canAuthor: z.boolean().optional(),
})
export type NcListSummaryRulesResult = z.infer<typeof NcListSummaryRulesResultSchema>

export const NcSummaryRuleResultSchema = z.object({ rule: NcSummaryRuleSchema })
export type NcSummaryRuleResult = z.infer<typeof NcSummaryRuleResultSchema>

// ── Snooze (mirrors NcSnoozeSchema / NcSnoozeInputSchema) ──────────────────

export type NcSnoozeScope = z.infer<typeof NcSnoozeScopeSchema>

// `NC_SNOOZE_MAX_MINUTES` and the `snoozeOptions` bounds are declared up with
// the rule schema — see the note there.

/** Bounds of an addon-event payload filter on a snooze (mirrors `NC_SNOOZE_PAYLOAD_*`, planning#859). */
export type NcSnoozeInput = z.infer<typeof NcSnoozeInputSchema>

export type NcSnooze = z.infer<typeof NcSnoozeSchema>

/**
 * Parsed PER ELEMENT. `z.array(Schema).parse()` rejects the WHOLE array for one
 * unknown member, which is how the rule editor twice rendered nothing at all
 * against a current hub. A window this app cannot decode is one it will not
 * show — never a screen it cannot open.
 */
export const NcListSnoozesResultSchema = z.object({
  snoozes: z
    .array(z.unknown())
    .transform((rows) => parsePerItem(rows, NcSnoozeSchema, 'snooze windows')),
})
export type NcListSnoozesResult = z.infer<typeof NcListSnoozesResultSchema>

export const NcSnoozeResultSchema = z.object({ snooze: NcSnoozeSchema })
export type NcSnoozeResult = z.infer<typeof NcSnoozeResultSchema>

export const NcSuccessResultSchema = z.object({ success: z.literal(true) })
export type NcSuccessResult = z.infer<typeof NcSuccessResultSchema>

export const NcTargetsResultSchema = z.object({ targets: z.array(TargetSchema) })
export type NcTargetsResult = z.infer<typeof NcTargetsResultSchema>

/** A media type this build does not know is left out: it must not cost the whole list of kinds. */
const KnownMediaTypesSchema = z.array(z.string()).transform((types) =>
  types.flatMap((type) => {
    const known = AttachmentMediaTypeSchema.safeParse(type)
    return known.success ? [known.data] : []
  }),
)
const ReadTargetKindSchema = TargetKindSchema.extend({
  caps: TargetKindCapsSchema.extend({
    attachments: TargetKindAttachmentsCapsSchema.extend({ mediaTypes: KnownMediaTypesSchema }),
  }),
})
export const NcTargetKindsResultSchema = z.object({ kinds: z.array(ReadTargetKindSchema) })
export type NcTargetKindsResult = z.infer<typeof NcTargetKindsResultSchema>

export const NcTargetResultSchema = z.object({ target: TargetSchema })
export type NcTargetResult = z.infer<typeof NcTargetResultSchema>

/** `untestable`: the target's kind has no test method — the screen says so in its own words. */
export const NcTestTargetResultSchema = z.object({
  success: z.boolean(),
  error: z.string().optional(),
  untestable: z.literal(true).optional(),
})
export type NcTestTargetResult = z.infer<typeof NcTestTargetResultSchema>

// ── Testing a rule (admin only on the hub) ─────────────────────────────────
//
// Two different questions, two different surfaces — never one mirror for both:
//
//  - `nc.testRule` (bridge) FIRES a SAVED rule for real: the hub plans a
//    synthetic event from the rule's own conditions, runs the real evaluation
//    and delivery, and the notification arrives marked [TEST]. Mirrors the
//    ADDON's `NcTestEventResultSchema` (`test-event.ts`) extended with
//    `trigger` + `planNotes`, exactly as `nc-actions.ts` declares it.
//  - `notificationRules.testRule` (cap) DRY-RUNS the unsaved draft against
//    recently persisted records and sends nothing. Mirrors `NcTestResultSchema`
//    in `notification-rules.cap.ts`.

/** Per-rule verdict of a real test (mirrors `NcTestEventRuleOutcomeSchema`). */
export const NcRuleTestOutcomeSchema = z.object({
  ruleId: z.string(),
  ruleName: z.string(),
  matched: z.boolean(),
  failedCondition: z.string().optional(),
  matchedOn: z.array(z.string()).optional(),
  cooldown: z.enum(['n/a', 'clear', 'suppressed', 'bypassed']),
  enqueued: z.number().int(),
  targetIds: z.array(z.string()),
})
export type NcRuleTestOutcome = z.infer<typeof NcRuleTestOutcomeSchema>

/** What the plan could not reproduce (a device-state gate, a polygon). */
export const NcRuleTestPlanNoteSchema = z.object({ conditionId: z.string(), note: z.string() })
export type NcRuleTestPlanNote = z.infer<typeof NcRuleTestPlanNoteSchema>

/**
 * A STATE-SUMMARY rule's test (D698, mirrors the hub's `NcStateSummaryTestSchema`):
 * the summary built now and the rows it queued, or why nothing was.
 */
export const NcRuleTestSummarySchema = z.object({
  recordId: z.string(),
  split: NcStateSummarySplitSchema,
  nothingToReport: z.boolean(),
  sections: z.array(
    z.object({
      id: z.string(),
      status: z.enum(['read', 'unavailable']),
      items: z.number().int().nonnegative(),
      reason: z.string().optional(),
    }),
  ),
  rows: z.array(
    z.object({
      recordId: z.string(),
      section: z.string().optional(),
      enqueued: z.number().int().nonnegative(),
      targetIds: z.array(z.string()),
    }),
  ),
})
export type NcRuleTestSummary = z.infer<typeof NcRuleTestSummarySchema>

/** The answer of `nc.testRule` — `NcTestEventResultSchema` + `trigger` + `planNotes`. */
export const NcRuleTestResultSchema = z.object({
  /** `synthetic:<uuid>` — what to grep for in the logs and the outbox. */
  recordId: z.string(),
  origin: z.literal('synthetic'),
  delivery: z.string(),
  candidates: z.number().int(),
  outcomes: z.array(NcRuleTestOutcomeSchema),
  still: z.enum(['live', 'none', 'unavailable', 'unattachable']),
  notes: z.array(z.string()),
  droppedBy: z.string().optional(),
  /** The subject kind the rule was tested with. */
  trigger: z.string(),
  planNotes: z.array(NcRuleTestPlanNoteSchema),
  /** A summary rule's test (D698) — absent on every other rule, and from an older hub. */
  stateSummary: NcRuleTestSummarySchema.optional(),
})
export type NcRuleTestResult = z.infer<typeof NcRuleTestResultSchema>

/**
 * One evaluated record of a dry-run (mirrors the cap's `NcTestResultSchema`).
 *
 * `recordKind` is a plain string here, not the cap's enum, ON PURPOSE: it is
 * display-only, and a kind a newer hub grew must not make this build drop the
 * record — a dry-run that silently loses rows reports a wrong "N of M".
 */
export const NcDryRunRecordSchema = z.object({
  recordId: z.string(),
  recordKind: z.string(),
  deviceId: z.number(),
  timestamp: z.number(),
  wouldFire: z.boolean(),
  /** Condition id that failed (first failing group), when `wouldFire` is false. */
  failedCondition: z.string().optional(),
  className: z.string().optional(),
  label: z.string().optional(),
})
export type NcDryRunRecord = z.infer<typeof NcDryRunRecordSchema>

export const NcDryRunResultSchema = z.object({ results: z.array(NcDryRunRecordSchema) })
export type NcDryRunResult = z.infer<typeof NcDryRunResultSchema>

/** How far back the dry-run looks — the admin editor's window, verbatim. */
export const NC_DRY_RUN_LOOKBACK_MINUTES = 60
