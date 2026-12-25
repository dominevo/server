import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * integrations — system-scoped singleton capability for integration
 * (provider-instance) lifecycle. Integrations are typically per-addon
 * data records that pin a device-provider addon to a concrete config
 * (Reolink credentials, ONVIF endpoint, etc.).
 *
 * Implementation lives in the server's `AddonRegistryService`
 * (specifically `getIntegrationRegistry()`). The provider is registered
 * from `trpc.router.ts` against that service plus the event bus and
 * logger — no addon owns this end-to-end.
 *
 * Phase E of the API consolidation: previously a hand-written core
 * router. Cap conversion lets `useIntegrationsList`,
 * `useIntegrationsTestConnection` and
 * friends flow through the same codegen pipeline as every other cap.
 */

// ── Schemas ─────────────────────────────────────────────────────────

const IntegrationWithStateSchema = z.object({
  id: z.string(),
  addonId: z.string(),
  name: z.string(),
  /** THE switch of the instance: the hub registry row is its only stored copy (D1066). */
  enabled: z.boolean(),
  info: z.record(z.string(), z.unknown()).readonly(),
  /** The discovery candidate this integration was set up from (D984). */
  originStableId: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  processState: z.string(),
})

const IntegrationLiteSchema = z.object({
  id: z.string(),
  addonId: z.string(),
  name: z.string(),
  /** THE switch of the instance: the hub registry row is its only stored copy (D1066). */
  enabled: z.boolean(),
  info: z.record(z.string(), z.unknown()).readonly(),
  /** The discovery candidate this integration was set up from (D984). */
  originStableId: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
})

const AvailableIntegrationTypeSchema = z.object({
  addonId: z.string(),
  name: z.string(),
  /**
   * Product name a new integration is prefilled from (`<label> - Home`).
   * Absent: the client uses `name`. Set when the catalog title is not the
   * product (Bosch SHC, MQTT).
   */
  providerLabel: z.string().optional(),
  description: z.string(),
  iconUrl: z.string().nullable(),
  color: z.string(),
  instanceMode: z.string(),
  /**
   * Integration wizard `mode` (LOCKED MODEL): `standalone` (create
   * immediately then add devices, no config step/button), `account` (config
   * step), or `broker` (broker step). Derived server-side by
   * `getAvailableTypes` when the addon manifest omits an explicit `mode`.
   */
  mode: z.enum(['standalone', 'account', 'broker']),
  discoveryMode: z.string(),
  /**
   * Which integration-marker cap the addon declared, so the wizard can
   * branch on CAP — never on addon name. `device-adoption` integrations
   * (Home Assistant, …) route through the broker step (Approach A);
   * `device-provider` integrations (Reolink/ONVIF) keep the
   * legacy config → discovery flow.
   */
  kind: z.enum(['device-adoption', 'device-provider']),
  /**
   * For `device-adoption` addons: the broker kind to create/link
   * (e.g. `home-assistant`), declared in the addon manifest. `null` for
   * `device-provider` addons, which carry no broker.
   */
  brokerKind: z.string().nullable(),
  /** True when the integration's source system exposes locations the adoption
   *  flow can import (e.g. HA areas). Drives the adopt modal's "import
   *  locations" checkbox. Provider-declared in the addon manifest. */
  supportsLocationImport: z.boolean(),
  /**
   * True when this integration's instances declare a Test (`integration-instances.describe().canTest`,
   * D1016). An integration that cannot be tested must say so up front rather than offering a
   * button that always answers the same nonsense.
   */
  canTest: z.boolean(),
  existingInstances: z.array(z.object({ id: z.string(), name: z.string() })),
  canAdd: z.boolean(),
})

// ── Method I/O ──────────────────────────────────────────────────────

const UpdateIntegrationInputSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  /**
   * Honoured ONLY for a fixed builtin (`info.fixed`), whose switch is the hub's own registry flag
   * and works while its addon is down. Any other row is refused (a typed `BAD_REQUEST`): its
   * switch is `integration-instances.setInstanceEnabled`.
   */
  enabled: z.boolean().optional(),
  info: z.record(z.string(), z.unknown()).optional(),
})

const DeleteIntegrationResultSchema = z.object({
  success: z.boolean(),
  deletedId: z.string(),
})

/** One form field of an export instance, as an assistant may see it. */
const ExportInstanceFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  required: z.boolean(),
  /** A credential: never a tool argument. */
  secret: z.boolean(),
})

/** One kind of export instance (Alexa skill, Google home, ONVIF endpoint, HomeKit bridge) and what exists. */
export const ExportInstanceKindSchema = z.object({
  addonId: z.string(),
  kind: z.string(),
  label: z.string(),
  instanceMode: z.enum(['single', 'multiple']),
  existing: z.array(z.object({ id: z.string(), name: z.string() })).readonly(),
  fields: z.array(ExportInstanceFieldSchema).readonly(),
  /** Why an assistant cannot create one now (a required secret, a single instance that exists); null when it can. */
  blockedReason: z.string().nullable(),
})
export type ExportInstanceKind = z.infer<typeof ExportInstanceKindSchema>

/** A plain, non-secret value of an export form. A nested value is never accepted: it could hide a credential. */
const ExportInstanceValueSchema = z.union([z.string(), z.number(), z.boolean()])

export const CreateExportInstanceInputSchema = z.object({
  addonId: z.string().min(1),
  /** The kind to create; required when the addon has more than one export kind. */
  kind: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(80),
  values: z.record(z.string(), ExportInstanceValueSchema).optional(),
})

