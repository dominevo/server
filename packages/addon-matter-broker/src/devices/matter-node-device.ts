import { z } from 'zod'
import {
  BaseDevice,
  DeviceFeature,
  DeviceType,
  accessoryChildrenComplete,
  accessoryChildrenUnknown,
  type AccessoryChildrenAnswer,
  type AccessoryChildSpec,
  type ConfigUISchemaWithValues,
  type ContainerFoldDeclaration,
  type DeviceContext,
  type FeatureProbeStatus,
  networkLinkCapability,
  NETWORK_LINK_UNKNOWN,
  sameNetworkLink,
  type NetworkLinkStatus,
  type INetworkLinkProvider,
  type IDevice,
  resyncCapability,
  resyncThroughAdoption,
} from '@dominevo/types'
import { matterNodes } from '../matter-gateway.js'
import { matterMesh } from '../matter-mesh.js'
import { endpointsEqual, mappableEndpoints } from '../matter-node-reconcile.js'
import { endpointLabel, mapMatterEndpointToDominevo } from '../matter-cluster-mapping.js'
import { MatterEndpointDevice } from './matter-endpoint-device.js'
import {
  MatterEndpointBehavior,
  type MatterEndpointDerivedFacts,
} from './matter-endpoint-behavior.js'
import { basicInformationMetadata } from '../matter-basic-information.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'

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
export class MatterNodeDevice extends BaseDevice<typeof matterNodeSchema> {
  private readonly brokerId: string
  private readonly nodeId: string
  private readonly integrationId: string | undefined
  private presenceUnsub: (() => void) | null = null
  private linkSinkUnsub: (() => void) | null = null
  private infoUnsub: (() => void) | null = null
  /** The metadata patch last written, so an unchanged report writes nothing. */
  private lastInfoKey = ''
  /**
   * The lock this node became once its fold was applied (planning#1204): the same
   * behaviour the endpoint child served, mounted here. `null` while the node is a Container.
   */
  private readonly lock: MatterEndpointBehavior | null
  /** The fold was applied but the endpoint it absorbed is no longer in the persisted list. */
  private readonly absorbedGone: boolean

  constructor(ctx: DeviceContext) {
    const cfg = matterNodeSchema.parse(ctx.persistedConfig ?? {})
    // The type written at register is the instance's: once the operator applied the fold the
    // node is built as the Lock it declared, never as a Container again.
    const folded = ctx.deviceMeta.fold?.appliedAt !== undefined
    super(ctx, matterNodeSchema, {
      type: folded ? DeviceType.Lock : DeviceType.Container,
    })
    // Re-sync with the source (#459, Q6): this binding is what makes Resyncable true.
    this.ctx.registerNativeCap(
      resyncCapability,
      resyncThroughAdoption(this.ctx.api.deviceManager, this.id),
    )
    this.brokerId = cfg.brokerId
    this.nodeId = cfg.nodeId
    this.integrationId = cfg.integrationId
    // The same facts as a per-device signal + parent, for every consumer of `network-link`
    // (planning#856). Served from the slice; refreshed from the cache, never by a read.
    const networkLink: INetworkLinkProvider = {
      getStatus: async () => this.getCapSlice(networkLinkCapability) ?? NETWORK_LINK_UNKNOWN,
    }
    this.ctx.registerNativeCap(networkLinkCapability, networkLink)
    // Boot presence is the base `device-status` PRESUMPTION (`unknown: true`) until the first
    // contact attempt ended: a node the controller has not tried yet is not offline (D393).
    this.lock = folded ? this.mountLock(cfg, ctx.deviceMeta.fold?.primaryChildKey) : null
    // A folded lock keeps the lock presumption until its first LockState (the behaviour set it).
    // A fold whose absorbed endpoint is gone is unavailable, never a presence-driven Lock.
    this.absorbedGone = folded && this.lock === null
    if (this.absorbedGone) this.online = false
    const bootOnline = matterNodes.getNode(this.brokerId, this.nodeId)?.online
    if (!folded && typeof bootOnline === 'boolean') this.online = bootOnline
    matterNodes.bindDevice(this.nodeId, this.id)
    this.refreshNetworkLink()
    void this.updateSourceInfo({ id: this.nodeId, system: 'matter' })
  }

