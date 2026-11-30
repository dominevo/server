/**
 * The shapes the Addons page works with: one installed addon as the page reads
 * it (`AddonListItem`), a package that ships several addons (`BundleGroup`) and
 * the per-node deployment status the cluster reports for it.
 */

export interface AddonManifest {
  id: string
  name: string
  version: string
  description?: string
  capabilities: readonly (string | { name: string; mode?: string })[]
  requiredFeatures?: readonly string[]
  removable?: boolean
  protected?: boolean
  components?: string[]
  packageName: string
  packageVersion: string
  packageDisplayName?: string
  /** Path to a bundled SVG icon, relative to the addon dir (e.g. `assets/icon.svg`). */
  icon?: string
  /** Bundle metadata when the npm package ships multiple entries. */
  bundle?: { displayName: string; description?: string; icon?: string }
}

export interface AddonHealth {
  phase: 'pending' | 'healthy' | 'failed'
  retryCount: number
  firstFailureAt: number | null
  lastAttemptAt: number | null
  lastError: { message: string; stack?: string } | null
  nextRetryAt: number | null
  alertEmitted: boolean
  retrying: boolean
  inGracePeriod: boolean
}

/** Where an addon may be deployed. Mirrors `AddonPlacement` in @dominevo/types. */
export type AddonPlacement = 'hub-only' | 'agent-only' | 'any-node'

export type AddonInstallSource = 'npm' | 'local' | 'upload'

export interface AddonListItem {
  manifest: AddonManifest
  enabled: boolean
  source?: 'core' | 'installed'
  installSource?: AddonInstallSource
  installedOn?: string[]
  process?: { pid?: number; mode: 'forked' | 'in-process'; state: string; reason?: string }
  /** True when a pre-update backup is on disk and rollback is possible. */
  hasBackup?: boolean
  /** Kernel health snapshot from AddonHealthMonitor. Null when monitor doesn't track this package. */
  health?: AddonHealth | null
  /**
   * Effective execution placement, lifted from the addon's
   * `declaration.execution.placement`. Undefined means `hub-only`.
   */
  placement?: AddonPlacement
}

/** A package that ships several addons, shown as one card. */
export interface BundleGroup {
  packageName: string
  displayName: string
  version: string
  installSource?: AddonInstallSource
  /** The manifest's `dominevo.bundle` metadata (operator-curated name and description). */
  bundle?: { displayName: string; description?: string; icon?: string }
  addons: AddonListItem[]
}

export interface ClusterNodeStatus {
  nodeId: string
  name: string
  version: string
  status: string
  synced: boolean
}

export interface ClusterAddonStatus {
  hubVersion: string
  nodes: readonly ClusterNodeStatus[]
}

/** The update a node cannot take yet, and the server version it waits for. */
export interface BlockedUpdate {
  readonly latestVersion: string
  readonly requiredServer: string
}
