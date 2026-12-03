/**
 * System -> Addon settings (planning#897): which addons the page lists and which one it shows.
 *
 * The list is every addon that has a cluster setting, whether a feature page also draws it or not
 * (the page shows them all). An addon that declares only per-node or per-device settings is not
 * listed. Pure data, no React.
 */
import type { SettingsIndexEntry } from '@dominevo/types'

/** The addon ids with any cluster setting, sorted by id. */
export function addonsWithClusterSettings(
  entries: readonly SettingsIndexEntry[],
): readonly string[] {
  const ids = new Set<string>()
  for (const entry of entries) {
    if (entry.scope === 'cluster') ids.add(entry.addonId)
  }
  return [...ids].toSorted((a, b) => a.localeCompare(b))
}

/** The requested addon when it is listed, else the first one (`null` for an empty list). */
export function selectedAddonOf(
  requested: string | null,
  addonIds: readonly string[],
): string | null {
  if (requested !== null && addonIds.includes(requested)) return requested
  return addonIds[0] ?? null
}