  /**
   * The lock behaviour of the endpoint the STORED fold absorbed (`primaryChildKey`), however many
   * endpoints the node has now; the others keep spawning as children. When that endpoint is gone
   * the device keeps its type, says so on the record and reports itself unavailable: never a
   * silent cap-less Lock.
   */
  private mountLock(
    cfg: MatterNodeConfig,
    primaryChildKey: string | undefined,
  ): MatterEndpointBehavior | null {
    const only = cfg.endpoints.find((e) => String(e.endpointId) === primaryChildKey)
    const facts = only === undefined ? null : endpointFacts(only)
    if (only === undefined || facts === null || !facts.capabilities.includes('lock-control')) {
      this.ctx.logger.warn('Matter node folded into a lock but the absorbed endpoint is gone', {
        tags: { deviceId: this.id },
        meta: {
          primaryChildKey,
          endpoints: cfg.endpoints.map((e) => e.endpointId),
        },
      })
      return null
    }
    return new MatterEndpointBehavior(this, this.ctx, {
      persisted: {
        brokerId: cfg.brokerId,
        nodeId: cfg.nodeId,
        endpointId: only.endpointId,
        deviceTypeIds: only.deviceTypeIds,
        capabilities: facts.capabilities,
        lockUnbolting: facts.lockUnbolting,
        powerSourceEndpointId: facts.powerSourceEndpointId,
      },
      derived: facts,
    })
  }

  override get features(): readonly DeviceFeature[] {
    return [...NODE_FEATURES, ...(this.lock?.features ?? [])]
  }

  override getSettingsUISchema(): ConfigUISchemaWithValues {
    return this.lock?.settingsSchema() ?? super.getSettingsUISchema()
  }

  override async applySettingsPatch(patch: Record<string, unknown>): Promise<void> {
    const rest = this.lock === null ? patch : await this.lock.applySettingsPatch(patch)
    if (Object.keys(rest).length > 0) await super.applySettingsPatch(rest)
  }

  /**
   * Declare the fold only when it is CERTAIN (planning#1204): the persisted endpoint list
   * agrees with the snapshot read from the online node, and it is exactly one endpoint that
   * maps to a lock. Anything else (more endpoints, offline, unread, not reconciled) keeps the
   * Container.
   */
  override getContainerFold(): ContainerFoldDeclaration | null {
    const live = matterNodes.getNode(this.brokerId, this.nodeId)
    if (live === null || live.online !== true || live.endpoints.length === 0) return null
    const persisted = this.config.values.endpoints
    if (!endpointsEqual(persisted, mappableEndpoints(live))) return null
    const only = persisted.length === 1 ? persisted[0] : undefined
    if (only === undefined) return null
    const mapping = mapMatterEndpointToDominevo(only.clusterIds, {
      deviceTypeIds: only.deviceTypeIds,
      attributes: only.attributes,
    })
    if (mapping.deviceType !== DeviceType.Lock) return null
    return { type: DeviceType.Lock, primaryChildKey: String(only.endpointId) }
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    // ONE broker-level listener in the mesh service decodes the fabric once per tick and
    // pushes this node's slice here (a parent's report can move it too).
    this.linkSinkUnsub = matterMesh.bindLinkSink(this.brokerId, this.nodeId, (next) =>
      this.applyNetworkLink(next),
    )
    this.refreshNetworkLink()
    // The device's own facts (firmware, serial, hardware, vendor, model) from BasicInformation.
    void this.publishDeviceInfo()
    this.infoUnsub = matterNodes.onAttributeReport((brokerId, report) => {
      if (brokerId !== this.brokerId || report.nodeId !== this.nodeId) return
      if (report.endpointId !== 0 || report.clusterId !== MatterClusterId.BasicInformation) return
      void this.publishDeviceInfo()
    })
    if (this.lock !== null || this.absorbedGone) {
      // A folded lock's presence is the lock's: it ends its presumption on the first LockState.
      this.lock?.activate()
      return
    }
    this.presenceUnsub = matterNodes.onNodePresence((brokerId, nodeId, online) => {
      if (brokerId !== this.brokerId || nodeId !== this.nodeId) return
      this.applyPresence(online)
    })
    // A presence event fired between construction and this registration had no listener:
    // apply the CURRENT presence through the same path instead of waiting for the next
    // reconcile (planning#1303).
    const current = matterNodes.getNode(this.brokerId, this.nodeId)?.online
    if (typeof current === 'boolean' && this.online !== current) {
      this.ctx.logger.info('Matter node presence replayed on activate', {
        tags: { deviceId: this.id },
        meta: { online: current },
      })
      this.applyPresence(current)
    }
  }

