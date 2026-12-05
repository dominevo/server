/**
 * mesh-model — the pure model of the Zigbee network screen: the shapes the addon's mesh actions
 * answer (`@dominevo/types`, types only), link-quality tone, the KPI row, a node's parent router,
 * the join countdown and the poll cadence. Nothing here turns "unknown" into a number: an LQI the
 * node did not report is `null`, a median over no known value is `null`.
 */
import type {
  MeshFeatures,
  MeshJoinEvent,
  MeshJoinStage,
  MeshLink,
  MeshNode,
  MeshPageNetwork,
  MeshPageSnapshot,
  MeshRole,
  MeshTopology,
} from '@dominevo/types'

export type LqiTone = 'good' | 'fair' | 'poor' | 'unknown'

/** LQI is 0..255: two thirds and up is a solid link, a third and below is marginal. */
const LQI_GOOD_MIN = 170
const LQI_FAIR_MIN = 85

export function lqiTone(lqi: number | null): LqiTone {
  if (lqi === null) return 'unknown'
  if (lqi >= LQI_GOOD_MIN) return 'good'
  if (lqi >= LQI_FAIR_MIN) return 'fair'
  return 'poor'
}

const ROUTING_ROLES: ReadonlySet<MeshRole> = new Set<MeshRole>([
  'border-router',
  'router',
  'coordinator',
])

export function isRoutingRole(role: MeshRole): boolean {
  return ROUTING_ROLES.has(role)
}

export interface MeshStats {
  readonly nodes: number
  readonly online: number
  readonly routers: number
  /** Median LQI of the nodes that reported one; `null` when none did. */
  readonly medianLqi: number | null
}

export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const lower = sorted[mid - 1]
  const upper = sorted[mid]
  if (upper === undefined) return null
  return sorted.length % 2 === 1 || lower === undefined ? upper : Math.round((lower + upper) / 2)
}

export function meshStats(topology: MeshTopology): MeshStats {
  const lqis: number[] = []
  for (const node of topology.nodes) if (node.lqi !== null) lqis.push(node.lqi)
  return {
    nodes: topology.nodes.length,
    online: topology.nodes.filter((n) => n.online === true).length,
    routers: topology.nodes.filter((n) => isRoutingRole(n.role)).length,
    medianLqi: medianOf(lqis),
  }
}

/** Every link that touches a node, with the peer's key on the other end. */
export function linksOfNode(
  topology: MeshTopology,
  nodeKey: string,
): readonly { readonly peerKey: string; readonly link: MeshLink }[] {
  const out: { peerKey: string; link: MeshLink }[] = []
  for (const link of topology.links) {
    if (link.from === nodeKey) out.push({ peerKey: link.to, link })
    else if (link.to === nodeKey) out.push({ peerKey: link.from, link })
  }
  return out
}

/** The routing node with the best known link to this node, or `null` when no router reports one. */
export function parentRouterOf(topology: MeshTopology, nodeKey: string): MeshNode | null {
  let best: { node: MeshNode; lqi: number } | null = null
  for (const { peerKey, link } of linksOfNode(topology, nodeKey)) {
    const peer = topology.nodes.find((n) => n.nodeKey === peerKey)
    if (peer === undefined || !isRoutingRole(peer.role)) continue
    const lqi = link.lqi ?? -1
    if (best === null || lqi > best.lqi) best = { node: peer, lqi }
  }
  return best === null ? null : best.node
}

/** A coordinator is the root of the network: it has no parent. */
export function parentLabelOf(topology: MeshTopology, node: MeshNode): string | null {
  return node.role === 'coordinator'
    ? null
    : (parentRouterOf(topology, node.nodeKey)?.label ?? null)
}

export type NodeState = 'online' | 'offline' | 'unknown'

export function nodeState(online: boolean | null): NodeState {
  return online === null ? 'unknown' : online ? 'online' : 'offline'
}

/** Offline first, then unknown, then online; alphabetical inside each: what needs attention leads. */
export function sortNodes(nodes: readonly MeshNode[]): readonly MeshNode[] {
  const rank = (n: MeshNode): number => (n.online === false ? 0 : n.online === null ? 1 : 2)
  return [...nodes].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label))
}

/** Whole seconds left until `closesAt` on the SERVER's clock; never negative. */
export function joinSecondsLeft(closesAt: number | null, nowMs: number): number | null {
  return closesAt === null ? null : Math.max(0, Math.ceil((closesAt - nowMs) / 1000))
}

