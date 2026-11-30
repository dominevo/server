/**
 * The Addons page roster, as pure functions: normalise the wire rows, group a
 * package's addons into one bundle, classify each entry (section, status) and
 * order them. No React, no router.
 */
import type { AddonListItem as RawAddonListItem } from '@dominevo/types'
import type {
  AddonListItem,
  AddonPlacement,
  BundleGroup,
  ClusterAddonStatus,
} from '../components/addons/addon-types'
import { addonProcessProblem } from './addon-process-problem'

/** One card / row: a single addon, or a package of several. */
export interface RosterItem {
  /** Package name for a bundle, addon id for a single addon. */
  readonly key: string
  /** The addon the card speaks for (the first one of a bundle). */
  readonly addon: AddonListItem
  readonly bundle?: BundleGroup
}

export type AddonStatus = 'ok' | 'error' | 'update' | 'updating' | 'offline'
export type RosterSection = 'updates' | 'integrations' | 'services' | 'system'
export const ROSTER_SORTS = ['type', 'name', 'source'] as const
export type RosterSort = (typeof ROSTER_SORTS)[number]

export function isRosterSort(value: string): value is RosterSort {
  return ROSTER_SORTS.some((sort) => sort === value)
}

/** Source filter in `?source=`: exclusive npm vs local/dev. */
export type AddonSourceFilter = 'npm' | 'dev'

export function parseAddonSourceFilter(raw: string | null): AddonSourceFilter | null {
  return raw === 'npm' || raw === 'dev' ? raw : null
}

/** npm registry vs dev link (`installSource === 'local'`). */
export function addonSourceBucket(installSource: string | undefined): AddonSourceFilter {
  return installSource === 'local' ? 'dev' : 'npm'
}

/**
 * Whether an addon (declared with `execution.placement`) can be deployed to the
 * selected node: `hub-only` (or unset) only the hub, `agent-only` only agents,
 * `any-node` every node.
 */
export function isAddonForNode(placement: AddonPlacement | undefined, isHub: boolean): boolean {
  const effective: AddonPlacement = placement ?? 'hub-only'
  if (effective === 'any-node') return true
  if (effective === 'hub-only') return isHub
  return !isHub
}

/**
 * The wire type of `addons.list` is loose: narrow it to the page's
 * `AddonListItem`. A row without a manifest is dropped.
 */
export function normaliseAddon(raw: unknown): AddonListItem | null {
  const typed = raw as RawAddonListItem | null
  if (!typed?.manifest) return null
  const manifest: AddonListItem['manifest'] = {
    ...typed.manifest,
    name: typed.manifest.name ?? typed.manifest.id,
    version: typed.manifest.version ?? '0.0.0',
    capabilities: typed.manifest.capabilities ?? [],
  }
  const rawProcess = (
    typed as { process?: { pid?: number; mode?: string; state?: string; reason?: string } }
  ).process
  const process = rawProcess
    ? {
        pid: rawProcess.pid,
        mode: (rawProcess.mode === 'forked' ? 'forked' : 'in-process') as 'forked' | 'in-process',
        state: rawProcess.state ?? 'unknown',
        ...(rawProcess.reason !== undefined ? { reason: rawProcess.reason } : {}),
      }
    : undefined
  const rawHealth = (typed as { health?: AddonListItem['health'] }).health
  // The placement is `declaration.execution.placement`; `manifest.execution` is
  // a fallback for wire shapes that do not surface `declaration`.
  const declExec = typed.declaration?.execution
  const manifestExec = (typed.manifest as { execution?: { placement?: AddonPlacement } }).execution
  const placement: AddonPlacement | undefined = declExec?.placement ?? manifestExec?.placement
  return {
    manifest,
    enabled: true,
    source: typed.source as 'core' | 'installed',
    installSource: typed.installSource,
    installedOn: [],
    ...(process ? { process } : {}),
    hasBackup: typed.hasBackup,
    ...(rawHealth ? { health: rawHealth } : {}),
    ...(placement ? { placement } : {}),
  }
}

/**
 * Group the addons of one npm package into a bundle. A package is a bundle when
 * its manifest declares `dominevo.bundle` or it ships two or more addons.
 * `grouped: false` lists every addon on its own.
 */
