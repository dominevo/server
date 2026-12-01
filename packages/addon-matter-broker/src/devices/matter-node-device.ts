import { z } from 'zod'
import {
  BaseDevice,
  DeviceFeature,
  DeviceType,
  accessoryChildrenComplete,
  accessoryChildrenUnknown,
  type AccessoryChildrenAnswer,
  type AccessoryChildSpec,
  type DeviceContext,
  type FeatureProbeStatus,
  deviceMeshCapability,
  networkLinkCapability,
  NETWORK_LINK_UNKNOWN,
  type INetworkLinkProvider,
  type IDeviceMeshProvider,
  type MeshFeatures,
  type IDevice,
  resyncCapability,
  resyncThroughAdoption,
} from '@dominevo/types'
import { matterNodes } from '../matter-gateway.js'
import { matterMesh } from '../matter-mesh.js'
import { sameNetworkLink } from '../matter-network-link.js'
import { endpointsEqual, mappableEndpoints } from '../matter-node-reconcile.js'
import {
  endpointLabel,
  MatterClusterId,
  mapMatterEndpointToDominevo,
} from '../matter-cluster-mapping.js'
import { MatterEndpointDevice } from './matter-endpoint-device.js'

/** One endpoint entry persisted on the node container — drives a child spawn. */
export const matterEndpointEntrySchema = z.object({
  endpointId: z.number().int().nonnegative(),
  clusterIds: z.array(z.number().int().nonnegative()).default([]),
  /** Descriptor device types; empty on an entry persisted before they were read. */
  deviceTypeIds: z.array(z.number().int().nonnegative()).default([]),
  /** `"clusterId:attributeId"` of the recognised attributes the endpoint carries. */
  attributes: z.array(z.string()).default([]),
  /** DoorLock FeatureMap carries Unbolting; absent = unknown (no Open). */
  lockUnbolting: z.boolean().optional(),
  /**
   * A PowerSource-only endpoint folded into this entry: its attribute reports
   * feed this child's `battery` cap and it spawns no child of its own.
   */
  powerSourceEndpointId: z.number().int().nonnegative().optional(),
})
export type MatterEndpointEntry = z.infer<typeof matterEndpointEntrySchema>

/**
 * Persisted config for a Matter node Container. `brokerId` selects the fabric;
 * `nodeId` the commissioned node; `endpoints[]` is the additively-reconciled list
 * of endpoints that fan out as accessory children. `system`/`integrationId`/
 * `name` are provenance.
 */
export const matterNodeSchema = z.object({
  brokerId: z.string().min(1).describe('Registry broker id'),
  nodeId: z.string().min(1).describe('Matter operational node id'),
  endpoints: z.array(matterEndpointEntrySchema).default([]),
  integrationId: z.string().optional(),
  system: z.literal('matter').optional(),
  name: z.string().optional(),
})

export type MatterNodeConfig = z.infer<typeof matterNodeSchema>

/**
 * Parent Container for one Matter node. Owns no caps itself — it declares
 * `getAccessoryChildren()` so the kernel auto-spawns one
 * {@link MatterEndpointDevice} per mappable endpoint in the LIVE `endpoints[]`
 * config and reconciles additions/removals when the addon re-persists the list
 * via `applyDerivedSpec`. Mirrors `EcowittContainerDevice`.
 */
const MATTER_MESH_FEATURES: MeshFeatures = {
  supportsJoin: false,
  supportsRouterJoin: false,
  credentialKinds: [],
  supportsRemove: true,
  supportsForceRemove: false,
  supportsBlock: false,
  maxJoinDurationS: null,
}

/** The clusters whose reports can change a node's link (media diagnostics + the address table). */
const LINK_CLUSTERS: ReadonlySet<number> = new Set([
  MatterClusterId.GeneralDiagnostics,
  MatterClusterId.ThreadNetworkDiagnostics,
  MatterClusterId.WiFiNetworkDiagnostics,
  MatterClusterId.EthernetNetworkDiagnostics,
])

export class MatterNodeDevice extends BaseDevice<typeof matterNodeSchema> {
  readonly features: readonly DeviceFeature[] = [DeviceFeature.Resyncable]

