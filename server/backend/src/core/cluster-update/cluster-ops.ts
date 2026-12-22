/**
 * The hub's answers behind `ops_status` and `ops_update_check` (planning#1392): the node list from
 * the cheap registry (never the per-node topology walk), the verdicts shared with the CLI through
 * `@dominevo/types`, and the one rule for a failed read: a fixed reason code to the caller, the
 * original text to the hub log, tagged. A part that could not be read is `null`, never empty.
 */
import {
  addonDrift,
  CLUSTER_STATUS_ALERT_LIMIT,
  CLUSTER_STATUS_NODE_LIMIT,
  CLUSTER_STATUS_UPDATE_LIMIT,
  CLUSTER_UPDATE_CHECK_ADDON_LIMIT,
  failureCodeOf,
  needsServerUpdate,
  partitionAddonUpdates,
  serverVerdict,
  splitClusterApplicable,
  wrapperVerdict,
  type AddonDrift,
  type ClusterStatusNode,
  type ClusterStatusResult,
  type InstallationRow,
  type NodeDirectory,
  type NodeServerStatus,
  type ReadFailureCode,
  type UpdateCheckResult,
} from '@dominevo/types'

/** An addon update as the hub lists it, before the cluster-applicable split. */
export interface RawAddonUpdate {
  readonly name: string
  readonly currentVersion: string
  readonly latestVersion: string
  readonly category?: string
  readonly isSystem?: boolean
  readonly blockedBy?: readonly unknown[]
}

export interface AlertRow {
  readonly severity: string
  readonly title: string
  readonly status: string
}

export interface InstallationsRead {
  readonly installations: readonly InstallationRow[]
  readonly unreachableNodeIds: readonly string[]
}

export interface CliLatestRead {
  readonly package: string
  readonly latest: string
  readonly checkedAt: string
}

export interface ClusterOpsPorts {
  /** The cheap registry: in-memory liveness plus the durable history. No per-node RPC. */
  readonly readDirectory: () => Promise<NodeDirectory>
  /** Whether the hub holds this agent's capability registration. */
  readonly isNodeRegistered: (nodeId: string) => boolean
  /** Distinct capabilities the hub's registry holds for the node; `null` when it holds no manifest. */
  readonly readCapabilityCount: (nodeId: string) => number | null
  /** Node id to OS, from the hub's durable node history; `null` when that history is unreadable. */
  readonly readPlatforms: () => Promise<ReadonlyMap<string, string> | null>
  /** The node's server status; `null` for the hub. */
  readonly readServerStatus: (nodeId: string | null) => Promise<NodeServerStatus>
  /** `null` when no alerts provider is registered. */
  readonly readAlerts: () => Promise<readonly AlertRow[] | null>
  readonly listAddonUpdates: () => Promise<readonly RawAddonUpdate[]>
  readonly readInstallations: () => Promise<InstallationsRead>
  readonly readCliLatest: () => Promise<CliLatestRead>
  /** Every failed read lands here with the original text, tagged for the hub log. */
  readonly logFailure: (part: string, error: unknown) => void
}

const SEVERITY_ORDER = ['critical', 'error', 'warning', 'warn', 'info'] as const

type Reading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: ReadFailureCode }

async function attempt<T>(
  ports: ClusterOpsPorts,
  part: string,
  read: () => Promise<T>,
): Promise<Reading<T>> {
  try {
    return { ok: true, value: await read() }
  } catch (error) {
    ports.logFailure(part, error)
    return {
      ok: false,
      code: failureCodeOf(error instanceof Error ? error.message : String(error)),
    }
  }
}

function cut<T>(items: readonly T[], limit: number): { items: readonly T[]; truncated: number } {
  return items.length <= limit
    ? { items, truncated: 0 }
    : { items: items.slice(0, limit), truncated: items.length - limit }
}

interface NodeBase {
  readonly id: string
  readonly name: string
  readonly isHub: boolean
  readonly online: boolean
  readonly capabilitiesRegistered: boolean | null
  readonly flags: readonly 'online-but-capless'[]
}

function nodeBase(ports: ClusterOpsPorts, entry: NodeDirectory['nodes'][number]): NodeBase {
  const capabilitiesRegistered =
    entry.isHub || !entry.isOnline ? null : ports.isNodeRegistered(entry.id)
  return {
    id: entry.id,
    name: entry.name,
    isHub: entry.isHub,
    online: entry.isOnline,
    capabilitiesRegistered,
    flags: capabilitiesRegistered === false ? ['online-but-capless'] : [],
  }
}

