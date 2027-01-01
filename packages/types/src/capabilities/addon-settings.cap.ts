import { z } from 'zod'
import { HOME_SETTINGS_SCOPES, SCOPED_SETTINGS_SCOPES } from '../addon/scoped-settings.js'
import { PreferenceDeviceIdSchema } from '../schemas/user-preferences.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

// ── Zod schemas for ConfigUISchemaWithValues ─────────────────────────
//
// Same loose field typing as the addons.router.ts schemas — the
// polymorphic discriminated-union schema would explode to ~14 variants
// with nested group recursion. `z.any()` keeps runtime validation on
// the outer structure while preserving assignability to the domain type.

const ConfigTabDeclarationSchema = z.object({
  id: z.string(),
  label: z.string(),
  icon: z.string(),
  order: z.number().optional(),
})

const ConfigSectionWithValuesSchema = z.object({
  id: z.string(),
  title: z.string(),
  titleKey: z.string().optional(),
  description: z.string().optional(),
  descriptionKey: z.string().optional(),
  style: z.enum(['card', 'accordion']).optional(),
  defaultCollapsed: z.boolean().optional(),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  tab: z.string().optional(),
  // Hoist the section into a top-level device tab. DeviceDetail
  // discovers these from the aggregate and renders one tab per unique
  // `tab` id; the default `'settings'` keeps the section under Config.
  location: z.enum(['settings', 'top-tab', 'hero']).optional(),
  order: z.number().optional(),
  /** The app of the same addon whose settings also draw the section (D1350). */
  app: z.string().optional(),
  fields: z.array(z.any()),
})

const SettingsSchemaWithValuesSchema = z.object({
  tabs: z.array(ConfigTabDeclarationSchema).optional(),
  sections: z.array(ConfigSectionWithValuesSchema),
})

/** Patch object — keys are field names, values are the new field values. */
const SettingsPatchSchema = z.record(z.string(), z.unknown())

/** Every scope a capability declares a schema for (D986, D1350). */
const ScopedSettingsScopeSchema = z.enum(SCOPED_SETTINGS_SCOPES)

/**
 * The scope of a home value call: where the capability declared the values. `person` is not one
 * of them and is refused by name: a person's values have their own two methods.
 */
const HomeSettingsScopeSchema = z.enum(HOME_SETTINGS_SCOPES)

/** One scoped schema an addon serves: its capability, scope and section ids. */
const ScopedSettingsDeclarationSchema = z.object({
  cap: z.string(),
  scope: ScopedSettingsScopeSchema,
  sectionIds: z.array(z.string()),
})

/**
 * One searchable setting (planning#810): a section, or a field of one. The texts travel as
 * `label`/`labelKey`, `description`/`descriptionKey` and `section.title`/`section.titleKey`
 * so the hub's per-request localisation (D863) swaps them like it does for a schema.
 */
const SettingsIndexEntrySchema = z.object({
  addonId: z.string(),
  /** The capability that declared the schema; `bootstrap` for the system-config form. */
  cap: z.string(),
  /** The scope of the schema; `bootstrap` for the system-config form. */
  scope: z.string(),
  nodeId: z.string().optional(),
  sectionId: z.string(),
  section: z.object({ title: z.string(), titleKey: z.string().optional() }),
  /** Absent: this entry is the section itself (its `label` is the section title). */
  fieldKey: z.string().optional(),
  label: z.string(),
  labelKey: z.string().optional(),
  description: z.string().optional(),
  descriptionKey: z.string().optional(),
})

/** A settings source that did not answer: named, never silently empty (D393). */
const SettingsIndexErrorSchema = z.object({
  source: z.string(),
  reason: z.string(),
})

const SettingsIndexSchema = z.object({
  entries: z.array(SettingsIndexEntrySchema),
  errors: z.array(SettingsIndexErrorSchema),
})

// ── App settings (D1350) ─────────────────────────────────────────────

/** Why a part of an app's settings is not served; the stored values are untouched. */
const AppSettingsUnavailableReasonSchema = z.enum([
  /** The addon did not answer for its schema. */
  'addon-not-answering',
  /** The store of the people's own values is not there. */
  'preferences-unavailable',
  /** The credential is not a person who signed in: it has no settings of its own. */
  'not-a-person',
])

/** The caller's own values of one capability, over the schema defaults. */
const AppSettingsPersonPartSchema = z.object({
  addonId: z.string(),
  cap: z.string(),
  scope: z.literal('person'),
  state: z.literal('ready'),
  /** The revision of the caller's row for this addon; `0` while they chose nothing. */
  revision: z.number().int().nonnegative(),
  /** The keys the caller chose a value for; every other field shows its default. */
  chosen: z.array(z.string()),
  form: SettingsSchemaWithValuesSchema,
})

/** The home's values of one capability. Served to an administrator only. */
const AppSettingsHomePartSchema = z.object({
  addonId: z.string(),
  cap: z.string(),
  scope: z.literal('cluster'),
  state: z.literal('ready'),
  form: SettingsSchemaWithValuesSchema,
})