export function buildRoster(addons: readonly AddonListItem[], grouped: boolean): RosterItem[] {
  if (!grouped) return addons.map((addon) => ({ key: addon.manifest.id, addon }))
  const packages = new Map<string, BundleGroup>()
  const ungrouped: AddonListItem[] = []
  for (const addon of addons) {
    const pkgName = addon.manifest.packageName
    if (!pkgName) {
      ungrouped.push(addon)
      continue
    }
    const existing = packages.get(pkgName)
    if (existing) {
      existing.addons.push(addon)
      continue
    }
    const bundleMeta = addon.manifest.bundle
    packages.set(pkgName, {
      packageName: pkgName,
      displayName:
        bundleMeta?.displayName ?? addon.manifest.packageDisplayName ?? addon.manifest.name,
      version: addon.manifest.packageVersion,
      addons: [addon],
      ...(addon.installSource !== undefined ? { installSource: addon.installSource } : {}),
      ...(bundleMeta !== undefined ? { bundle: bundleMeta } : {}),
    })
  }
  const items: RosterItem[] = []
  for (const group of packages.values()) {
    const first = group.addons[0]!
    if (group.bundle !== undefined || group.addons.length >= 2) {
      items.push({ key: group.packageName, addon: first, bundle: group })
    } else {
      items.push({ key: first.manifest.id, addon: first })
    }
  }
  return [...items, ...ungrouped.map((addon): RosterItem => ({ key: addon.manifest.id, addon }))]
}

export function rosterName(item: RosterItem): string {
  return item.bundle?.displayName ?? item.addon.manifest.name
}

export function rosterPackageName(item: RosterItem): string {
  return item.bundle?.packageName ?? item.addon.manifest.packageName
}

export function rosterVersion(item: RosterItem): string {
  return item.bundle?.version ?? item.addon.manifest.packageVersion ?? item.addon.manifest.version
}

export function rosterInstallSource(item: RosterItem): AddonListItem['installSource'] {
  return item.bundle?.installSource ?? item.addon.installSource
}

export function rosterDescription(item: RosterItem): string | undefined {
  return item.bundle
    ? (item.bundle.bundle?.description ?? item.bundle.addons[0]?.manifest.description)
    : item.addon.manifest.description
}

/** The addons a roster entry speaks for. */
export function rosterMembers(item: RosterItem): readonly AddonListItem[] {
  return item.bundle?.addons ?? [item.addon]
}

/** A health failure is surfaced only after the grace period of the boot. */
export function addonHealthFailed(addon: AddonListItem): boolean {
  return addon.health?.phase === 'failed' && !addon.health.inGracePeriod
}

export function rosterHasError(item: RosterItem): boolean {
  return rosterMembers(item).some(
    (a) => addonProcessProblem(a.process) !== null || addonHealthFailed(a),
  )
}

/** Every node of the cluster reports the addon offline. */
export function isOfflineEverywhere(status: ClusterAddonStatus | undefined): boolean {
  return (
    status !== undefined &&
    status.nodes.length > 0 &&
    status.nodes.every((node) => node.status === 'offline')
  )
}

export interface NodeSyncCount {
  readonly synced: number
  readonly total: number
}

/** Nodes that run the addon at the hub's version, out of the nodes that run it. */
export function syncedNodeCount(status: ClusterAddonStatus | undefined): NodeSyncCount | null {
  if (status === undefined || status.nodes.length === 0) return null
  return {
    synced: status.nodes.filter((n) => n.synced && n.status !== 'offline').length,
    total: status.nodes.length,
  }
}

export interface StatusInput {
  readonly item: RosterItem
  readonly update: string | undefined
  readonly updating: boolean
  /** Every component reports the addon offline on every node. */
  readonly offline: boolean
}

export function rosterStatus({ item, update, updating, offline }: StatusInput): AddonStatus {
  if (updating) return 'updating'
  if (rosterHasError(item)) return 'error'
  if (offline) return 'offline'
  if (update !== undefined) return 'update'
  return 'ok'
}

/** Packages that ship with the platform, or that the operator cannot remove. */
export function isSystemAddon(item: RosterItem): boolean {
  return (
    item.addon.source === 'core' || rosterMembers(item).some((a) => a.manifest.protected === true)
  )
}

export interface SectionInput {
  readonly item: RosterItem
  readonly hasUpdateOffer: boolean
  /** `null` while the integration types have not answered. */
  readonly integrationAddonIds: ReadonlySet<string> | null
}

export function rosterSection({
  item,
  hasUpdateOffer,
  integrationAddonIds,
}: SectionInput): RosterSection {
  if (hasUpdateOffer) return 'updates'
  if (rosterMembers(item).some((a) => integrationAddonIds?.has(a.manifest.id) === true)) {
    return 'integrations'
  }
  return isSystemAddon(item) ? 'system' : 'services'
}

export function sortRoster(items: readonly RosterItem[], sortBy: RosterSort): RosterItem[] {
  const sorted = [...items]
  const byName = (a: RosterItem, b: RosterItem): number =>
    rosterName(a).localeCompare(rosterName(b))
  switch (sortBy) {
    case 'type':
      // Bundles first, then singles
      return sorted.sort((a, b) => {
        const aBundle = a.bundle !== undefined ? 0 : 1
        const bBundle = b.bundle !== undefined ? 0 : 1
        return aBundle !== bBundle ? aBundle - bBundle : byName(a, b)
      })
    case 'name':
      return sorted.sort(byName)
    case 'source':
      return sorted.sort((a, b) =>
        (rosterInstallSource(a) ?? '').localeCompare(rosterInstallSource(b) ?? ''),
      )
  }
}
