/**
 * The permission tree's model (planning#921). Pure: no React, no I/O.
 *
 * The tree is drawn from the feature catalog and from nothing else: one group per app, the app
 * root first, then its features. An override is a map from permission id to `grant` / `revoke`;
 * a permission that is not in the map is at its default. The same map serves a person's
 * overrides (the Users modal) and the viewer role's overrides (the Permissions tab).
 */
import type { FeatureCatalogEntry, FeatureOverrideEffect, GrantItem } from '@dominevo/types'

/** What the operator picks for one permission. */
export type PermissionChoice = 'default' | FeatureOverrideEffect

/** Overrides keyed by permission id (a feature id or `app:<appId>`). */
export type PermissionOverrides = Readonly<Record<string, FeatureOverrideEffect>>

/** One drawn row. */
export interface PermissionRow {
  readonly entry: FeatureCatalogEntry
  /** The state without an override at this level: the baseline when it names the row, else the declaration. */
  readonly defaultOn: boolean
}

/** One app: its root, then its features. */
export interface PermissionGroup {
  readonly appId: string
  readonly root: PermissionRow | null
  readonly features: readonly PermissionRow[]
}

function rowOf(
  entry: FeatureCatalogEntry,
  baseline: PermissionOverrides,
  onlyGranted: boolean,
): PermissionRow {
  if (onlyGranted) return { entry, defaultOn: false }
  const named = baseline[entry.id]
  const defaultOn = named === undefined ? entry.defaultRoles.includes('viewer') : named === 'grant'
  return { entry, defaultOn }
}

/**
 * Group the catalog by app, in the order apps first appear; the root leads its group.
 * `onlyGranted` draws a person limited to what is granted by name: a row nobody touched is off,
 * whatever the role or the declaration gives.
 */
export function buildGroups(
  catalog: readonly FeatureCatalogEntry[],
  baseline: PermissionOverrides = {},
  onlyGranted = false,
): readonly PermissionGroup[] {
  const order: string[] = []
  const byApp = new Map<string, { root: PermissionRow | null; features: PermissionRow[] }>()
  for (const entry of catalog) {
    let group = byApp.get(entry.app)
    if (group === undefined) {
      group = { root: null, features: [] }
      byApp.set(entry.app, group)
      order.push(entry.app)
    }
    const row = rowOf(entry, baseline, onlyGranted)
    if (entry.kind === 'app-root') group.root = row
    else group.features.push(row)
  }
  return order.map((appId) => {
    const group = byApp.get(appId)
    return {
      appId,
      root: group?.root ?? null,
      features: group?.features ?? [],
    }
  })
}

/** The choice a row currently shows. */
export function choiceOf(overrides: PermissionOverrides, id: string): PermissionChoice {
  return overrides[id] ?? 'default'
}

/** Whether the permission is effectively on at this level. */
export function isOn(row: PermissionRow, overrides: PermissionOverrides): boolean {
  const choice = choiceOf(overrides, row.entry.id)
  return choice === 'default' ? row.defaultOn : choice === 'grant'
}

/** Whether the group's features are unreachable because the root is off. */
export function isGroupMuted(group: PermissionGroup, overrides: PermissionOverrides): boolean {
  return group.root !== null && !isOn(group.root, overrides)
}

/** A copy of the map with one choice applied; `default` removes the entry. */
export function withChoice(
  overrides: PermissionOverrides,
  id: string,
  choice: PermissionChoice,
): PermissionOverrides {
  const { [id]: _removed, ...rest } = overrides
  return choice === 'default' ? rest : { ...rest, [id]: choice }
}

/** How many of the permissions shown in the tree differ from the default; an id the catalog no longer lists is not counted. */
export function shownChangedCount(
  overrides: PermissionOverrides,
  catalog: readonly FeatureCatalogEntry[],
): number {
  const shown = new Set(catalog.map((entry) => entry.id))
  return Object.keys(overrides).filter((id) => shown.has(id)).length
}

/** The feature items among a person's grant items. */
export function featureItemsOf(items: readonly GrantItem[]): readonly GrantItem[] {
  return items.filter((item) => item.kind === 'feature')
}

/** A person's feature items as an override map (a later item for an id wins). */
export function overridesOfItems(items: readonly GrantItem[]): PermissionOverrides {
  const map: Record<string, FeatureOverrideEffect> = {}
  for (const item of items) {
    if (item.kind === 'feature') map[item.featureId] = item.effect
  }
  return map
}

/**
 * Apply one choice to a list of grant items. Every other item keeps its place, an id the
 * catalog no longer lists included; a new override is appended.
 */
export function withFeatureChoice(
  items: readonly GrantItem[],
  featureId: string,
  choice: PermissionChoice,
): readonly GrantItem[] {
  const rest = items.filter((item) => !(item.kind === 'feature' && item.featureId === featureId))
  return choice === 'default' ? rest : [...rest, { kind: 'feature', featureId, effect: choice }]
}
