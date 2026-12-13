/**
 * addons-model — what the Addons tab shows about each installed addon, pure: its status, whether its
 * package has a newer version, which rows pass the filters, and which settings forms it has.
 */
import { runnerStatus, type HealthStatus } from '../home/health-model.js'
import type { PackageUpdate } from '../home/home-schemas.js'
import type { InstalledAddon, SettingsIndexEntry } from './system-schemas.js'

/** The scope of the settings the addon detail edits: one value for every node. */
export const CLUSTER_SCOPE = 'cluster'

export type AddonFilter = 'updates' | 'problems'

export interface AddonRow {
  readonly addon: InstalledAddon
  readonly status: HealthStatus
  /** `null`: no newer version is known, or the updates read has not answered. */
  readonly update: PackageUpdate | null
}

/** A failed load wins over the runner's word; no runner reported is `unknown`, never `offline`. */
export function addonStatus(addon: InstalledAddon): HealthStatus {
  if (addon.healthPhase === 'failed') return 'failed'
  return addon.process === null ? 'unknown' : runnerStatus(addon.process.state)
}

/** Every addon with its status and its package's update, by name. `updates` `null` = not known yet. */
export function buildAddonRows(
  addons: readonly InstalledAddon[],
  updates: readonly PackageUpdate[] | null,
): readonly AddonRow[] {
  return [...addons]
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((addon) => ({
      addon,
      status: addonStatus(addon),
      update: updates?.find((u) => u.name === addon.packageName) ?? null,
    }))
}

/** The version an update would install, or `null` when there is none the node can take. */
export function updateTargetOf(row: AddonRow): string | null {
  return row.update === null || row.update.blocked ? null : row.update.latestVersion
}

function passes(row: AddonRow, filter: AddonFilter): boolean {
  return filter === 'updates' ? row.update !== null : row.status === 'failed'
}

/** The rows that pass every picked filter and whose name, id or package matches the search. */
export function filterAddonRows(
  rows: readonly AddonRow[],
  filters: readonly AddonFilter[],
  matches: (text: string) => boolean,
): readonly AddonRow[] {
  return rows.filter(
    (row) =>
      filters.every((filter) => passes(row, filter)) &&
      matches(`${row.addon.name} ${row.addon.id} ${row.addon.packageName}`),
  )
}

export function isAddonFilter(value: string): value is AddonFilter {
  return value === 'updates' || value === 'problems'
}

/** The capabilities under which the addon declares cluster-wide settings, each one a form. */
export function settingsCapsOf(
  index: readonly SettingsIndexEntry[],
  addonId: string,
): readonly string[] {
  const caps = new Set<string>()
  for (const entry of index) {
    if (entry.addonId === addonId && entry.scope === CLUSTER_SCOPE) caps.add(entry.cap)
  }
  return [...caps].sort((a, b) => a.localeCompare(b))
}