type StatusRead =
  | { readonly kind: 'status'; readonly value: NodeServerStatus }
  | { readonly kind: 'unreadable'; readonly reason: 'offline' | ReadFailureCode }

async function readNodeStatus(ports: ClusterOpsPorts, base: NodeBase): Promise<StatusRead> {
  if (!base.online) return { kind: 'unreadable', reason: 'offline' }
  const read = await attempt(ports, `serverStatus:${base.id}`, () =>
    ports.readServerStatus(base.isHub ? null : base.id),
  )
  return read.ok ? { kind: 'status', value: read.value } : { kind: 'unreadable', reason: read.code }
}

function summariseUpdates(updates: readonly RawAddonUpdate[], limit: number) {
  const split = partitionAddonUpdates(updates)
  const classed = splitClusterApplicable(split.offer)
  const capped = cut(classed.applicable, limit)
  return {
    items: capped.items.map((u) => ({
      name: u.name,
      from: u.currentVersion,
      to: u.latestVersion,
      framework: u.isSystem === true || u.category === 'core',
    })),
    truncated: capped.truncated,
    installedNewer: [...split.installedNewer],
    heldWithServer: [...classed.held],
    node: 'hub' as const,
  }
}

function summariseAlerts(rows: readonly AlertRow[]) {
  const active = rows.filter((a) => a.status === 'active')
  const bySeverity: Record<string, number> = {}
  for (const a of active) bySeverity[a.severity] = (bySeverity[a.severity] ?? 0) + 1
  const rank = (s: string): number => {
    const i = SEVERITY_ORDER.findIndex((x) => x === s)
    return i === -1 ? SEVERITY_ORDER.length : i
  }
  const sorted = [...active].sort((a, b) => rank(a.severity) - rank(b.severity))
  const top = cut(sorted, CLUSTER_STATUS_ALERT_LIMIT)
  return {
    active: active.length,
    bySeverity,
    top: top.items.map((a) => ({ severity: a.severity, title: a.title })),
    truncated: top.truncated,
  }
}

export async function readClusterStatus(ports: ClusterOpsPorts): Promise<ClusterStatusResult> {
  const unavailable: Record<string, ReadFailureCode> = {}
  const [directory, alertsRead, updatesRead, platformsRead] = await Promise.all([
    attempt(ports, 'nodes', () => ports.readDirectory()),
    attempt(ports, 'alerts', () => ports.readAlerts()),
    attempt(ports, 'addonsNeedingUpdate', () => ports.listAddonUpdates()),
    attempt(ports, 'platforms', () => ports.readPlatforms()),
  ])
  const platforms = platformsRead.ok ? platformsRead.value : null
  if (!platformsRead.ok) unavailable['platforms'] = platformsRead.code

  let nodes: ClusterStatusNode[] | null = null
  let nodesComplete: boolean | null = null
  let nodesTruncated = 0
  if (directory.ok) {
    nodesComplete = directory.value.complete
    const capped = cut(directory.value.nodes, CLUSTER_STATUS_NODE_LIMIT)
    nodesTruncated = capped.truncated
    nodes = await Promise.all(
      capped.items.map(async (entry): Promise<ClusterStatusNode> => {
        const base = {
          ...nodeBase(ports, entry),
          platform: platforms?.get(entry.id) ?? null,
          capabilityCount: entry.isOnline ? ports.readCapabilityCount(entry.id) : null,
        }
        const status = await readNodeStatus(ports, base)
        if (status.kind === 'unreadable') {
          return {
            ...base,
            flags: [...base.flags],
            serverVersion: null,
            restartRequired: null,
            updateAvailable: null,
            wrapperUpdateAvailable: null,
            wrapperFrom: null,
            wrapperTo: null,
            unreadable: status.reason,
          }
        }
        const wrapper = wrapperVerdict(status.value)
        return {
          ...base,
          flags: [...base.flags],
          serverVersion: status.value.runningVersion,
          restartRequired: status.value.restartRequired ?? null,
          updateAvailable: status.value.updateAvailable ?? null,
          wrapperUpdateAvailable: wrapper.behind,
          wrapperFrom: wrapper.behind === true ? wrapper.from : null,
          wrapperTo: wrapper.behind === true ? wrapper.to : null,
          unreadable: null,
        }
      }),
    )
  } else unavailable['nodes'] = directory.code

  let alerts: ClusterStatusResult['alerts'] = null
  if (alertsRead.ok) {
    if (alertsRead.value === null) unavailable['alerts'] = 'unavailable'
    else alerts = summariseAlerts(alertsRead.value)
  } else unavailable['alerts'] = alertsRead.code

  let addonsNeedingUpdate: ClusterStatusResult['addonsNeedingUpdate'] = null
  if (updatesRead.ok) {
    addonsNeedingUpdate = summariseUpdates(updatesRead.value, CLUSTER_STATUS_UPDATE_LIMIT)
  } else unavailable['addonsNeedingUpdate'] = updatesRead.code

  return { nodes, nodesComplete, nodesTruncated, alerts, addonsNeedingUpdate, unavailable }
}

