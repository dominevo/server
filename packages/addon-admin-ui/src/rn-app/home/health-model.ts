/**
 * health-model — the cluster's health as the Overview states it, pure. Every figure is computed from an
 * ANSWER; an input that is not known (`null`: still loading, or a failed read) yields `null`, never a
 * zero, and the overall verdict says `unknown` rather than `online` while a part is missing.
 */
import type {
  DirectoryNode,
  NodeDirectory,
  NodeProcess,
  PackageUpdate,
  RunnerCheck,
  ServerStatus,
  StorageLocation,
  TopologyNode,
} from './home-schemas.js'

/** The kit's status vocabulary (`StatusKind`), restated so this file imports nothing from the host. */
export type HealthStatus = 'online' | 'degraded' | 'failed' | 'updating' | 'offline' | 'unknown'

/** Used space from which a location counts as under pressure, and as critical. */
export const STORAGE_PRESSURE_FRACTION = 0.85
export const STORAGE_CRITICAL_FRACTION = 0.95

export interface NodeCounts {
  readonly total: number
  readonly online: number
  readonly offline: readonly DirectoryNode[]
  /** `false`: offline nodes may be missing from the count. */
  readonly complete: boolean
}

export function nodeCounts(directory: NodeDirectory): NodeCounts {
  const offline = directory.nodes.filter((n) => !n.isOnline)
  return {
    total: directory.nodes.length,
    online: directory.nodes.length - offline.length,
    offline,
    complete: directory.complete,
  }
}

const RUNNER_STATUS: Readonly<Record<string, HealthStatus>> = {
  running: 'online',
  starting: 'updating',
  restarting: 'updating',
  stopping: 'updating',
  crashed: 'failed',
  failed: 'failed',
  refused: 'failed',
  stopped: 'offline',
}

/** A process state as a status; a word this app does not know is `unknown`, never a failure. */
export function runnerStatus(state: string): HealthStatus {
  return RUNNER_STATUS[state.trim().toLowerCase()] ?? 'unknown'
}

export interface RunnerProblem {
  readonly nodeId: string
  readonly nodeName: string
  readonly runner: string
  readonly state: string
}

export interface RunnerHealth {
  readonly total: number
  readonly running: number
  /** Crashed, failed or refused runners, on online nodes. */
  readonly problems: readonly RunnerProblem[]
}

function problemOf(node: TopologyNode, process: NodeProcess): RunnerProblem {
  return { nodeId: node.id, nodeName: node.name, runner: process.name, state: process.state }
}

/** Runners across the online nodes. An offline node's runners are not counted: nothing is known of them. */
export function runnerHealth(topology: readonly TopologyNode[]): RunnerHealth {
  const online = topology.filter((n) => n.isOnline)
  const all = online.flatMap((node) => node.processes.map((process) => ({ node, process })))
  return {
    total: all.length,
    running: all.filter((r) => runnerStatus(r.process.state) === 'online').length,
    problems: all
      .filter((r) => runnerStatus(r.process.state) === 'failed')
      .map((r) => problemOf(r.node, r.process)),
  }
}

/** The runners a node's own boot check reports as not running, by name. */
export function runnerCheckProblems(check: RunnerCheck): readonly string[] {
  return [...check.failed, ...check.refused.map((r) => r.runnerId), ...check.missing]
}

export type StorageLevel = 'ok' | 'pressure' | 'critical'

export interface LocationUsage {
  readonly id: string
  readonly displayName: string
  /** 0–1 of the capacity in use. */
  readonly usedFraction: number
  readonly availableBytes: number
  readonly level: StorageLevel
}

export interface StorageHealth {
  /** Measured locations, fullest first. */
  readonly measured: readonly LocationUsage[]
  /** Locations whose capacity could not be measured. */
  readonly unmeasured: number
  readonly pressured: readonly LocationUsage[]
}

function levelOf(usedFraction: number): StorageLevel {
  if (usedFraction >= STORAGE_CRITICAL_FRACTION) return 'critical'
  return usedFraction >= STORAGE_PRESSURE_FRACTION ? 'pressure' : 'ok'
}

/** Disabled locations are left out: nothing is written there, so they hold no pressure to report. */
export function storageHealth(locations: readonly StorageLocation[]): StorageHealth {
  const inUse = locations.filter((l) => l.mode !== 'disabled')
  const measured = inUse
    .flatMap((l): LocationUsage[] => {
      const capacity = l.capacity
      if (capacity === null || capacity.totalBytes <= 0) return []
      const usedFraction = Math.min(
        1,
        Math.max(0, 1 - capacity.availableBytes / capacity.totalBytes),
      )
      return [
        {
          id: l.id,
          displayName: l.displayName,
          usedFraction,
          availableBytes: capacity.availableBytes,
          level: levelOf(usedFraction),
        },
      ]
    })
    .sort((a, b) => b.usedFraction - a.usedFraction)
  return {
    measured,
    unmeasured: inUse.length - measured.length,
    pressured: measured.filter((l) => l.level !== 'ok'),
  }
}

export interface PendingUpdates {
  /** Addon packages with a newer version that can be installed. */
  readonly addons: number
  /** Addon packages held back by a requirement this hub does not meet. */
  readonly blocked: number
}

export function pendingUpdates(updates: readonly PackageUpdate[]): PendingUpdates {
  const blocked = updates.filter((u) => u.blocked).length
  return { addons: updates.length - blocked, blocked }
}

/** The version a node can move to, or `null` when there is none (or the node did not say). */
export function serverUpdateTarget(status: ServerStatus): string | null {
  if (status.pendingVersion !== null) return status.pendingVersion
  return status.updateAvailable ? status.latestVersion : null
}

/** A node's server update state as a status: staged or staging is `updating`. */
export function serverUpdateStatus(status: ServerStatus): HealthStatus {
  if (status.updateState === 'staging' || status.updateState === 'pending-restart')
    return 'updating'
  return status.restartRequired === true ? 'updating' : 'online'
}

/** What the Overview knows; `null` = that read has not answered (or failed). */
export interface HealthInputs {
  readonly nodes: NodeCounts | null
  readonly runners: RunnerHealth | null
  readonly storage: StorageHealth | null
}

/**
 * One word for the cluster. Failed runners are `failed`; an offline node or a location under pressure
 * is `degraded`; all parts known and well is `online`. With nothing wrong among what IS known but a
 * part missing, the answer is `unknown`: silence is not health.
 */
export function clusterVerdict(inputs: HealthInputs): HealthStatus {
  if (inputs.runners !== null && inputs.runners.problems.length > 0) return 'failed'
  const offline = inputs.nodes !== null && inputs.nodes.offline.length > 0
  const pressure = inputs.storage !== null && inputs.storage.pressured.length > 0
  if (offline || pressure) return 'degraded'
  if (inputs.nodes === null || inputs.runners === null || inputs.storage === null) return 'unknown'
  return 'online'
}

/** A node row's status from the two lists: the directory says online or not, the topology says how well. */
export function nodeStatus(node: DirectoryNode, detail: TopologyNode | null): HealthStatus {
  if (!node.isOnline) return 'offline'
  if (detail === null) return 'online'
  if (detail.capabilitiesRegistered === false) return 'degraded'
  return detail.processes.some((p) => runnerStatus(p.state) === 'failed') ? 'degraded' : 'online'
}
