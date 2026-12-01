/**
 * The `device-mesh` service of the Matter broker: what the fabric's nodes say
 * about the network they sit on, and when that is re-read.
 *
 * Reads come from two places. The wildcard subscription already caches every
 * attribute of every node (battery nodes included), so a topology answer costs
 * no radio traffic. An explicit read goes to the node and refreshes the same
 * cache. Policy (the operator's, 2026-11):
 *   - `refresh` and the periodic timer read MAINS-powered, online nodes only;
 *   - a battery or unknown-power node is never read unasked — its figures are
 *     whatever its subscription delivered, or an explicit `readNow`.
 */

import {
  errMsg,
  type IScopedLogger,
  type MeshNodeDiagnostics,
  type MeshReadNowResult,
  type MeshRefreshResult,
  type MeshTopology,
  type NetworkLinkStatus,
} from '@dominevo/types'
import type { MatterAttributeReport, MatterReadRequest } from './matter-controller.js'
import { matterNodes, type MatterNodeResolver } from './matter-gateway.js'
import { MatterClusterId } from './matter-cluster-mapping.js'
import { decodeNodeMeshFacts, type MeshAttr, type NodeMeshFacts } from './matter-mesh-decode.js'
import { networkLinkOfNode } from './matter-network-link.js'
import { buildTopology, rloc16Map, type MeshNodeInput } from './matter-mesh-topology.js'

/** The clusters whose reports can change a node's link (media diagnostics + the address table). */
const LINK_CLUSTERS: ReadonlySet<number> = new Set([
  MatterClusterId.GeneralDiagnostics,
  MatterClusterId.ThreadNetworkDiagnostics,
  MatterClusterId.WiFiNetworkDiagnostics,
  MatterClusterId.EthernetNetworkDiagnostics,
])

/** Receives a node's freshly derived `network-link` slice. */
export type NetworkLinkSink = (status: NetworkLinkStatus) => void

interface LinkSinkEntry {
  readonly brokerId: string
  readonly nodeId: string
  readonly sink: NetworkLinkSink
}

/** Period of the mains-only background refresh. */
export const MESH_REFRESH_INTERVAL_MS = 15 * 60_000

/** The root endpoint carries the node-wide clusters. */
const ROOT_ENDPOINT = 0

/** One `(endpoint, cluster)` wildcard-attribute read. */
export type MeshReadRequest = MatterReadRequest

/** The node-wide clusters a mesh read asks the root endpoint for. */
const ROOT_CLUSTERS: readonly number[] = [
  MatterClusterId.BasicInformation,
  MatterClusterId.GeneralDiagnostics,
  MatterClusterId.ThreadNetworkDiagnostics,
  MatterClusterId.WiFiNetworkDiagnostics,
  MatterClusterId.EthernetNetworkDiagnostics,
  MatterClusterId.OperationalCredentials,
]

/** Reads wildcard attributes of one node through the live controller. */
export type MeshReader = (
  brokerId: string,
  nodeId: string,
  requests: readonly MeshReadRequest[],
) => Promise<readonly MatterAttributeReport[]>

/** Decommissions one node through the live controller of its broker. */
export type MeshRemover = (brokerId: string, nodeId: string) => Promise<void>

export type MeshNodeSource = Pick<
  MatterNodeResolver,
  | 'getNodes'
  | 'getNode'
  | 'deviceIdFor'
  | 'cachedAttributesOf'
  | 'recordAttribute'
  | 'brokerIds'
  | 'onAttributeReport'
>

/** The broker holds no commissioned node under this id (a Thread peer, or a node that left). */
export class MatterMeshNodeNotFoundError extends Error {
  readonly code = 'node-not-found'
  constructor(
    readonly brokerId: string,
    readonly nodeId: string,
  ) {
    super(`${nodeId} is not a commissioned node of the Matter fabric ${brokerId}`)
    this.name = 'MatterMeshNodeNotFoundError'
  }
}

