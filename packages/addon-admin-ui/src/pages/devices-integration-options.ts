import type { DeviceListIntegrationOption } from '@dominevo/ui-library'

/** The slice of an `integrations.list` row the filter reads. */
interface InstanceRow {
  readonly addonId: string
}

/** The slice of an `integrations.getAvailableTypes` row the filter reads. */
interface AddonTypeRow {
  readonly addonId: string
  readonly name: string
}

/**
 * The Devices integration filter: ONE entry per integration ADDON, named generically
 * ("Reolink"), not one per instance ("Casa", "Homehub") — picking it matches every device
 * of that addon, whichever instance it belongs to. The instance has its own column.
 * Only addons that have an integration row are offered: personal-device addons (no integration
 * instance) are intentionally not filterable here.
 * An addon the catalogue does not name (not installed any more) is listed by its id.
 */
export function integrationAddonOptions(
  instances: readonly InstanceRow[],
  types: readonly AddonTypeRow[],
): readonly DeviceListIntegrationOption[] {
  const nameOf = new Map(types.map((type) => [type.addonId, type.name]))
  const addonIds = [...new Set(instances.map((instance) => instance.addonId))]
  return addonIds
    .map((addonId) => ({ id: addonId, name: nameOf.get(addonId) ?? addonId }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
