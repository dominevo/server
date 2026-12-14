/**
 * home-schemas — the Home section's own declaration of the hub answers it reads, and their parsers, pure.
 * Each parser keeps only what a screen shows. A field the hub may omit (an older node, a failed
 * measurement) is `null` here: absence is "not known", never `0` or `false`.
 */
import { bool, isRecord, listOf, num, str, strings, type Parser } from '../shared/parse.js'

/** One row of `nodes.directory`: the cheap node list. */
export interface DirectoryNode {
  readonly id: string
  readonly name: string
  readonly isHub: boolean
  readonly isOnline: boolean
}
export interface NodeDirectory {
  readonly nodes: readonly DirectoryNode[]
  /** `false`: no history read has answered yet, so offline nodes may be missing from the list. */
  readonly complete: boolean
}

function parseDirectoryNode(raw: unknown): DirectoryNode | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const name = str(raw.name)
  const isHub = bool(raw.isHub)
  const isOnline = bool(raw.isOnline)
  if (id === null || name === null || isHub === null || isOnline === null) return null
  return { id, name, isHub, isOnline }
}

export const parseNodeDirectory: Parser<NodeDirectory> = (raw) => {
  if (!isRecord(raw)) return null
  const nodes = listOf(parseDirectoryNode)(raw.nodes)
  const complete = bool(raw.complete)
  return nodes === null || complete === null ? null : { nodes, complete }
}

/** A runner: one process of a node, with the addons it hosts. */
export interface NodeProcess {
  readonly pid: number
  readonly name: string
  readonly state: string
  readonly cpuPercent: number
  readonly memoryRssBytes: number
  readonly uptimeSeconds: number
  readonly addonIds: readonly string[]
}

function parseProcess(raw: unknown): NodeProcess | null {
  if (!isRecord(raw)) return null
  const pid = num(raw.pid)
  const name = str(raw.name)
  const state = str(raw.state)
  const cpuPercent = num(raw.cpuPercent)
  const memoryRssBytes = num(raw.memoryRss)
  const uptimeSeconds = num(raw.uptimeSeconds)
  if (pid === null || name === null || state === null) return null
  if (cpuPercent === null || memoryRssBytes === null || uptimeSeconds === null) return null
  const services = Array.isArray(raw.services) ? raw.services : []
  const addonIds = services.flatMap((s) =>
    isRecord(s) && typeof s.addonId === 'string' ? [s.addonId] : [],
  )
  return { pid, name, state, cpuPercent, memoryRssBytes, uptimeSeconds, addonIds }
}

/** One node of `nodes.topology`: its machine, its load and its runners. */
export interface TopologyNode {
  readonly id: string
  readonly name: string
  readonly hostname: string
  readonly platform: string
  readonly arch: string
  readonly cpuModel: string | null
  readonly cpuCores: number
  readonly memoryMB: number
  readonly isHub: boolean
  readonly isOnline: boolean
  readonly cpuPercent: number
  /** `null`: the node's memory read failed or it has not reported one. */
  readonly memoryPercent: number | null
  readonly localIps: readonly string[]
  readonly processes: readonly NodeProcess[]
  /** The server version the node registered with; `null` for an offline row or a node that reported none. */
  readonly version: string | null
  /** `false`: online in the mesh but its capabilities are not registered. `null`: the hub, offline, or not told. */
  readonly capabilitiesRegistered: boolean | null
}

function parseTopologyNode(raw: unknown): TopologyNode | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const name = str(raw.name)
  const hostname = str(raw.hostname)
  const platform = str(raw.platform)
  const arch = str(raw.arch)
  const cpuCores = num(raw.cpuCores)
  const memoryMB = num(raw.memoryMB)
  const isHub = bool(raw.isHub)
  const isOnline = bool(raw.isOnline)
  const cpuPercent = num(raw.cpuPercent)
  const processes = listOf(parseProcess)(raw.processes)
  if (id === null || name === null || hostname === null || platform === null || arch === null)
    return null
  if (cpuCores === null || memoryMB === null || isHub === null || isOnline === null) return null
  if (cpuPercent === null || processes === null) return null
  return {
    id,
    name,
    hostname,
    platform,
    arch,
    cpuModel: str(raw.cpuModel),
    cpuCores,
    memoryMB,
    isHub,
    isOnline,
    cpuPercent,
    memoryPercent: num(raw.memoryPercent),
    localIps: strings(raw.localIps),
    processes,
    version: isRecord(raw.rootPackage) ? str(raw.rootPackage.version) : null,
    capabilitiesRegistered: bool(raw.capabilitiesRegistered),
  }
}

export const parseTopology: Parser<readonly TopologyNode[]> = listOf(parseTopologyNode)

/** A runner the node refused to start, with the reason it gave. */
export interface RunnerRefusal {
  readonly runnerId: string
  readonly reason: string
}
/** The node's own boot check: what it planned to run against what runs. */
export interface RunnerCheck {
  readonly expected: number
  readonly running: number
  readonly failed: readonly string[]
  readonly refused: readonly RunnerRefusal[]
  readonly missing: readonly string[]
  /** Runners still starting, or waiting on a respawn: the check is final only when this is empty. */
  readonly pending: readonly string[]
}