export class MatterMeshService {
  readonly #nodes: MeshNodeSource
  #logger: IScopedLogger | null = null
  #reader: MeshReader | null = null
  #remover: MeshRemover | null = null
  #timer: ReturnType<typeof setInterval> | null = null
  /** When the pass now running started (ms), or `null` when none is in flight. */
  #passStartedAt: number | null = null
  readonly #linkSinks = new Map<string, LinkSinkEntry>()
  readonly #pendingBrokers = new Set<string>()
  #reportUnsub: (() => void) | null = null

  constructor(nodes: MeshNodeSource) {
    this.#nodes = nodes
  }

  /** Wire the addon's logger and the live controller's read path (set once by the addon). */
  attach(logger: IScopedLogger, reader: MeshReader, remover: MeshRemover | null = null): void {
    this.#logger = logger
    this.#reader = reader
    this.#remover = remover
  }

  /**
   * Decommission a node. A refusal is the outcome, never a fake success; every outcome is logged
   * with the device tag. `nodeId` must be a node of this broker: a Thread peer key from the
   * topology is not one and is refused by name.
   */
  async removeNode(
    brokerId: string,
    deviceId: number | null,
    nodeId: string,
    options: { readonly force: boolean; readonly block: boolean },
  ): Promise<{ readonly removed: true } | { readonly removed: false; readonly error: string }> {
    const refuse = (error: string): { readonly removed: false; readonly error: string } => {
      this.#logger?.warn('matter mesh: node removal refused', {
        tags: deviceId === null ? { brokerId } : { deviceId },
        meta: { brokerId, nodeId, error },
      })
      return { removed: false, error }
    }
    if (options.force || options.block) {
      return refuse('Matter has no force or block option for removing a node')
    }
    if (this.#nodes.getNode(brokerId, nodeId) === null) {
      return refuse(
        `${nodeId} is not a Matter node of this fabric (a mesh peer cannot be removed here)`,
      )
    }
    const remover = this.#remover
    if (remover === null) return refuse('the Matter controller is not available')
    try {
      await remover(brokerId, nodeId)
    } catch (err: unknown) {
      return refuse(err instanceof Error ? err.message : String(err))
    }
    this.#logger?.info('matter mesh: node removed', {
      tags: deviceId === null ? { brokerId } : { deviceId },
      meta: { brokerId, nodeId },
    })
    return { removed: true }
  }

  /** Drop both (addon shutdown): a later read answers "controller not available". */
  detach(): void {
    this.#linkSinks.clear()
    this.#pendingBrokers.clear()
    this.#stopListeningForLinks()
    this.stopPeriodic()
    this.#reader = null
    this.#remover = null
    this.#logger = null
  }

  /** Start the periodic mains pass (one timer; a second call replaces it). */
  startPeriodic(intervalMs: number): void {
    this.stopPeriodic()
    this.#timer = setInterval(() => {
      void this.refreshAll()
    }, intervalMs)
    this.#timer.unref()
  }

  stopPeriodic(): void {
    if (this.#timer !== null) clearInterval(this.#timer)
    this.#timer = null
  }

  topology(brokerId: string): MeshTopology {
    return buildTopology(this.#inputs(brokerId), `matter:${brokerId}`)
  }

  /**
   * Push a node's `network-link` slice to `sink` whenever the fabric's diagnostics move. ONE
   * listener serves every bound node: a burst of reports is coalesced per tick and per broker,
   * the fabric is decoded once, and each bound node of that broker gets its slice from it.
   * Returns the unbind.
   */
  bindLinkSink(brokerId: string, nodeId: string, sink: NetworkLinkSink): () => void {
    const key = `${brokerId}\0${nodeId}`
    this.#linkSinks.set(key, { brokerId, nodeId, sink })
    this.#listenForLinks()
    return () => {
      this.#linkSinks.delete(key)
      if (this.#linkSinks.size === 0) this.#stopListeningForLinks()
    }
  }

  #listenForLinks(): void {
    if (this.#reportUnsub !== null) return
    this.#reportUnsub = this.#nodes.onAttributeReport((brokerId, report) => {
      if (!LINK_CLUSTERS.has(report.clusterId) || this.#pendingBrokers.has(brokerId)) return
      this.#pendingBrokers.add(brokerId)
      queueMicrotask(() => {
        this.#pendingBrokers.delete(brokerId)
        this.#pushLinks(brokerId)
      })
    })
  }

  #stopListeningForLinks(): void {
    this.#reportUnsub?.()
    this.#reportUnsub = null
  }

  #pushLinks(brokerId: string): void {
    const sinks = [...this.#linkSinks.values()].filter((s) => s.brokerId === brokerId)
    if (sinks.length === 0) return
    const inputs = this.#inputs(brokerId)
    const now = Date.now()
    for (const { nodeId, sink } of sinks) {
      const status = networkLinkOfNode(inputs, nodeId, now)
      if (status !== null) sink(status)
    }
  }

  /** One node's `network-link` slice from the cached facts; `null` when the node is not held. */
  networkLinkOf(brokerId: string, nodeId: string, now: number): NetworkLinkStatus | null {
    return networkLinkOfNode(this.#inputs(brokerId), nodeId, now)
  }

  diagnostics(brokerId: string, deviceId: number): MeshNodeDiagnostics {
    const inputs = this.#inputs(brokerId)
    const node = inputs.find((n) => n.deviceId === deviceId)
    if (node === undefined) {
      throw new Error(`device-mesh: device ${deviceId} is not a node of broker ${brokerId}`)
    }
    return this.#diagnosticsOf(inputs, node)
  }

  /**
   * One commissioned node's report by its node id (the page's `nodeKey`), adopted or not. A key
   * that is no commissioned node of the broker (a Thread peer from the topology) is a typed
   * refusal, never an empty report.
   */
  diagnosticsOfNode(brokerId: string, nodeId: string): MeshNodeDiagnostics {
    const inputs = this.#inputs(brokerId)
    const node = inputs.find((n) => n.nodeId === nodeId)
    if (node === undefined) throw new MatterMeshNodeNotFoundError(brokerId, nodeId)
    return { ...this.#diagnosticsOf(inputs, node), nodeKey: node.nodeId }
  }

  #diagnosticsOf(inputs: readonly MeshNodeInput[], node: MeshNodeInput): MeshNodeDiagnostics {
    const deviceId = node.deviceId
    const { facts } = node
    const rloc16 = rloc16Map(inputs).get(node.nodeId) ?? null
    return {
      deviceId,
      readAt: facts.readAt,
      vendor: facts.vendor,
      product: facts.product,
      hardwareVersion: facts.hardwareVersion,
      softwareVersion: facts.softwareVersion,
      uptimeS: facts.uptimeS,
      rebootCount: facts.rebootCount,
      bootReason: facts.bootReason,
      networkFaults: facts.networkFaults === null ? null : [...facts.networkFaults],
      fabrics: facts.fabrics === null ? null : [...facts.fabrics],
      thread:
        facts.thread === null
          ? null
          : {
              role: facts.thread.role,
              rloc16,
              channel: facts.thread.channel,
              panId: facts.thread.panId,
              extPanId: facts.thread.extPanId,
              partitionId: facts.thread.partitionId,
              neighbors: facts.thread.neighbors === null ? null : [...facts.thread.neighbors],
              routes: facts.thread.routes === null ? null : [...facts.thread.routes],
            },
      wifi: facts.wifi,
      ethernet: facts.ethernet,
    }
  }

  /** Read one node now, whatever its power source: the operator asked. */
  async readNow(brokerId: string, deviceId: number): Promise<MeshReadNowResult> {
    const node = this.#inputs(brokerId).find((n) => n.deviceId === deviceId)
    if (node === undefined) {
      throw new Error(`device-mesh: device ${deviceId} is not a node of broker ${brokerId}`)
    }
    const failure = await this.#read(brokerId, node, true)
    return {
      readOk: failure === null,
      error: failure,
      diagnostics: this.diagnostics(brokerId, deviceId),
    }
  }

  /** Re-read the mains-powered, online nodes of one broker. Never touches any other node. */
  async refresh(brokerId: string): Promise<MeshRefreshResult> {
    let readNodes = 0
    let failedNodes = 0
    let skippedNodes = 0
    for (const node of this.#inputs(brokerId)) {
      if (!node.online || node.facts.power !== 'mains') {
        skippedNodes++
        continue
      }
      const failure = await this.#read(brokerId, node, false)
      if (failure === null) readNodes++
      else failedNodes++
    }
    return { readNodes, failedNodes, skippedNodes }
  }

  /**
   * The periodic pass: every broker, mains nodes only. A tick that finds the
   * previous pass still running is skipped (and logged with that pass's age), so
   * slow, timing-out nodes never stack concurrent passes.
   */
  async refreshAll(): Promise<void> {
    if (this.#passStartedAt !== null) {
      this.#logger?.warn(
        'device-mesh: periodic refresh skipped, the previous pass is still running',
        {
          meta: { inFlightMs: Date.now() - this.#passStartedAt },
        },
      )
      return
    }
    this.#passStartedAt = Date.now()
    try {
      for (const brokerId of this.#nodes.brokerIds()) {
        try {
          const result = await this.refresh(brokerId)
          this.#logger?.debug('device-mesh: periodic refresh', {
            tags: { brokerId },
            meta: { ...result },
          })
        } catch (err: unknown) {
          this.#logger?.warn('device-mesh: periodic refresh failed', {
            tags: { brokerId },
            meta: { error: errMsg(err) },
          })
        }
      }
    } finally {
      this.#passStartedAt = null
    }
  }

  /** `null` on success, else why the read failed. */
  async #read(
    brokerId: string,
    node: MeshNodeInput,
    includePower: boolean,
  ): Promise<string | null> {
    const tags = node.deviceId === null ? { brokerId } : { deviceId: node.deviceId, brokerId }
    const reader = this.#reader
    if (reader === null) {
      this.#logger?.warn('device-mesh: read skipped, the controller is not wired', {
        tags,
        meta: { nodeId: node.nodeId },
      })
      return 'controller not available'
    }
    const requests: MeshReadRequest[] = ROOT_CLUSTERS.map((clusterId) => ({
      endpointId: ROOT_ENDPOINT,
      clusterId,
    }))
    if (includePower) {
      for (const ep of this.#nodes.getNode(brokerId, node.nodeId)?.endpoints ?? []) {
        if (ep.clusterIds.includes(MatterClusterId.PowerSource)) {
          requests.push({
            endpointId: ep.endpointId,
            clusterId: MatterClusterId.PowerSource,
          })
        }
      }
    }
    try {
      const reports = await reader(brokerId, node.nodeId, requests)
      for (const report of reports) this.#nodes.recordAttribute(brokerId, report)
      return null
    } catch (err: unknown) {
      const error = errMsg(err)
      this.#logger?.warn('device-mesh: node read failed', {
        tags,
        meta: { nodeId: node.nodeId, error, requests: requests.length },
      })
      return error
    }
  }

  #inputs(brokerId: string): readonly MeshNodeInput[] {
    return this.#nodes.getNodes(brokerId).map((snapshot) => {
      const attrs: MeshAttr[] = this.#nodes
        .cachedAttributesOf(brokerId, snapshot.nodeId)
        .map((c) => ({
          endpointId: c.report.endpointId,
          clusterId: c.report.clusterId,
          attributeId: c.report.attributeId,
          value: c.report.value,
          recordedAt: c.recordedAt,
        }))
      const facts: NodeMeshFacts = decodeNodeMeshFacts(attrs)
      return {
        nodeId: snapshot.nodeId,
        label: snapshot.label,
        online: snapshot.online === true,
        deviceId: this.#nodes.deviceIdFor(snapshot.nodeId),
        facts,
      }
    })
  }
}

/** The single in-process mesh service shared across the addon. */
export const matterMesh = new MatterMeshService(matterNodes)