  private readonly brokerId: string
  private readonly nodeId: string
  private readonly integrationId: string | undefined
  private presenceUnsub: (() => void) | null = null
  private reportUnsub: (() => void) | null = null
  private linkDirty = false

  constructor(ctx: DeviceContext) {
    const cfg = matterNodeSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, matterNodeSchema, { type: DeviceType.Container })
    // Re-sync with the source (#459, Q6): this binding is what makes Resyncable true.
    this.ctx.registerNativeCap(
      resyncCapability,
      resyncThroughAdoption(this.ctx.api.deviceManager, this.id),
    )
    this.brokerId = cfg.brokerId
    this.nodeId = cfg.nodeId
    this.integrationId = cfg.integrationId
    // The fabric's network view: the section a per-device widget binds to (planning#750).
    const mesh: IDeviceMeshProvider = {
      getTopology: async () => matterMesh.topology(cfg.brokerId),
      getNodeDiagnostics: async ({ deviceId }) => matterMesh.diagnostics(cfg.brokerId, deviceId),
      readNow: async ({ deviceId }) => matterMesh.readNow(cfg.brokerId, deviceId),
      refresh: async () => matterMesh.refresh(cfg.brokerId),
      getFeatures: async () => MATTER_MESH_FEATURES,
      openJoin: async () => {
        throw new Error(
          'Matter does not open a join window here: commission a node from its own flow',
        )
      },
      getJoinState: async () => ({
        open: false,
        closesAt: null,
        via: null,
        supportsRouterJoin: false,
      }),
      removeNode: async ({ deviceId, nodeKey, force, block }) =>
        matterMesh.removeNode(cfg.brokerId, deviceId, nodeKey, {
          force: force === true,
          block: block === true,
        }),
    }
    this.ctx.registerNativeCap(deviceMeshCapability, mesh)
    // The same facts as a per-device signal + parent, for every consumer of `network-link`
    // (planning#856). Served from the slice; refreshed from the cache, never by a read.
    const networkLink: INetworkLinkProvider = {
      getStatus: async () => this.getCapSlice(networkLinkCapability) ?? NETWORK_LINK_UNKNOWN,
    }
    this.ctx.registerNativeCap(networkLinkCapability, networkLink)
    // Boot presence is the base `device-status` PRESUMPTION (`unknown: true`) until the first
    // contact attempt ended: a node the controller has not tried yet is not offline (D393).
    const bootOnline = matterNodes.getNode(this.brokerId, this.nodeId)?.online
    if (typeof bootOnline === 'boolean') this.online = bootOnline
    matterNodes.bindDevice(this.nodeId, this.id)
    this.refreshNetworkLink()
    void this.updateSourceInfo({ id: this.nodeId, system: 'matter' })
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    // A report of a diagnostics cluster of ANY node of the fabric can move this node's link
    // (its parent's address arrives with the parent's own report); coalesced per tick.
    this.reportUnsub = matterNodes.onAttributeReport((brokerId, report) => {
      if (brokerId !== this.brokerId || !LINK_CLUSTERS.has(report.clusterId)) return
      if (this.linkDirty) return
      this.linkDirty = true
      queueMicrotask(() => {
        this.linkDirty = false
        this.refreshNetworkLink()
      })
    })
    this.refreshNetworkLink()
    this.presenceUnsub = matterNodes.onNodePresence((brokerId, nodeId, online) => {
      if (brokerId !== this.brokerId || nodeId !== this.nodeId) return
      if (online === null) return
      if (this.online !== online) this.markOnline(online)
    })
  }

  override async removeDevice(): Promise<void> {
    this.presenceUnsub?.()
    this.presenceUnsub = null
    this.reportUnsub?.()
    this.reportUnsub = null
    matterNodes.unbindDevice(this.nodeId)
    await super.removeDevice()
  }

  /** Rewrite the `network-link` slice from the cached facts when they say something new. */
  private refreshNetworkLink(): void {
    const next = matterMesh.networkLinkOf(this.brokerId, this.nodeId, Date.now())
    if (next === null) return
    const current = this.getCapSlice(networkLinkCapability)
    if (sameNetworkLink(current, next)) return
    this.setCapSlice(networkLinkCapability, next)
  }

  /**
   * A COMPLETE read only when the node is online and the persisted endpoint list
   * agrees with the snapshot read from the live node: that is the one answer the
   * kernel's shrink gate may prune a no-longer-listed child on (two agreeing
   * reads, D49). Offline, unread, or a persisted list not yet reconciled with the
   * snapshot is unknown: children are still spawned, none is pruned.
   */
  override getAccessoryChildren(): AccessoryChildrenAnswer {
    const specs = this.derivedChildren()
    const live = matterNodes.getNode(this.brokerId, this.nodeId)
    if (live === null || live.online !== true || live.endpoints.length === 0) {
      return accessoryChildrenUnknown('matter node offline or its endpoints not read', specs)
    }
    if (!endpointsEqual(this.config.values.endpoints, mappableEndpoints(live))) {
      return accessoryChildrenUnknown('persisted endpoints not yet reconciled with the node', specs)
    }
    return accessoryChildrenComplete(specs)
  }

  /**
   * The node's endpoints were re-read successfully and agree with the persisted
   * list. Re-stamps `feature-probe.lastProbedAt` (strictly forward): the kernel
   * reconciles the children again on that write, and its shrink gate prunes a
   * child no longer listed only on a read of a LATER probe (D49). Without this
   * the stamp is written once, at registration, and a retired child is deferred
   * forever.
   */
  markEndpointsRead(): void {
    const current = this.runtimeState.getCapState<FeatureProbeStatus>('feature-probe')
    const base: FeatureProbeStatus = current ?? {
      flags: {},
      deviceType: null,
      model: null,
      channelCount: null,
      lastProbedAt: 0,
      lastFetchedAt: 0,
    }
    this.runtimeState.setCapState('feature-probe', {
      ...base,
      lastProbedAt: Math.max(Date.now(), base.lastProbedAt + 1),
    })
  }

  private derivedChildren(): AccessoryChildSpec[] {
    const specs: AccessoryChildSpec[] = []
    for (const endpoint of this.config.values.endpoints) {
      const mapping = mapMatterEndpointToDominevo(endpoint.clusterIds, {
        deviceTypeIds: endpoint.deviceTypeIds,
        attributes: endpoint.attributes,
      })
      if (mapping.capabilities.length === 0) continue
      const capabilities =
        endpoint.powerSourceEndpointId !== undefined && !mapping.capabilities.includes('battery')
          ? [...mapping.capabilities, 'battery']
          : [...mapping.capabilities]
      const meta: AccessoryChildSpec['meta'] = {
        type: mapping.deviceType,
        name: endpointLabel(endpoint.endpointId, mapping.deviceType),
        linkDeviceId: this.id,
        ...(this.integrationId !== undefined ? { integrationId: this.integrationId } : {}),
      }
      const config: Record<string, unknown> = {
        brokerId: this.brokerId,
        nodeId: this.nodeId,
        endpointId: endpoint.endpointId,
        clusterIds: endpoint.clusterIds,
        deviceTypeIds: endpoint.deviceTypeIds,
        attributes: endpoint.attributes,
        capabilities,
        ...(endpoint.lockUnbolting !== undefined ? { lockUnbolting: endpoint.lockUnbolting } : {}),
        ...(endpoint.powerSourceEndpointId !== undefined
          ? { powerSourceEndpointId: endpoint.powerSourceEndpointId }
          : {}),
        system: 'matter',
        ...(this.integrationId !== undefined ? { integrationId: this.integrationId } : {}),
      }
      specs.push({
        stableIdSuffix: String(endpoint.endpointId),
        meta,
        config,
        factory: (childCtx: DeviceContext): IDevice =>
          new MatterEndpointDevice(childCtx, {
            capabilities,
            lockUnbolting: endpoint.lockUnbolting,
            powerSourceEndpointId: endpoint.powerSourceEndpointId,
          }),
      })
    }
    return specs
  }
}
