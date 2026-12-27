/**
 * The cluster read tools `ops_status` and `ops_update_check` (`clusterUpdate.getClusterStatus`,
 * `clusterUpdate.checkClusterUpdates`): the shapes they answer with and the pure verdicts every
 * reader of a node's update state shares (the hub's answer, `ops_update_apply`, the version
 * banner), so no two of them can disagree about what is pending.
 *
 * Reads are bounded and say when they were cut. A part that could not be read is `null` with a
 * fixed reason code in `unavailable` (never a raw error, never a zero or an empty list), and a node
 * whose status could not be read says so in `unreadable`.
 */
import { z } from 'zod'
import { WrapperKindSchema, type WrapperKind } from '../capabilities/server-management.cap.js'
import { NC_SERVER_PACKAGE_NAME } from '../notification/scope-picker-items.js'
import { ReadFailureCodeSchema } from './read-failure.js'

export const CLUSTER_STATUS_NODE_LIMIT = 40
export const CLUSTER_STATUS_ALERT_LIMIT = 10
export const CLUSTER_STATUS_UPDATE_LIMIT = 20
export const CLUSTER_UPDATE_CHECK_ADDON_LIMIT = 30

/** The fields of an addon update entry that decide whether the cluster job applies it. */
export interface ClusterAddonUpdateCandidate {
  readonly name: string
  readonly category?: string
  readonly blockedBy?: readonly unknown[]
}

/**
 * The ONE rule for which addon updates the one-job cluster update applies: an
 * ordinary addon (`category === 'addon'`, so a missing category is not one),
 * never the server package itself (the framework travels with its closure) and
 * never one held for a server minimum (`blockedBy` present, even empty).
 * The hub's plan and every read-only tool that reports "pending" call this.
 */
export function isClusterApplicableAddonUpdate(
  update: ClusterAddonUpdateCandidate,
  systemPackage: string,
): boolean {
  return (
    update.category === 'addon' && update.name !== systemPackage && update.blockedBy === undefined
  )
}

// ── addon update partition (moved from the CLI) ──────────────────────────────

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

/**
 * True when `installed` is a prerelease build (a dev closure, `1.2.942-dev.<epoch>`)
 * whose base version is above `target`: an older registry version must never be
 * offered over it. A plain release that moved down is not this case.
 */
export function installedIsNewerDevBuild(installed: string, target: string): boolean {
  const i = SEMVER.exec(installed.trim())
  const t = SEMVER.exec(target.trim())
  if (!i || !t || i[4] === undefined) return false
  for (let k = 1; k <= 3; k += 1) {
    const a = Number(i[k])
    const b = Number(t[k])
    if (a !== b) return a > b
  }
  return false
}

export const INSTALLED_NEWER_NOTE = 'installed is newer (dev build); not an update'

export interface InstalledNewer {
  readonly name: string
  readonly installed: string
  readonly registry: string
  readonly note: typeof INSTALLED_NEWER_NOTE
}

/** Split a hub's addon update list into real updates and installs that are ahead of the registry. */
export function partitionAddonUpdates<
  T extends {
    readonly name: string
    readonly currentVersion: string
    readonly latestVersion: string
  },
>(
  updates: readonly T[],
): { readonly offer: readonly T[]; readonly installedNewer: readonly InstalledNewer[] } {
  const offer: T[] = []
  const installedNewer: InstalledNewer[] = []
  for (const u of updates) {
    if (installedIsNewerDevBuild(u.currentVersion, u.latestVersion)) {
      installedNewer.push({
        name: u.name,
        installed: u.currentVersion,
        registry: u.latestVersion,
        note: INSTALLED_NEWER_NOTE,
      })
    } else offer.push(u)
  }
  return { offer, installedNewer }
}

export type HeldReason = 'ships-with-server' | 'blocked-by-requirement'

export interface HeldAddonUpdate {
  readonly name: string
  readonly from: string
  readonly to: string
  readonly reason: HeldReason
}

export interface ClusterApplicability {
  readonly name: string
  readonly category?: string
  readonly isSystem?: boolean
  readonly blockedBy?: readonly unknown[]
}

/**
 * Why the hub's one-job cluster update will NOT update this addon, or `null`
 * when it will. The yes/no is the hub's own predicate
 * (`isClusterApplicableAddonUpdate`, shared from `@dominevo/types`); this only
 * names the reason. `ops_status`, `ops_update_check`, the version banner and
 * `ops_update_apply` all read it, so they cannot disagree about what is pending.
 */