/** A part that exists and could not be read. Never an empty form (D315, D393). */
const AppSettingsUnavailablePartSchema = z.object({
  addonId: z.string(),
  cap: z.string(),
  scope: z.enum(['person', 'cluster']),
  state: z.literal('unavailable'),
  reason: AppSettingsUnavailableReasonSchema,
})

const AppSettingsPartSchema = z.union([
  AppSettingsPersonPartSchema,
  AppSettingsHomePartSchema,
  AppSettingsUnavailablePartSchema,
])

/**
 * Everything the caller may see of one app's settings. `parts`: the person parts first, then the
 * home ones; inside each, addons, capabilities and sections in the order they are declared.
 * `unanswered`: an addon that declares the app and did not say what it serves.
 */
const AppSettingsSchema = z.object({
  parts: z.array(AppSettingsPartSchema),
  unanswered: z.array(
    z.object({ addonId: z.string(), reason: AppSettingsUnavailableReasonSchema }),
  ),
})

/** Why one key of a person's write is refused. */
const PersonValueFindingSchema = z.object({
  key: z.string(),
  reason: z.enum(['unknown-key', 'unsupported-field', 'invalid-value']),
})

/**
 * The answer to a person's write. `saved` and `conflict` carry the whole person form of the
 * capability as the hub holds it NOW, every key with its current value. `refused`: nothing was
 * stored; `findings` names the keys when the schema refused them.
 */
const PersonSettingsWriteSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('saved'),
    revision: z.number().int().nonnegative(),
    chosen: z.array(z.string()),
    form: SettingsSchemaWithValuesSchema,
  }),
  z.object({
    status: z.literal('conflict'),
    revision: z.number().int().nonnegative(),
    chosen: z.array(z.string()),
    form: SettingsSchemaWithValuesSchema,
  }),
  z.object({
    status: z.literal('refused'),
    reason: z.enum([
      'not-a-person',
      'not-declared',
      'invalid',
      'addon-not-answering',
      'preferences-unavailable',
    ]),
    findings: z.array(PersonValueFindingSchema),
  }),
])

/** Standard success response for update operations. */
const SettingsUpdateResultSchema = z.object({
  success: z.literal(true),
})

/**
 * addon-settings — singleton gateway for three-level addon settings.
 *
 * Works like `device-manager`: a single hub-side provider that resolves
 * `addonId` to the target addon and delegates the call. For hub-local
 * addons the call is direct; for remote agents it proxies via the
 * per-addon Moleculer service.
 *
 * Replaces the `$addonHost` Moleculer service. Transport transparency
 * is handled by the provider implementation — callers (admin UI, other
 * addons via `ctx.api`) never know which node hosts the target addon.
 *
 * Three levels:
 *   - **addon**: addon-scoped settings (installation config, API keys, …)
 *   - **global**: settings applied to all devices by default
 *   - **device**: per-device overrides
 *
 * Optional `nodeId` allows explicit node targeting. When absent the
 * provider resolves the addon's host node automatically.
 */
/**
 * `addon-settings` is a **hub-centric** cap: the hub hosts the single
 * provider, and `nodeId` in the input is data for the hub provider's
 * internal dispatcher, not a routing hint for the cap-router. See
 * `CapabilityDefinition.nodeIdMode` for the contract.
 */
