import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { WidgetMetadataSchema, WidgetRemoteSchema } from './addon-widgets-source.cap.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

/**
 * `addon-widgets` — system-scoped singleton aggregator cap. Public-facing
 * surface that admin-ui consumes through `useAddonWidgetsListWidgets()`.
 *
 * The provider iterates every `addon-widgets-source` (collection)
 * provider and emits `EnrichedWidgetMetadata[]` enriched with versioned
 * `bundleUrl` strings pointing at
 * `/api/addon-widgets/<addonId>/<bundle>?v=<mtime>`. The filesystem
 * `mtime` cache-buster lets the browser pick up addon rebuilds without
 * manual reload — same scheme used by `addon-pages`.
 *
 * The hub-local builtin `addon-widgets-aggregator` (see
 * `@dominevo/server/system/builtins/addon-widgets-aggregator`) registers the
 * provider. Splitting the public aggregator from the raw collection
 * keeps both ends in codegen — there's no hand-written wrapper.
 */

const EnrichedWidgetMetadataSchema = WidgetMetadataSchema.extend({
  addonId: z.string(),
  bundleUrl: z.string(),
})

const declared = WidgetMetadataSchema.shape

/**
 * A widget a dashboard may place, as every signed-in person reads it. A field is here because a
 * dashboard draws or loads the widget with it; a new one is a decision, not a copy of the
 * administrator's list. `strictObject` keeps the type closed; the provider builds the row.
 */
const DashboardCatalogWidgetSchema = z.strictObject({
  /** `<addonId>/<stableId>`, what a dashboard stores. */
  widgetId: z.string(),
  addonId: z.string(),
  stableId: declared.stableId,
  label: declared.label,
  labelKey: declared.labelKey,
  description: declared.description,
  descriptionKey: declared.descriptionKey,
  icon: declared.icon,
  order: declared.order,
  hosts: declared.hosts,
  requires: declared.requires.omit({ integrationContext: true }).strict(),
  defaultSize: declared.defaultSize,
  allowedSizes: declared.allowedSizes,
  defaultRows: declared.defaultRows,
  /**
   * The form of one placed widget. It holds no value, no list filled from stored settings, and of a
   * secret field, or of one a dashboard does not draw, only its type, key and label.
   */
  configSchema: declared.configSchema,
  bundleUrl: z.string(),
  remote: WidgetRemoteSchema.strict(),
})

/** `unknown`: the hub cannot tell, which is not a stop. */
const DashboardCatalogAddonStateSchema = z.enum(['starting', 'running', 'stopped', 'unknown'])

const DashboardCatalogAddonSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  /** The name in the addon's catalog, as `"<namespace>:<key>"`. */
  nameKey: z.string().optional(),
  state: DashboardCatalogAddonStateSchema,
})

const DashboardCatalogSchema = z.strictObject({
  widgets: z.array(DashboardCatalogWidgetSchema).readonly(),
  /** The installed addons that bring widgets, up or not: why a placed widget is missing. */
  addons: z.array(DashboardCatalogAddonSchema).readonly(),
})

export const addonWidgetsCapability = {
  name: 'addon-widgets',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** List the widgets addons contribute to the UI, with versioned bundle URLs. */
    listWidgets: method(z.void(), z.array(EnrichedWidgetMetadataSchema).readonly()),
    /**
     * The widgets a dashboard may place and the state of the addons that bring them, for any
     * signed-in person. Widgets of an integration page or of the sign-in page are left out.
     */
    getDashboardCatalog: method(z.void(), DashboardCatalogSchema, {
      auth: 'protected',
      kind: 'query',
      role: 'baseline',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.UI_PLUMBING },
} as const satisfies CapabilityDefinition

export type IAddonWidgetsAggregatorProvider = InferProvider<typeof addonWidgetsCapability>

/** One enriched widget row — `WidgetMetadata` + aggregator-stamped `addonId` + `bundleUrl`. */
export type EnrichedWidgetMetadata = z.infer<typeof EnrichedWidgetMetadataSchema>

/** What `getDashboardCatalog` answers, and its parts. */
export type DashboardCatalog = z.infer<typeof DashboardCatalogSchema>
export type DashboardCatalogWidget = z.infer<typeof DashboardCatalogWidgetSchema>
export type DashboardCatalogAddon = z.infer<typeof DashboardCatalogAddonSchema>
export type DashboardCatalogAddonState = z.infer<typeof DashboardCatalogAddonStateSchema>

export { DashboardCatalogSchema, EnrichedWidgetMetadataSchema }
