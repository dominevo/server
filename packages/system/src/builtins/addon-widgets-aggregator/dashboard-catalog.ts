/**
 * What any signed-in person reads of the widgets addons bring (planning#1695).
 *
 * The rows are built field by field. A field added to a widget declaration or to the addon roster
 * reaches nobody but administrators until it is written here and in `DashboardCatalogSchema`.
 */
import {
  type DashboardCatalogAddon,
  type DashboardCatalogAddonState,
  type DashboardCatalogWidget,
  type EnrichedWidgetMetadata,
  EnrichedWidgetMetadataSchema,
} from '@dominevo/types'
import { catalogSettingsForm } from './catalog-settings-form.js'

/** The part of an `addons.list` row this reads. */
export interface AddonRosterRow {
  readonly manifest: {
    readonly id: string
    readonly name?: string | undefined
    readonly nameKey?: string | undefined
    readonly capabilities?: readonly unknown[] | undefined
  }
  readonly process?: { readonly state: string } | undefined
}

/** A dashboard belongs to no integration, and is not the sign-in page. */
const isForDashboards = (widget: EnrichedWidgetMetadata): boolean =>
  widget.hosts.includes('dashboard') && !widget.requires.integrationContext && !widget.preAuth

function widgetOf(widget: EnrichedWidgetMetadata): DashboardCatalogWidget {
  const { addonId, stableId, requires, remote } = widget
  const configSchema = catalogSettingsForm(widget.configSchema)
  return {
    widgetId: `${addonId}/${stableId}`,
    addonId,
    stableId,
    label: widget.label,
    ...(widget.labelKey !== undefined && { labelKey: widget.labelKey }),
    ...(widget.description !== undefined && { description: widget.description }),
    ...(widget.descriptionKey !== undefined && { descriptionKey: widget.descriptionKey }),
    ...(widget.icon !== undefined && { icon: widget.icon }),
    ...(widget.order !== undefined && { order: widget.order }),
    hosts: widget.hosts,
    requires: {
      deviceContext: requires.deviceContext,
      ...(requires.hostApi !== undefined && { hostApi: requires.hostApi }),
      ...(requires.deviceTypes !== undefined && { deviceTypes: requires.deviceTypes }),
    },
    defaultSize: widget.defaultSize,
    allowedSizes: widget.allowedSizes,
    defaultRows: widget.defaultRows,
    ...(configSchema !== undefined && { configSchema }),
    bundleUrl: widget.bundleUrl,
    remote: {
      remoteName: remote.remoteName,
      exposedModule: remote.exposedModule,
      ...(remote.componentKey !== undefined && { componentKey: remote.componentKey }),
    },
  }
}

/** One row per widget: an addon that runs on several nodes lists the same ones on each. */
export function catalogWidgets(
  widgets: readonly EnrichedWidgetMetadata[],
): readonly DashboardCatalogWidget[] {
  // Parsed, because a declaration may leave out what has a default.
  const rows = widgets
    .map((widget) => EnrichedWidgetMetadataSchema.parse(widget))
    .filter(isForDashboards)
    .map(widgetOf)
  return [...new Map(rows.map((row) => [row.widgetId, row])).values()]
}

function stateOf(said: string | undefined): DashboardCatalogAddonState {
  if (said === 'starting' || said === 'running') return said
  return said === undefined || said === 'unknown' ? 'unknown' : 'stopped'
}

const bringsWidgets = ({ manifest }: AddonRosterRow): boolean =>
  (manifest.capabilities ?? []).some((declared) => {
    const name: unknown =
      typeof declared === 'object' && declared !== null ? Reflect.get(declared, 'name') : declared
    return name === 'addon-widgets-source'
  })

/** The addons that bring widgets: what else is installed is for administrators. */
export function catalogAddons(roster: readonly AddonRosterRow[]): readonly DashboardCatalogAddon[] {
  return roster.filter(bringsWidgets).map(({ manifest, process }) => ({
    id: manifest.id,
    name: manifest.name ?? manifest.id,
    ...(manifest.nameKey !== undefined && { nameKey: manifest.nameKey }),
    state: stateOf(process?.state),
  }))
}