function parseRunnerCheck(raw: unknown): RunnerCheck | null {
  if (!isRecord(raw)) return null
  const expected = num(raw.expected)
  const running = num(raw.running)
  if (expected === null || running === null) return null
  const refusedRaw = Array.isArray(raw.refused) ? raw.refused : []
  const refused = refusedRaw.flatMap((r) => {
    if (!isRecord(r)) return []
    const runnerId = str(r.runnerId)
    return runnerId === null ? [] : [{ runnerId, reason: str(r.reason) ?? '' }]
  })
  return {
    expected,
    running,
    failed: strings(raw.failed),
    refused,
    missing: strings(raw.missing),
    pending: strings(raw.pending),
  }
}

/** `serverManagement.getServerPackageStatus` of one node. */
export interface ServerStatus {
  readonly runningVersion: string | null
  readonly latestVersion: string | null
  readonly updateAvailable: boolean
  /** `idle`, `checking`, `staging`, `pending-restart`. */
  readonly updateState: string
  /** A version installed and waiting for the node's restart. */
  readonly pendingVersion: string | null
  /** `null`: a node too old to say. */
  readonly restartRequired: boolean | null
  /** `workspace`: a development checkout, where an update is refused. */
  readonly bootMode: string
  /** `null`: the boot check has not run yet (about a minute after boot) or the node predates it. */
  readonly runners: RunnerCheck | null
}

export const parseServerStatus: Parser<ServerStatus> = (raw) => {
  if (!isRecord(raw)) return null
  const updateAvailable = bool(raw.updateAvailable)
  const updateState = str(raw.updateState)
  const bootMode = str(raw.bootMode)
  if (updateAvailable === null || updateState === null || bootMode === null) return null
  return {
    runningVersion: str(raw.runningVersion),
    latestVersion: str(raw.latestVersion),
    updateAvailable,
    updateState,
    pendingVersion: str(raw.pendingVersion),
    restartRequired: bool(raw.restartRequired),
    bootMode,
    runners: parseRunnerCheck(raw.runners),
  }
}

/** One row of `addons.listUpdates`: a package with a newer version. */
export interface PackageUpdate {
  readonly name: string
  readonly currentVersion: string
  readonly latestVersion: string
  /** Held back: the newer version needs something this node does not meet. */
  readonly blocked: boolean
}

function parsePackageUpdate(raw: unknown): PackageUpdate | null {
  if (!isRecord(raw)) return null
  const name = str(raw.name)
  const currentVersion = str(raw.currentVersion)
  const latestVersion = str(raw.latestVersion)
  if (name === null || currentVersion === null || latestVersion === null) return null
  return {
    name,
    currentVersion,
    latestVersion,
    blocked: Array.isArray(raw.blockedBy) && raw.blockedBy.length > 0,
  }
}

export const parsePackageUpdates: Parser<readonly PackageUpdate[]> = listOf(parsePackageUpdate)

export interface StorageCapacity {
  readonly totalBytes: number
  readonly availableBytes: number
}
/** One row of `storage.listLocations`. */
export interface StorageLocation {
  readonly id: string
  readonly displayName: string
  /** `active`, `readonly`, `drain`, `disabled`; `null` from a hub that does not say. */
  readonly mode: string | null
  /** `null`: the capacity could not be measured. Never read as "empty" or "full". */
  readonly capacity: StorageCapacity | null
}

function parseCapacity(raw: unknown): StorageCapacity | null {
  if (!isRecord(raw)) return null
  const totalBytes = num(raw.totalBytes)
  const availableBytes = num(raw.availableBytes)
  return totalBytes === null || availableBytes === null ? null : { totalBytes, availableBytes }
}

function parseLocation(raw: unknown): StorageLocation | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const displayName = str(raw.displayName)
  if (id === null || displayName === null) return null
  return { id, displayName, mode: str(raw.mode), capacity: parseCapacity(raw.capacity) }
}

export const parseStorageLocations: Parser<readonly StorageLocation[]> = listOf(parseLocation)

/** What `restartServer` / `applyServerUpdate` answered. */
export interface ServerActionResult {
  readonly accepted: boolean
  readonly targetVersion: string | null
  readonly restarting: boolean
  readonly message: string
  /** `staged`, `restart-scheduled`, `already-current`, `refused`, `failed`; `null` from an older node. */
  readonly outcome: string | null
  /** The stable cause of a refusal or a failure. */
  readonly reason: string | null
  readonly error: string | null
}

export const parseServerActionResult: Parser<ServerActionResult> = (raw) => {
  if (!isRecord(raw)) return null
  const accepted = bool(raw.accepted)
  const restarting = bool(raw.restarting)
  const message = str(raw.message)
  if (accepted === null || restarting === null || message === null) return null
  return {
    accepted,
    targetVersion: str(raw.targetVersion),
    restarting,
    message,
    outcome: str(raw.outcome),
    reason: str(raw.reason),
    error: str(raw.error),
  }
}