export function heldReasonOf(update: ClusterApplicability): HeldReason | null {
  if (isClusterApplicableAddonUpdate(update, NC_SERVER_PACKAGE_NAME)) return null
  return update.blockedBy !== undefined ? 'blocked-by-requirement' : 'ships-with-server'
}

/** Split real addon updates into those the cluster job applies and those it holds back. */
export function splitClusterApplicable<
  T extends ClusterApplicability & {
    readonly name: string
    readonly currentVersion: string
    readonly latestVersion: string
  },
>(
  updates: readonly T[],
): { readonly applicable: readonly T[]; readonly held: readonly HeldAddonUpdate[] } {
  const applicable: T[] = []
  const held: HeldAddonUpdate[] = []
  for (const u of updates) {
    const reason = heldReasonOf(u)
    if (reason === null) applicable.push(u)
    else held.push({ name: u.name, from: u.currentVersion, to: u.latestVersion, reason })
  }
  return { applicable, held }
}

// ── per-node verdicts (moved from the CLI) ───────────────────────────────────

/** The fields of a node's server status the verdicts read; `ServerPackageStatus` satisfies it. */
export interface NodeServerStatus {
  readonly runningVersion: string | null
  readonly installedVersion?: string | null
  readonly latestVersion?: string | null
  readonly pendingVersion?: string | null
  readonly restartRequired?: boolean
  readonly updateAvailable?: boolean
  readonly updateState?: string
  readonly lastCheckedAtMs?: number | null
  readonly rolledBack?: {
    readonly fromVersion: string
    readonly toVersion: string | null
    readonly reason: string
  } | null
  readonly imageContract?: {
    readonly state: 'in-sync' | 'behind-patch' | 'behind-series' | 'ahead' | 'unknown'
    readonly seedVersion: string | null
    readonly imageVersion?: string | null
    readonly contractVersion: string | null
    readonly message?: string
  }
  readonly wrapper?: { readonly kind: WrapperKind }
}

export const ServerVerdictSchema = z.object({
  running: z.string().nullable(),
  installed: z.string().nullable(),
  latest: z.string().nullable(),
  pending: z.string().nullable(),
  updateAvailable: z.boolean().nullable(),
  restartRequired: z.boolean().nullable(),
  updateState: z.string().nullable(),
  rolledBack: z
    .object({ from: z.string(), to: z.string().nullable(), reason: z.string() })
    .nullable(),
  /** Age of the registry check `latest` came from; `null` = never checked. */
  latestCheckedAt: z.string().nullable(),
})
export type ServerVerdict = z.infer<typeof ServerVerdictSchema>

export function serverVerdict(status: NodeServerStatus): ServerVerdict {
  return {
    running: status.runningVersion,
    installed: status.installedVersion ?? null,
    latest: status.latestVersion ?? null,
    pending: status.pendingVersion ?? null,
    updateAvailable: status.updateAvailable ?? null,
    restartRequired: status.restartRequired ?? null,
    updateState: status.updateState ?? null,
    rolledBack: status.rolledBack
      ? {
          from: status.rolledBack.fromVersion,
          to: status.rolledBack.toVersion,
          reason: status.rolledBack.reason,
        }
      : null,
    latestCheckedAt:
      status.lastCheckedAtMs !== undefined && status.lastCheckedAtMs !== null
        ? new Date(status.lastCheckedAtMs).toISOString()
        : null,
  }
}