export const MESH_POLL_BUSY_MS = 2_000
export const MESH_POLL_IDLE_MS = 20_000

/** Fast while a scan runs or a join window is open, idle otherwise. */
export function pollIntervalMs(snapshot: MeshPageSnapshot): number {
  return snapshot.scan.running || snapshot.join.open ? MESH_POLL_BUSY_MS : MESH_POLL_IDLE_MS
}

export const DEFAULT_JOIN_S = 120
/** The join windows the picker offers; cut at what the network accepts. */
const JOIN_CHOICES_S: readonly number[] = [30, 60, 120, 254]

export function joinChoices(features: MeshFeatures): readonly number[] {
  const max = features.maxJoinDurationS
  if (max === null) return JOIN_CHOICES_S
  const within = JOIN_CHOICES_S.filter((s) => s <= max)
  return within.includes(max) ? within : [...within, max]
}

export function defaultJoinSeconds(features: MeshFeatures): number {
  const choices = joinChoices(features)
  return choices.includes(DEFAULT_JOIN_S)
    ? DEFAULT_JOIN_S
    : (choices[choices.length - 1] ?? DEFAULT_JOIN_S)
}

/** The network the screen shows: the one in the pick, else the first connected, else the first. */
export function selectNetwork(
  networks: readonly MeshPageNetwork[],
  pickedId: string | null,
): MeshPageNetwork | undefined {
  return networks.find((n) => n.id === pickedId) ?? networks.find((n) => n.connected) ?? networks[0]
}

export function joinStageKey(stage: MeshJoinStage): string {
  return `z2m.join.stage.${stage}`
}

export function roleKey(role: MeshRole): string {
  return `z2m.role.${role}`
}

/** A ms-epoch instant as the phone's own date and time; `null` when the server did not say. */
export function whenText(at: number | null, locale: string): string | null {
  return at === null ? null : new Date(at).toLocaleString(locale)
}

/** The product line of a node: manufacturer and model, whichever the report or the node carries. */
export function productText(
  report: { readonly manufacturer?: string | null; readonly model?: string | null } | undefined,
  node: MeshNode,
): string | null {
  const parts = [
    report?.manufacturer ?? node.manufacturer ?? node.vendor,
    report?.model ?? node.model,
  ]
  const text = parts.filter((p): p is string => typeof p === 'string' && p !== '').join(' ')
  return text === '' ? null : text
}

/** One node that joined in the current window, as a card the person can name. */
export interface JoinedCard {
  readonly nodeKey: string
  readonly label: string
  /** The latest step the radio reported for it. */
  readonly stage: MeshJoinStage
  /** The node as the topology lists it; `null` while the snapshot has not caught up (nothing to rename yet). */
  readonly node: MeshNode | null
}

/**
 * The cards of the pairing panel: every node the radio announced in this join window, newest first,
 * once per node (its latest step), minus the ones that left again. A node the topology does not list
 * yet keeps its card with `node: null`.
 */
export function joinedCards(
  events: readonly MeshJoinEvent[] | undefined,
  nodes: readonly MeshNode[],
): readonly JoinedCard[] {
  const latest = new Map<string, MeshJoinEvent>()
  for (const event of events ?? []) {
    const seen = latest.get(event.nodeKey)
    if (seen === undefined || event.at >= seen.at) latest.set(event.nodeKey, event)
  }
  return [...latest.values()]
    .filter((event) => event.stage !== 'left')
    .sort((a, b) => b.at - a.at)
    .map((event) => ({
      nodeKey: event.nodeKey,
      label: event.label,
      stage: event.stage,
      node: nodes.find((n) => n.nodeKey === event.nodeKey) ?? null,
    }))
}

/** The name field may be saved: something typed that differs from the current name. */
export function renameReady(draft: string, current: string): boolean {
  const next = draft.trim()
  return next !== '' && next !== current
}

/** The status tone of a join step on a card: a ready node is success, a failure danger, the rest in progress. */
export function stageTone(stage: MeshJoinStage): 'success' | 'danger' | 'info' | 'neutral' {
  if (stage === 'ready') return 'success'
  if (stage === 'failed') return 'danger'
  if (stage === 'interviewing') return 'info'
  return 'neutral'
}