export const addonSettingsCapability = {
  name: 'addon-settings',
  scope: 'system',
  mode: 'singleton',
  nodeIdMode: 'data',
  methods: {
    // ── Scoped settings (D986 §7) ─────────────────────────────────────
    //
    // One scope of one capability's settings, addressed by `(addonId, cap, scope)`; `nodeId`
    // matters for the `node` scope only (absent: the addon's own node). An addon has no settings of
    // its own: the former addon-level read and write are gone (D986, P10).
    //
    // `getScopedSettings` — the hydrated form, the addon's overlay applied; `null` when the
    // capability declares nothing for the scope. `readScopedValues` — the effective values for
    // another addon or tool, a secret as its `set` view, never its value. The scope is a HOME
    // scope, and a session reads one as an administrator only.
    /** The settings form, with current values, of one capability scope of an addon. */
    getScopedSettings: method(
      z.object({
        addonId: z.string(),
        cap: z.string(),
        scope: HomeSettingsScopeSchema,
        nodeId: z.string().optional(),
      }),
      SettingsSchemaWithValuesSchema.nullable(),
      { auth: 'admin' },
    ),
    // `listScopedSettings` — what the addon actually serves, one entry per loaded (cap, scope)
    // with that schema's section ids. `[]`: it declares nothing. `null`: the addon is not found
    // or not running — unknown, never "none" (D315).
    /** List the scoped settings an addon declares. */
    listScopedSettings: method(
      z.object({ addonId: z.string(), nodeId: z.string().optional() }),
      z.array(ScopedSettingsDeclarationSchema).nullable(),
      { auth: 'admin' },
    ),
    /** Apply a settings patch to one capability scope of an addon. */
    updateScopedSettings: method(
      z.object({
        addonId: z.string(),
        cap: z.string(),
        scope: HomeSettingsScopeSchema,
        nodeId: z.string().optional(),
        patch: SettingsPatchSchema,
      }),
      SettingsUpdateResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** The raw stored values of one capability scope of an addon. */
    readScopedValues: method(
      z.object({
        addonId: z.string(),
        cap: z.string(),
        scope: HomeSettingsScopeSchema,
        nodeId: z.string().optional(),
      }),
      z.record(z.string(), z.unknown()).nullable(),
      { auth: 'admin' },
    ),

    // `listSettingsIndex` — every section and field of the system-config form and of every
    // loaded (addon, cap, scope) schema, flat, for the admin search. What answered is returned
    // with a per-source error list for what did not. Device settings are not in it.
    /** The searchable index of system and addon settings. */
    listSettingsIndex: method(z.object({}), SettingsIndexSchema, { auth: 'admin' }),

    // ── App settings (D1350) ──────────────────────────────────────────
    //
    // The settings an addon's own app draws: the sections that name the app in `app`. The person
    // is the signed-in caller, stated by the hub; no input names one, and nothing here serves
    // another person's values. A home part is in the answer of an administrator only, and is
    // saved with `updateScopedSettings`.
    /** The settings of one app the caller may see: their own, and the home's for an administrator. */
    getAppSettings: method(z.object({ appId: z.string().min(1) }), AppSettingsSchema, {
      caller: 'required',
      role: 'baseline',
    }),
    // `patch`: keys of the capability's person schema, each checked against its field. `reset`:
    // keys that go back to the default, or `'all'`. `baseRevision`: the revision the edit was
    // based on; another one answers `conflict` and stores nothing. Absent: last write wins.
    // `onlyUnset`: a key the caller already chose is kept.
    /** Save the caller's own values of one capability of an addon. */
    updatePersonSettings: method(
      z.object({
        addonId: z.string(),
        cap: z.string(),
        patch: SettingsPatchSchema,
        reset: z.union([z.literal('all'), z.array(z.string())]).optional(),
        baseRevision: z.number().int().nonnegative().optional(),
        onlyUnset: z.boolean().optional(),
        deviceId: PreferenceDeviceIdSchema.optional(),
      }),
      PersonSettingsWriteSchema,
      { kind: 'mutation', caller: 'required', role: 'baseline' },
    ),

    // ── Stale-data audit ──────────────────────────────────────────────
    // The addon answers in ITS OWN process which stored global-settings keys it
    // still declares; the hub keeps no copy. `null` ⇒ the addon did not answer.
    /** The settings keys an addon declares. */
    getDeclaredSettingsKeys: method(
      z.object({ addonId: z.string(), nodeId: z.string().optional() }),
      z
        .object({
          keys: z.array(z.string()),
          /** The addon vouches that `keys` is all of them; absent from one that cannot say. */
          complete: z.boolean().optional(),
        })
        .nullable(),
      { auth: 'admin' },
    ),
    /** Remove stored settings keys of an addon, reporting which were removed and which refused. */
    unsetStoredSettingsKeys: method(
      z.object({
        addonId: z.string(),
        nodeId: z.string().optional(),
        keys: z.array(z.string()),
      }),
      z.object({
        removed: z.array(z.string()),
        refused: z.array(z.object({ key: z.string(), reason: z.string() })),
        secretsCleared: z.number(),
      }),
      { kind: 'mutation', auth: 'admin' },
    ),

    // ── Device-level settings ─────────────────────────────────────────
    /** The settings form, with current values, an addon holds for one device. */
    getDeviceSettings: method(
      z.object({
        addonId: z.string(),
        deviceId: z.number(),
        nodeId: z.string().optional(),
      }),
      SettingsSchemaWithValuesSchema.nullable(),
    ),
    /** Apply a settings patch to one device through its addon. */
    updateDeviceSettings: method(
      z.object({
        addonId: z.string(),
        deviceId: z.number(),
        nodeId: z.string().optional(),
        patch: SettingsPatchSchema,
      }),
      SettingsUpdateResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.ADDON_ADMIN },
} as const satisfies CapabilityDefinition

export type IAddonSettingsProvider = InferProvider<typeof addonSettingsCapability>

export type SettingsIndexEntry = z.infer<typeof SettingsIndexEntrySchema>
export type SettingsIndexError = z.infer<typeof SettingsIndexErrorSchema>
export type SettingsIndex = z.infer<typeof SettingsIndexSchema>
export type AppSettings = z.infer<typeof AppSettingsSchema>
export type AppSettingsPart = z.infer<typeof AppSettingsPartSchema>
export type AppSettingsUnavailableReason = z.infer<typeof AppSettingsUnavailableReasonSchema>
export type PersonSettingsWrite = z.infer<typeof PersonSettingsWriteSchema>

export {
  AppSettingsSchema,
  AppSettingsPartSchema,
  PersonSettingsWriteSchema,
  SettingsIndexEntrySchema,
  SettingsIndexErrorSchema,
  SettingsIndexSchema,
  SettingsSchemaWithValuesSchema,
  ConfigSectionWithValuesSchema,
  ConfigTabDeclarationSchema,
  SettingsPatchSchema,
  SettingsUpdateResultSchema,
}