  /** The one place a node presence answer lands. Unknown (`null`) changes nothing. */
  private applyPresence(online: boolean | null): void {
    if (online === null) return
    if (this.online !== online) this.markOnline(online)
  }

  override async removeDevice(): Promise<void> {
    this.lock?.deactivate()
    this.presenceUnsub?.()
    this.presenceUnsub = null
    this.linkSinkUnsub?.()
    this.linkSinkUnsub = null
    this.infoUnsub?.()
    this.infoUnsub = null
    matterNodes.unbindDevice(this.nodeId)
    await super.removeDevice()
  }

  /**
   * Write what BasicInformation reported as the device metadata (the keys every provider uses).
   * Idempotent: a report that changes nothing writes nothing; a write that failed is tried again
   * on the next report.
   */
  private async publishDeviceInfo(): Promise<void> {
    const patch = basicInformationMetadata((attributeId) =>
      matterNodes.getAttribute(
        this.brokerId,
        this.nodeId,
        0,
        MatterClusterId.BasicInformation,
        attributeId,
      ),
    )
    const key = JSON.stringify(patch)
    if (Object.keys(patch).length === 0 || key === this.lastInfoKey) return
    const action = this.ctx.api.deviceManager?.setMetadata
    if (action === undefined) {
      this.ctx.logger.warn('Matter node: device info dropped, no deviceManager on this context', {
        tags: { deviceId: this.id },
        meta: { keys: Object.keys(patch) },
      })
      return
    }
    try {
      await action.mutate({ deviceId: this.id, patch })
      this.lastInfoKey = key
    } catch (err: unknown) {
      this.ctx.logger.warn('Matter node: device info write failed', {
        tags: { deviceId: this.id },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  /** Rewrite the `network-link` slice from the cached facts when they say something new. */
  private refreshNetworkLink(): void {
    const next = matterMesh.networkLinkOf(this.brokerId, this.nodeId, Date.now())
    if (next !== null) this.applyNetworkLink(next)
  }

  private applyNetworkLink(next: NetworkLinkStatus): void {
    if (sameNetworkLink(this.getCapSlice(networkLinkCapability), next)) return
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
      const capabilities = withFoldedBattery(mapping.capabilities, endpoint)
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

const NODE_FEATURES: readonly DeviceFeature[] = [DeviceFeature.Resyncable]

/** The mapped caps plus `battery` when a PowerSource-only endpoint folded into this entry. */
function withFoldedBattery(mapped: readonly string[], endpoint: MatterEndpointEntry): string[] {
  return endpoint.powerSourceEndpointId !== undefined && !mapped.includes('battery')
    ? [...mapped, 'battery']
    : [...mapped]
}

/** What the node derives for one endpoint entry; null when the endpoint maps to no cap. */
function endpointFacts(endpoint: MatterEndpointEntry): MatterEndpointDerivedFacts | null {
  const mapping = mapMatterEndpointToDominevo(endpoint.clusterIds, {
    deviceTypeIds: endpoint.deviceTypeIds,
    attributes: endpoint.attributes,
  })
  if (mapping.capabilities.length === 0) return null
  return {
    capabilities: withFoldedBattery(mapping.capabilities, endpoint),
    lockUnbolting: endpoint.lockUnbolting,
    powerSourceEndpointId: endpoint.powerSourceEndpointId,
  }
}