const UPDATE_CHECK_NOTE =
  "Latest versions come from the hub's last registry check, not a fresh one; a version just published may not show yet."

export async function checkClusterUpdates(ports: ClusterOpsPorts): Promise<UpdateCheckResult> {
  const unavailable: Record<string, ReadFailureCode> = {}
  const [directory, updatesRead, installsRead, cliRead] = await Promise.all([
    attempt(ports, 'nodes', () => ports.readDirectory()),
    attempt(ports, 'hubAddonUpdates', () => ports.listAddonUpdates()),
    attempt(ports, 'addonVersionsPerNode', () => ports.readInstallations()),
    attempt(ports, 'cliLatest', () => ports.readCliLatest()),
  ])

  let drift: readonly AddonDrift[] = []
  if (installsRead.ok) {
    drift = addonDrift(installsRead.value.installations)
    // A node that did not answer must not read as "no drift".
    if (installsRead.value.unreachableNodeIds.length > 0) {
      unavailable['addonVersionsPerNode'] = 'unavailable'
      ports.logFailure(
        'addonVersionsPerNode',
        new Error(`no answer from ${installsRead.value.unreachableNodeIds.join(', ')}`),
      )
    }
  } else unavailable['addonVersionsPerNode'] = installsRead.code

  let nodes: UpdateCheckResult['nodes'] = null
  let nodesTruncated = 0
  if (directory.ok) {
    const capped = cut(directory.value.nodes, CLUSTER_STATUS_NODE_LIMIT)
    nodesTruncated = capped.truncated
    nodes = await Promise.all(
      capped.items.map(async (entry) => {
        const base = nodeBase(ports, entry)
        const common = {
          ...base,
          flags: [...base.flags],
          addonsBehindHub: drift.filter((d) => d.nodeId === base.id),
        }
        const status = await readNodeStatus(ports, base)
        if (status.kind === 'unreadable') {
          return {
            ...common,
            server: null,
            serverNeedsUpdate: null,
            wrapper: null,
            unreadable: status.reason,
          }
        }
        const server = serverVerdict(status.value)
        return {
          ...common,
          server,
          serverNeedsUpdate: needsServerUpdate(server),
          wrapper: wrapperVerdict(status.value),
          unreadable: null,
        }
      }),
    )
  } else unavailable['nodes'] = directory.code

  let hubAddons: UpdateCheckResult['hubAddons'] = null
  if (updatesRead.ok) {
    hubAddons = summariseUpdates(updatesRead.value, CLUSTER_UPDATE_CHECK_ADDON_LIMIT)
  } else unavailable['hubAddonUpdates'] = updatesRead.code

  const cliLatest = cliRead.ok
    ? {
        package: cliRead.value.package,
        latest: cliRead.value.latest,
        checkedAt: cliRead.value.checkedAt,
      }
    : { package: 'dominevo', latest: null, checkedAt: null }
  if (!cliRead.ok) unavailable['cliLatest'] = cliRead.code

  const list = nodes ?? []
  return {
    nodes,
    nodesTruncated,
    hubAddons,
    cliLatest,
    summary: {
      serverUpdateNeeded: list.filter((n) => n.serverNeedsUpdate === true).map((n) => n.id),
      wrapperUpdateNeeded: list.filter((n) => n.wrapper?.behind === true).map((n) => n.id),
      offline: list.filter((n) => !n.online).map((n) => n.id),
      capless: list.filter((n) => n.flags.length > 0).map((n) => n.id),
      nodesWithAddonDrift: [...new Set(drift.map((d) => d.nodeId))],
    },
    unavailable,
    note: UPDATE_CHECK_NOTE,
  }
}
