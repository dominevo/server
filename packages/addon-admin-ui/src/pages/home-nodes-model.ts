/**
 * Home → Nodes: the pure model behind the per-node cards. No React, so each
 * rule is specced without a render. Everything derives from `nodes.topology`
 * (the node's own `cpuPercent` / `memoryPercent` and its `processes[]`); no
 * extra read.
 *
 * A measurement that is missing is `null`, never 0 (D393): a card draws "—".
 */
import type { TopologyNode } from "@dominevo/types";

const BYTES_PER_MB = 1024 * 1024;

/** One resource (CPU or RAM) of a node, in percent of the whole machine. */
export interface ResourceSplit {
  /** Everything in use. */
  readonly total: number | null;
  /** The part Dominevo's processes hold. */
  readonly dominevo: number | null;
  /** The rest: total − Dominevo. Null whenever either side is unknown. */
  readonly system: number | null;
}

export interface NodeResources {
  readonly cpu: ResourceSplit;
  readonly memory: ResourceSplit;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

const UNKNOWN: ResourceSplit = { total: null, dominevo: null, system: null };

function split(total: number | null, dominevo: number | null): ResourceSplit {
  if (total === null) return { total: null, dominevo, system: null };
  if (dominevo === null)
    return { total: round1(total), dominevo: null, system: null };
  // A process table sampled a moment apart from the node total can overshoot it.
  const share = Math.min(dominevo, total);
  return {
    total: round1(total),
    dominevo: round1(share),
    system: round1(total - share),
  };
}

/**
 * The node's own entry in `processes[]` (`cap-providers.ts` names it
 * "<node> (core)"). Its `cpuPercent` is the WHOLE node's current load and its
 * `memoryRss` is `?? 0` for an agent that predates the field, so it is read
 * only for its RSS, and 0 there is "unknown": an unknown RSS cannot be told
 * from a real zero in the data, and a process never holds 0 bytes.
 */
function mainProcess(
  node: TopologyNode,
): TopologyNode["processes"][number] | undefined {
  return (node.processes ?? []).find((p) => p.name.endsWith("(core)"));
}

/**
 * Dominevo's RAM in percent of the machine: the main process plus every child's
 * RSS (all current readings). Unknown when the main entry is absent or reports
 * 0, because summing an unknown 0 would understate the share (D393).
 */
function dominevoMemoryPercent(
  node: TopologyNode,
  memoryBytes: number | null,
): number | null {
  const main = mainProcess(node);
  if (
    memoryBytes === null ||
    main === undefined ||
    !finite(main.memoryRss) ||
    main.memoryRss <= 0
  )
    return null;
  const bytes = (node.processes ?? []).reduce(
    (sum, p) => sum + (finite(p.memoryRss) ? p.memoryRss : 0),
    0,
  );
  return clampPercent((bytes / memoryBytes) * 100);
}

/**
 * CPU is the node total only. The topology offers no CURRENT per-process CPU:
 * the main entry carries the whole node's load and a child's `cpuPercent` is a
 * lifetime average (`proc-process-table.ts`), and the two cannot be compared,
 * so there is no Dominevo/system CPU split. RAM is split into Dominevo and the
 * rest. An offline node has nothing at all.
 *
 * `memoryPercent === null` means the node's status was absent, in which case
 * `cpuPercent` is the `?? 0` fallback of the same status: the total is unknown,
 * not 0%.
 */
export function nodeResources(node: TopologyNode): NodeResources {
  if (!node.isOnline) return { cpu: UNKNOWN, memory: UNKNOWN };
  const statusKnown = finite(node.memoryPercent);

  const cpuTotal =
    statusKnown && finite(node.cpuPercent)
      ? clampPercent(node.cpuPercent)
      : null;
  const memoryTotal = finite(node.memoryPercent)
    ? clampPercent(node.memoryPercent)
    : null;
  const memoryBytes =
    finite(node.memoryMB) && node.memoryMB > 0
      ? node.memoryMB * BYTES_PER_MB
      : null;

  return {
    cpu: {
      total: cpuTotal === null ? null : round1(cpuTotal),
      dominevo: null,
      system: null,
    },
    memory: split(memoryTotal, dominevoMemoryPercent(node, memoryBytes)),
  };
}

/** "12.3%", or "—" when the measurement is unknown. Never "0%" for a missing value. */
export function formatPercent(value: number | null): string {
  return value === null ? "—" : `${value}%`;
}

/**
 * Which node cards start expanded. A single node: it. The hub plus agents: only
 * the hub; each agent expands on demand. Agents only (no hub in the answer): the
 * first one, so the page is never a column of closed cards.
 */
export function defaultExpandedNodeIds(
  nodes: readonly TopologyNode[],
): ReadonlySet<string> {
  if (nodes.length === 0) return new Set();
  const hub = nodes.find((n) => n.isHub);
  const first = hub ?? nodes[0];
  return first === undefined ? new Set() : new Set([first.id]);
}

/** "4d 3h 12m", or "—" when the node is offline or reported no uptime. */
export function formatNodeUptime(node: TopologyNode): string {
  if (!node.isOnline || !finite(node.uptime) || node.uptime < 0) return "—";
  const secs = Math.floor(node.uptime / 1000);
  const days = Math.floor(secs / 86_400);
  const hours = Math.floor((secs % 86_400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

/** "15.6 GB" from megabytes; "—" when unknown. */
export function formatMemoryTotal(memoryMB: number | null | undefined): string {
  if (!finite(memoryMB) || memoryMB <= 0) return "—";
  return memoryMB >= 1024
    ? `${Math.round((memoryMB / 1024) * 10) / 10} GB`
    : `${memoryMB} MB`;
}

/** Hub first, then online agents, then offline ones, each group by name. */
export function orderNodes(
  nodes: readonly TopologyNode[],
): readonly TopologyNode[] {
  const rank = (n: TopologyNode): number => (n.isHub ? 0 : n.isOnline ? 1 : 2);
  return [...nodes].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
  );
}
