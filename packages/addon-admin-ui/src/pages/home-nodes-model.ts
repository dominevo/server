/**
 * Home → Nodes: the pure model behind the per-node cards. No React, so each
 * rule is specced without a render. Everything derives from `nodes.topology`
 * (the node's own `cpuPercent` / `memoryPercent` and its `processes[]`); no
 * extra read.
 *
 * A measurement that is missing is `null`, never 0 (D393): a card draws "—".
 */
import type { TopologyNode } from '@dominevo/types'

const BYTES_PER_MB = 1024 * 1024

/** One resource (CPU or RAM) of a node, in percent of the whole machine. */
export interface ResourceSplit {
  /** Everything in use. */
  readonly total: number | null
  /** The part Dominevo's processes hold. */
  readonly dominevo: number | null
  /** The rest: total − Dominevo. Null whenever either side is unknown. */
  readonly system: number | null
}

export interface NodeResources {
  readonly cpu: ResourceSplit
  readonly memory: ResourceSplit
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value))
}

const UNKNOWN: ResourceSplit = { total: null, dominevo: null, system: null }

function split(total: number | null, dominevo: number | null): ResourceSplit {
  if (total === null) return { total: null, dominevo, system: null }
  if (dominevo === null) return { total: round1(total), dominevo: null, system: null }
  // A process table sampled a moment apart from the node total can overshoot it.
  const share = Math.min(dominevo, total)
  return { total: round1(total), dominevo: round1(share), system: round1(total - share) }
}

/**
 * CPU and RAM split into "Dominevo" and "system". A process's `cpuPercent` is
 * per core (it can exceed 100), the node's is of the whole machine, so the sum
 * is divided by the core count. An online node that reports no processes has an
 * unknown Dominevo share, not a zero one. An offline node has nothing at all.
 */
export function nodeResources(node: TopologyNode): NodeResources {
  if (!node.isOnline) return { cpu: UNKNOWN, memory: UNKNOWN }
  const processes = node.processes ?? []
  const hasProcesses = processes.length > 0

  const cpuTotal = finite(node.cpuPercent) ? clampPercent(node.cpuPercent) : null
  const cores = finite(node.cpuCores) && node.cpuCores > 0 ? node.cpuCores : null
  const cpuDominevo =
    hasProcesses && cores !== null
      ? clampPercent(
          processes.reduce((sum, p) => sum + (finite(p.cpuPercent) ? p.cpuPercent : 0), 0) / cores,
        )
      : null

  const memoryTotal = finite(node.memoryPercent) ? clampPercent(node.memoryPercent) : null
  const memoryBytes =
    finite(node.memoryMB) && node.memoryMB > 0 ? node.memoryMB * BYTES_PER_MB : null
  const memoryDominevo =
    hasProcesses && memoryBytes !== null
      ? clampPercent(
          (processes.reduce((sum, p) => sum + (finite(p.memoryRss) ? p.memoryRss : 0), 0) /
            memoryBytes) *
            100,
        )
      : null

  return { cpu: split(cpuTotal, cpuDominevo), memory: split(memoryTotal, memoryDominevo) }
}

/** "12.3%", or "—" when the measurement is unknown. Never "0%" for a missing value. */
export function formatPercent(value: number | null): string {
  return value === null ? '—' : `${value}%`
}

/**
 * Which node cards start expanded. A single node: it. The hub plus agents: only
 * the hub; each agent expands on demand. Agents only (no hub in the answer): the
 * first one, so the page is never a column of closed cards.
 */
export function defaultExpandedNodeIds(nodes: readonly TopologyNode[]): ReadonlySet<string> {
  if (nodes.length === 0) return new Set()
  const hub = nodes.find((n) => n.isHub)
  const first = hub ?? nodes[0]
  return first === undefined ? new Set() : new Set([first.id])
}

/** "4d 3h 12m", or "—" when the node is offline or reported no uptime. */
export function formatNodeUptime(node: TopologyNode): string {
  if (!node.isOnline || !finite(node.uptime) || node.uptime < 0) return '—'
  const secs = Math.floor(node.uptime / 1000)
  const days = Math.floor(secs / 86_400)
  const hours = Math.floor((secs % 86_400) / 3600)
  const mins = Math.floor((secs % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h ${mins}m`
  if (hours > 0) return `${hours}h ${mins}m`
  return `${mins}m`
}

/** "15.6 GB" from megabytes; "—" when unknown. */
export function formatMemoryTotal(memoryMB: number | null | undefined): string {
  if (!finite(memoryMB) || memoryMB <= 0) return '—'
  return memoryMB >= 1024 ? `${Math.round((memoryMB / 1024) * 10) / 10} GB` : `${memoryMB} MB`
}

/** Hub first, then online agents, then offline ones, each group by name. */
export function orderNodes(nodes: readonly TopologyNode[]): readonly TopologyNode[] {
  const rank = (n: TopologyNode): number => (n.isHub ? 0 : n.isOnline ? 1 : 2)
  return [...nodes].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}