export const ExportInstancePreviewSchema = z.object({
  addonId: z.string(),
  kind: z.string(),
  kindLabel: z.string(),
  name: z.string(),
  values: z.record(z.string(), ExportInstanceValueSchema),
  /** The instances of this kind that exist now, so the user sees what is added to. */
  existing: z.array(z.object({ id: z.string(), name: z.string() })).readonly(),
})

export const CreateExportInstanceResultSchema = z.object({
  id: z.string(),
  addonId: z.string(),
  kind: z.string(),
  name: z.string(),
  enabled: z.boolean(),
})

export const integrationsCapability = {
  name: 'integrations',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** List the integrations with their current state. */
    list: method(z.void(), z.array(IntegrationWithStateSchema)),
    /** Fetch one integration with its state. */
    get: method(z.object({ id: z.string() }), IntegrationWithStateSchema),
    /** The devices-role row of an addon; a services instance row never answers for its addon. */
    getByAddonId: method(z.object({ addonId: z.string() }), IntegrationLiteSchema.nullable()),
    /**
     * Every registry row of one addon, services instances included: the addon reads its own
     * switches with it at boot. A pure registry read; the Integrations list (`list`) hides the rows
     * of a services instance, this does not.
     *
     * See D1066.
     */
    listByAddon: method(z.object({ addonId: z.string() }), z.array(IntegrationLiteSchema)),
    /**
     * Every registry row of the hub, services instances and the rows `list` hides included: whether
     * an integration a stored id names still EXISTS is asked here, never of `list`. A pure registry
     * read.
     *
     * See D1259.
     */
    listRegistered: method(z.void(), z.array(IntegrationLiteSchema), { auth: 'admin' }),
    /**
     * The one-time move of an addon's switches into the registry: for each instance record the
     * addon holds, an absent row is created as a services row under the addon-minted id, and a row
     * that disagrees with a STATED body switch is corrected (a body that states nothing never moves
     * an existing row). A row that belongs to another addon is left alone and returned in
     * `conflicts` (the caller keeps its own copy of that state), and an addon naming another
     * addon's id is refused FORBIDDEN. Idempotent: a rerun changes nothing. It never notifies the
     * addon.
     *
     * See D1066.
     */
    adoptInstanceRows: method(
      z.object({
        addonId: z.string(),
        rows: z.array(
          z.object({
            id: z.string().min(1),
            name: z.string(),
            enabled: z.boolean(),
            /** True when the record body STATED the switch: only then does it override an existing row. */
            stated: z.boolean(),
          }),
        ),
      }),
      z.object({
        created: z.number().int(),
        updated: z.number().int(),
        /** Rows whose id belongs to ANOTHER addon: left untouched, so the caller keeps its own copy. */
        conflicts: z.array(z.object({ id: z.string(), ownerAddonId: z.string() })),
      }),
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Change an integration's settings. */
    update: method(UpdateIntegrationInputSchema, IntegrationLiteSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /**
     * Delete an integration from the hub side: its devices, its registry row and its record, and
     * announce it. It works while the addon that owns the instance is down (installed but
     * crashed), where `integration-instances.deleteInstance` has no provider to route to; with the
     * provider up the record is removed through it as well. A fixed builtin and an instance a link
     * names are refused first.
     */
    delete: method(z.object({ id: z.string() }), DeleteIntegrationResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /**
     * The export kinds an instance can be created for (Alexa, Google Home, ONVIF, HomeKit), what
     * exists, the form's fields, and why an assistant cannot create one right now. Exports only.
     */
    listExportInstanceKinds: method(z.void(), z.array(ExportInstanceKindSchema).readonly(), {
      auth: 'admin',
      mcp: { tool: 'configure_list_exporters', effect: 'read', toolset: 'configure' },
    }),
    /**
     * What creating this export instance would do, in the user's words. Refuses what the create
     * would refuse: a kind that is not an export, a form that needs a secret, a value for a secret
     * or unknown field, a single-instance addon that already has its instance.
     */
    previewExportInstance: method(CreateExportInstanceInputSchema, ExportInstancePreviewSchema, {
      auth: 'admin',
    }),
    /**
     * Create and enable an export instance through the addon's own create path. Show the preview
     * to the user and wait for their yes before confirming. A secret is never a value here, and a
     * form that requires one is refused with a pointer to the admin UI; linking an account stays
     * with the person.
     */
    createExportInstance: method(
      CreateExportInstanceInputSchema,
      CreateExportInstanceResultSchema,
      {
        kind: 'mutation',
        auth: 'admin',
        mcp: {
          tool: 'configure_create_exporter',
          effect: 'write',
          toolset: 'configure',
          preview: { method: 'previewExportInstance' },
        },
      },
    ),
    /** List the integration types that can be added. */
    getAvailableTypes: method(z.void(), z.array(AvailableIntegrationTypeSchema), { auth: 'admin' }),
  },
  /** BIG PLAN 2: declarative mount hint — read by `@dominevo/server/system` `buildCapRouters`. */
  mount: { kind: 'server-provided' },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.ADDON_ADMIN },
} as const satisfies CapabilityDefinition

export type IIntegrationsProvider = InferProvider<typeof integrationsCapability>

export {
  AvailableIntegrationTypeSchema,
  DeleteIntegrationResultSchema,
  IntegrationLiteSchema,
  IntegrationWithStateSchema,
  UpdateIntegrationInputSchema,
}