export const WrapperVerdictSchema = z.object({
  kind: WrapperKindSchema.nullable(),
  /** `null`: nothing was proved either way (no contract, `unknown`, `ahead`). */
  behind: z.boolean().nullable(),
  state: z.string().nullable(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  message: z.string().nullable(),
  /** Present only when `behind`; the tools never perform these. */
  instructions: z.array(z.string()),
})
export type WrapperVerdict = z.infer<typeof WrapperVerdictSchema>

export function wrapperInstructions(kind: WrapperKind | null): readonly string[] {
  switch (kind) {
    case 'docker':
      return [
        'The image is replaced, not the closure: pull the new image and RECREATE the container (a plain restart keeps the old image).',
        'Docker Compose: `docker compose pull` then `docker compose up -d`.',
        'Unraid: Docker tab, "Check for updates", then apply the update on the Dominevo container (it is recreated from the new image; keep the same appdata paths).',
        'Proxmox LXC: recreate the container the way it was installed; `setup_install_guide` with hostKind "proxmox-lxc" returns the official steps.',
        'Back up the data volume first; no tool here does it.',
      ]
    case 'electron':
      return [
        'Update the Dominevo desktop app on that machine: install the new app version (the in-app update, or reinstall from the release) and let the app restart.',
        'The server closure update does not change the app bundle.',
      ]
    case 'native':
      return [
        'This node runs as a bare host process: update the package or service that starts it (the starter is not delivered by the closure update), then restart the service.',
      ]
    default:
      return [
        'The shell this node runs in could not be identified; check how it was installed (`setup_install_guide` lists the routes) and update it that way.',
      ]
  }
}

export function wrapperVerdict(status: NodeServerStatus): WrapperVerdict {
  const kind = status.wrapper?.kind ?? null
  const contract = status.imageContract
  if (contract === undefined) {
    return {
      kind,
      behind: null,
      state: null,
      from: null,
      to: null,
      message:
        'this node reports no image contract (its server predates it); the shell is unverified',
      instructions: [],
    }
  }
  if (contract.imageVersion === undefined) {
    return {
      kind,
      behind: null,
      state: 'unknown',
      from: null,
      to: null,
      message:
        'the server of this node still compares its baked version with npm, which says nothing about the image or app; update the server of the node to know',
      instructions: [],
    }
  }
  const behind =
    contract.state === 'behind-patch' || contract.state === 'behind-series'
      ? true
      : contract.state === 'in-sync'
        ? false
        : null
  return {
    kind,
    behind,
    state: contract.state,
    from: contract.imageVersion,
    to: contract.contractVersion,
    message: contract.message ?? null,
    instructions: behind === true ? [...wrapperInstructions(kind)] : [],
  }
}

/** Does the node's server closure need an apply? Unknown counts as "no claim". */
export function needsServerUpdate(verdict: ServerVerdict): boolean {
  return verdict.updateAvailable === true || verdict.restartRequired === true
}

export const AddonDriftSchema = z.object({
  packageName: z.string(),
  nodeId: z.string(),
  hubVersion: z.string(),
  nodeVersion: z.string().nullable(),
})
export type AddonDrift = z.infer<typeof AddonDriftSchema>

export interface InstallationRow {
  readonly packageName: string
  readonly nodeId: string
  readonly isHub: boolean
  readonly version: string | null
}

/** An addon package whose version on a node differs from the hub's. */
export function addonDrift(rows: readonly InstallationRow[]): readonly AddonDrift[] {
  const hubVersion = new Map<string, string>()
  for (const row of rows) {
    if (row.isHub && row.version !== null) hubVersion.set(row.packageName, row.version)
  }
  const drift: AddonDrift[] = []
  for (const row of rows) {
    if (row.isHub) continue
    const hub = hubVersion.get(row.packageName)
    if (hub === undefined) continue
    if (row.version !== hub) {
      drift.push({
        packageName: row.packageName,
        nodeId: row.nodeId,
        hubVersion: hub,
        nodeVersion: row.version,
      })
    }
  }
  return drift
}

// ── ops_status ───────────────────────────────────────────────────────────────

export const ClusterNodeFlagSchema = z.enum(['online-but-capless'])

export const ClusterStatusNodeSchema = z.object({
  id: z.string(),
  name: z.string(),
  online: z.boolean(),
  isHub: z.boolean(),
  /**
   * Whether the hub holds this agent's capability registration. `null` for the hub (it hosts the
   * registry) and for an offline node: no claim is made.
   */
  capabilitiesRegistered: z.boolean().nullable(),
  /** `online-but-capless`: the node answers but registered no capability. */
  flags: z.array(ClusterNodeFlagSchema),
  /**
   * The node's OS as the hub's node history holds it. `null` when the history could not be read or
   * holds no row for the node: never guessed.
   */
  platform: z.string().nullable(),
  /**
   * Distinct capabilities the hub's registry holds for this node (no topology walk). `null` for an
   * offline node or one the registry has no manifest for, never 0.
   */
  capabilityCount: z.number().int().nonnegative().nullable(),
  /** `null` with `unreadable`: the read failed or the node is offline, never "none". */
  serverVersion: z.string().nullable(),
  restartRequired: z.boolean().nullable(),
  updateAvailable: z.boolean().nullable(),
  wrapperUpdateAvailable: z.boolean().nullable(),
  wrapperFrom: z.string().nullable(),
  wrapperTo: z.string().nullable(),
  unreadable: z.enum(['offline', 'timeout', 'unavailable', 'failed']).nullable(),
})
export type ClusterStatusNode = z.infer<typeof ClusterStatusNodeSchema>

export const ClusterStatusAlertsSchema = z.object({
  active: z.number().int().nonnegative(),
  bySeverity: z.record(z.string(), z.number().int().nonnegative()),
  top: z.array(z.object({ severity: z.string(), title: z.string() })),
  truncated: z.number().int().nonnegative(),
})

export const HeldAddonUpdateSchema = z.object({
  name: z.string(),
  from: z.string(),
  to: z.string(),
  reason: z.enum(['ships-with-server', 'blocked-by-requirement']),
})

export const InstalledNewerSchema = z.object({
  name: z.string(),
  installed: z.string(),
  registry: z.string(),
  note: z.literal('installed is newer (dev build); not an update'),
})

export const AddonUpdatesSummarySchema = z.object({
  items: z.array(
    z.object({ name: z.string(), from: z.string(), to: z.string(), framework: z.boolean() }),
  ),
  truncated: z.number().int().nonnegative(),
  installedNewer: z.array(InstalledNewerSchema),
  /** Listed by the hub but not applied by the cluster job: they ride the server update. */
  heldWithServer: z.array(HeldAddonUpdateSchema),
  /** The addon list answers for the hub node only. */
  node: z.literal('hub'),
})

export const ClusterStatusResultSchema = z.object({
  /**
   * Read from the hub's node registry (no per-node walk). `null` when the registry could not be
   * read; `nodesComplete: false` when the durable node history never answered, so an offline node
   * the hub knows may be missing.
   */
  nodes: z.array(ClusterStatusNodeSchema).nullable(),
  nodesComplete: z.boolean().nullable(),
  nodesTruncated: z.number().int().nonnegative(),
  alerts: ClusterStatusAlertsSchema.nullable(),
  addonsNeedingUpdate: AddonUpdatesSummarySchema.nullable(),
  /** What could not be read, by part, as a fixed reason code. Empty when everything answered. */
  unavailable: z.record(z.string(), ReadFailureCodeSchema),
})
export type ClusterStatusResult = z.infer<typeof ClusterStatusResultSchema>

// ── ops_update_check ─────────────────────────────────────────────────────────

export const UpdateCheckNodeSchema = z.object({
  id: z.string(),
  name: z.string(),
  isHub: z.boolean(),
  online: z.boolean(),
  capabilitiesRegistered: z.boolean().nullable(),
  flags: z.array(ClusterNodeFlagSchema),
  server: ServerVerdictSchema.nullable(),
  serverNeedsUpdate: z.boolean().nullable(),
  wrapper: WrapperVerdictSchema.nullable(),
  /** Why `server` and `wrapper` are null. */
  unreadable: z.enum(['offline', 'timeout', 'unavailable', 'failed']).nullable(),
  addonsBehindHub: z.array(AddonDriftSchema),
})

export const CliLatestSchema = z.object({
  package: z.string(),
  /** `null` when the registry did not answer (the reason is in `unavailable.cliLatest`). */
  latest: z.string().nullable(),
  /** ISO time of the registry read this value comes from. */
  checkedAt: z.string().nullable(),
})

export const UpdateCheckResultSchema = z.object({
  nodes: z.array(UpdateCheckNodeSchema).nullable(),
  nodesTruncated: z.number().int().nonnegative(),
  hubAddons: AddonUpdatesSummarySchema.nullable(),
  /** The latest published CLI version, read by the hub from the npm registry (cached). */
  cliLatest: CliLatestSchema,
  summary: z.object({
    serverUpdateNeeded: z.array(z.string()),
    wrapperUpdateNeeded: z.array(z.string()),
    offline: z.array(z.string()),
    capless: z.array(z.string()),
    nodesWithAddonDrift: z.array(z.string()),
  }),
  unavailable: z.record(z.string(), ReadFailureCodeSchema),
  note: z.string(),
})
export type UpdateCheckResult = z.infer<typeof UpdateCheckResultSchema>
