import {
  addonPagesSourceCapability,
  deviceRemovalHookCapability,
  type AddonContext,
  type IDeviceRemovalHookProvider,
  BaseDeviceProvider,
  brokerCapability,
  MeshScanTracker,
  type MeshPageNetwork,
  type AddonInitResult,
  type IAddonPageProvider,
  createEvent,
  deviceAdoptionCapability,
  DeviceType,
  errMsg,
  linkedId,
  linkedIdOf,
  composeInstanceKinds,
  type IIntegrationInstancesProvider,
  EventCategory,
  linkUserFinder,
  guardInstanceDelete,
  integrationInstancesCapability,
  type ConfigUISchema,
  type CreateDeviceSpec,
  type DeviceClassRow,
  type DeviceConstructor,
  type IBrokerProvider,
  type IDevice,
  type IDeviceAdoptionProvider,
  type RecordIntegrationInstances,
  isInstanceOn,
} from '@dominevo/types'
import type { MatterAddonConfig } from './config.js'
import { CommissionFailureCode, MatterAdoptionRefusal } from './matter-commission-progress.js'
import { createMatterRemovalHook } from './matter-removal-hook.js'
import { MatterBrokerRegistry } from './matter-broker-registry.js'
import { sameConnection } from './matter-integration-manager.js'
import { logFabricLeave, type AdoptedNodeRef } from './matter-fabric-leave-log.js'
import { buildMatterBrokerProvider } from './matter-broker-provider.js'
import { buildMatterAdoptionProvider } from './matter-adoption-provider.js'
import { cascadeRemoveDevicesForBroker } from './matter-broker-device-cascade.js'
import { setBrokerDevicesOnline, type OfflineTarget } from './matter-broker-offline.js'
import {
  createOrKeepNodeDevice,
  isStableIdPersisted,
  type ListPersistedRows,
} from './matter-persisted-devices.js'
import { isMatterNodeStableId, matterNodeStableId } from './matter-node-stable-id.js'
import { matterCommands, matterNodes } from './matter-gateway.js'
import { matterLockPorts } from './matter-lock-ports.js'
import { MESH_REFRESH_INTERVAL_MS, matterMesh } from './matter-mesh.js'
import { buildMatterMeshPageHandlers } from './matter-mesh-page-actions.js'
import {
  buildMatterAttributeReadHandlers,
  matterActions,
  type MatterActions,
  type MatterAttributeReadHandlers,
} from './matter-attribute-read.js'
import { MATTER_PAGES } from './mesh-page.js'
import type { MatterAttributeReport, MatterNodeSnapshot } from './matter-controller.js'
import {
  mappableEndpoints,
  NodeEndpointReporter,
  reconcileNodeEndpoints,
} from './matter-node-reconcile.js'
import { MatterNodeDevice, type MatterEndpointEntry } from './devices/matter-node-device.js'
import {
  type MatterBrokerBody,
  type MatterConnectionBody,
  matterBrokersEntryKind,
  matterConnectionsEntryKind,
} from './broker-record-kinds.js'
import { buildMatterAccountInstances } from './matter-account-instances.js'
import { buildMatterInstances } from './matter-instances.js'
import { MatterBrokerStore } from './matter-broker-store.js'
import type { MatterBrokerEntry } from './config.js'

/** Default config — a fresh install starts with no fabric. */
const DEFAULTS: MatterAddonConfig = {}

/**
 * The ids of the migrations this addon used to ship (planning#916). Their applied ledger rows stay
 * in the database; declaring the ids keeps the engine from reading those rows as a newer database.
 */
const RETIRED_MIGRATION_IDS: readonly string[] = [
  'matter-broker/2026-11-04-flatten-broker-records',
  'matter-broker/2026-11-05-broker-links-to-connections',
]

/**
 * Matter broker addon (hub-only). Owns a Matter fabric per broker entry via an
 * embedded matter.js controller (behind the {@link matterCommands} /
 * {@link matterNodes} seams). One registered fabric = one "broker"; each
 * commissioned Matter node becomes a {@link DeviceType.Container} parent that
 * fans out one typed endpoint child per mappable endpoint. Modelled on the
 * Ecowitt / Dreame device-provider template with the stream-broker resource
 * discipline (close-controller-first on shutdown, PULL reconcile).
 *
 * The controller is the real matter.js binding (`MatterJsController`, backed by
 * `@matter/main` ServerNode + `@matter/nodejs` storage at the addon dataDir).
 * Commissioning, attribute-report decoding, and outbound cluster commands all go
 * through the live controller. Tests inject the {@link StubMatterController} via
 * the integration manager's `makeController` seam.
 */
export class MatterBrokerAddon extends BaseDeviceProvider<MatterAddonConfig> {
  protected readonly addonId = 'matter-broker'
  protected readonly providerName = 'Matter'
  protected readonly deviceClasses: Partial<Record<DeviceType, DeviceConstructor<IDevice>>> = {
    [DeviceType.Container]: MatterNodeDevice,
  }

  /**
   * A node is rebuilt as its node whatever type it is stored with: a folded one (planning#1204)
   * is stored as the lock it became, and a lookup by type would skip it at every boot.
   */
  protected override deviceClassForRow(
    row: DeviceClassRow,
  ): DeviceConstructor<IDevice> | undefined {
    return isMatterNodeStableId(row.stableId) ? MatterNodeDevice : undefined
  }

  private registry: MatterBrokerRegistry | null = null
  private endpointReporterInstance: NodeEndpointReporter | null = null

  private get endpointReporter(): NodeEndpointReporter {
    this.endpointReporterInstance ??= new NodeEndpointReporter(this.ctx.logger)
    return this.endpointReporterInstance
  }
  private brokerStore: MatterBrokerStore | null = null
  private instances: RecordIntegrationInstances<MatterConnectionBody> | null = null
  private accountInstances: RecordIntegrationInstances<MatterBrokerBody> | null = null
  private activeBrokers: readonly MatterBrokerEntry[] = []

  constructor() {
    super({ ...DEFAULTS })
  }

  protected override async onInitialize(): Promise<AddonInitResult<MatterActions>> {
    this.declareRetiredMigrations(RETIRED_MIGRATION_IDS)
    const regs = this.providerRegistrationsFromSuper(await super.onInitialize())

    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('matter-broker: ctx.records is required (hub-only addon)')
    }
    await records.declare({
      brokers: matterBrokersEntryKind,
      connections: matterConnectionsEntryKind,
    })
    this.brokerStore = MatterBrokerStore.of(records)
    this.instances = buildMatterInstances(records)
    this.accountInstances = buildMatterAccountInstances(records, {
      mintId: () => this.requireRegistry().allocateId(),
      infoOf: (id) => this.registry?.get(id) ?? null,
      onChanged: (id) => this.syncBrokerRuntime(id),
    })
    // The stored fabric records move to the flat shape BEFORE anything reads them.
    const secrets = this.ctx.secrets
    if (secrets === undefined) throw new Error('matter-broker: ctx.secrets is required')
    this.activeBrokers = await this.loadPersistedBrokers()

    this.registry = new MatterBrokerRegistry(this.ctx.logger, {
      dataDir: this.ctx.dataDir,
      onBrokerConnected: (brokerId) => {
        // No broker-wide "online": the controller being up says nothing about any node.
        // Each node reports its own presence once its first contact attempt ended.
        this.ctx.logger.info('Matter: broker connected', {
          meta: { brokerId },
        })
      },
      onBrokerDisconnected: (brokerId) => {
        this.setBrokerDevicesOnline(brokerId, false)
      },
      onNodesChanged: (brokerId, nodes) => {
        void this.reconcileNodeEndpoints(brokerId, nodes)
      },
      onAttributeReport: (brokerId, report) => {
        this.emitAttributeReport(brokerId, report)
      },
      onNodeCommissioned: (brokerId, node) => this.autoAdoptNode(brokerId, node),
      isNodeAdopted: (brokerId, nodeId) => this.isNodeAdopted(brokerId, nodeId),
    })

    // Wire the outbound command sink to the live controllers (via the registry).
    matterCommands.setDispatcher((brokerId, invocation) =>
      this.requireRegistry().invokeCommand(brokerId, invocation),
    )

    matterCommands.setWriter((brokerId, write) =>
      this.requireRegistry().writeAttribute(brokerId, write),
    )

    // The names given to a lock's users live in this addon's per-device store (D1303).
    matterLockPorts.bind({
      readStore: (deviceId) => this.requireSettings().readDeviceStore(deviceId),
      writeStore: (deviceId, patch) => this.requireSettings().writeDeviceStore(deviceId, patch),
      accountNames: async () => {
        const users = await this.ctx.api.userManagement.listUsers.query()
        return new Map(users.map((u) => [u.id, u.displayName?.trim() || u.username]))
      },
    })

    // The network page reads go through the same live controllers; a 15-minute pass
    // re-reads MAINS-powered nodes only (battery nodes are read on request, never here).
    matterMesh.attach(
      this.ctx.logger,
      (brokerId, nodeId, requests) =>
        this.requireRegistry().readAttributes(brokerId, nodeId, requests),
      (brokerId, nodeId) => this.requireRegistry().removeNode(brokerId, nodeId),
    )
    matterMesh.startPeriodic(MESH_REFRESH_INTERVAL_MS)

    await this.registry.restore(this.activeBrokers)

    this.ctx.logger.info('Matter: broker addon initialised', {
      meta: { brokerCount: this.activeBrokers.length },
    })

    return {
      providers: [
        ...regs,
        { capability: brokerCapability, provider: this.buildBrokerProvider() },
        {
          capability: integrationInstancesCapability,
          provider: this.buildInstancesProvider(),
        },
        {
          capability: deviceAdoptionCapability,
          provider: this.buildAdoptionProvider(),
        },
        {
          capability: addonPagesSourceCapability,
          provider: this.buildPagesProvider(),
        },
        {
          capability: deviceRemovalHookCapability,
          provider: this.buildRemovalHook(),
        },
      ],
      customActions: matterActions,
      actionHandlers: {
        ...this.buildAttributeReadHandlers(),
        ...buildMatterMeshPageHandlers({
          mesh: matterMesh,
          networks: () => this.meshNetworks(),
          scans: new MeshScanTracker(Date.now, (networkId, scan) => {
            // A scan nobody polls must not fail silently.
            if (scan.error === null) {
              this.ctx.logger.info('Matter: network scan finished', {
                meta: {
                  networkId,
                  readNodes: scan.result?.readNodes ?? null,
                  failedNodes: scan.result?.failedNodes ?? null,
                },
              })
            } else {
              this.ctx.logger.warn('Matter: network scan failed', {
                meta: { networkId, error: scan.error },
              })
            }
          }),
        }),
      },
    }
  }

  /** The fabrics this addon holds, with whether each controller is up. */
  private meshNetworks(): readonly MeshPageNetwork[] {
    return this.activeBrokers.map((entry) => ({
      id: entry.id,
      name: entry.name,
      connected: this.registry?.get(entry.id)?.status === 'connected',
    }))
  }

  /** The admin read of one endpoint/cluster/attribute, over the live controllers. */
  private buildAttributeReadHandlers(): MatterAttributeReadHandlers {
    return buildMatterAttributeReadHandlers({
      networks: () => this.meshNetworks(),
      nodeOf: (brokerId, nodeId) => matterNodes.getNode(brokerId, nodeId),
      read: (brokerId, nodeId, requests) =>
        this.requireRegistry().readAttributes(brokerId, nodeId, requests),
      deviceIdOf: (nodeId) => matterNodes.deviceIdFor(nodeId),
      logger: this.ctx.logger,
    })
  }

  /** The Matter network page, mirroring the manifest `pages[]` entry. */
  private buildPagesProvider(): IAddonPageProvider {
    return { id: this.addonId, listPages: () => MATTER_PAGES }
  }

  private async loadPersistedBrokers(): Promise<readonly MatterBrokerEntry[]> {
    return this.requireBrokerStore().listResolved()
  }

  private requireBrokerStore(): MatterBrokerStore {
    if (this.brokerStore === null) throw new Error('matter-broker: broker store not ready')
    return this.brokerStore
  }

  private requireInstances(): RecordIntegrationInstances<MatterConnectionBody> {
    if (this.instances === null) throw new Error('matter-broker: instances not ready')
    return this.instances
  }

  /** One provider over the two record kinds: the fabric (broker) and the integrations using it. */
  private buildInstancesProvider(): IIntegrationInstancesProvider {
    if (this.accountInstances === null) throw new Error('matter-broker: fabric instances not ready')
    return composeInstanceKinds(
      [
        {
          kind: {
            id: 'account',
            label: 'Matter fabric',
            functionCap: 'broker',
            brokerKind: 'matter',
            role: 'services',
          },
          provider: guardInstanceDelete(this.accountInstances.toProvider(), () => [
            linkUserFinder(this.requireInstances(), 'brokerId'),
          ]),
        },
        {
          kind: {
            id: 'integration',
            label: 'Matter',
            functionCap: 'device-provider',
            role: 'devices',
          },
          provider: this.requireInstances().toProvider(),
        },
      ],
      {
        role: 'devices',
        instanceMode: 'multiple',
        kind: 'account',
        canTest: true,
      },
    )
  }

  /**
   * Bring the runtime in line with one fabric record after the instances page changed it: a
   * removed record stops its controller and cascades its devices, an off record only stops the
   * controller, a live one re-applies its settings or starts under the record's own id.
   */
  private async syncBrokerRuntime(id: string): Promise<void> {
    const reg = this.requireRegistry()
    const entry = await this.requireBrokerStore().getById(id)
    this.activeBrokers = await this.loadPersistedBrokers()
    if (entry === null) {
      // The record is gone: ask every node to leave the fabric first; one that cannot is logged.
      await this.leaveFabricBeforeRemoval(reg, id)
      await reg.removeEntry(id)
      await this.cascadeRemoveDevicesForBroker(id)
      return
    }
    if (!isInstanceOn(id)) {
      await reg.removeEntry(id)
      return
    }
    try {
      if (reg.get(id) === null) {
        await reg.createEntry(entry.name, entry.connection, { id })
      } else if (sameConnection(entry.connection, reg.getConnection(id))) {
        // Boot: `reapply()` reports every instance as changed right after `restore` started it.
        this.ctx.logger.debug('matter instance: fabric already running with these settings', {
          tags: { brokerId: id },
        })
      } else {
        await reg.updateEntry(id, entry.connection)
      }
    } catch (err) {
      this.ctx.logger.warn('matter instance: could not start the fabric', {
        meta: { brokerId: id, error: errMsg(err) },
      })
    }
  }

  /**
   * Best effort, before the record goes: ask every node of the fabric to drop our slot and log,
   * per node, whether it did. A fabric that is not running cannot reach its devices, so each
   * adopted device of it is logged as NOT left (its slot stays on the device).
   */
  private async leaveFabricBeforeRemoval(reg: MatterBrokerRegistry, id: string): Promise<void> {
    try {
      const leaves = await reg.leaveFabric(id)
      const adopted: AdoptedNodeRef[] = []
      for (const device of await this.listAdoptedMatter()) {
        const nodeId = device.config['nodeId']
        if (device.config['brokerId'] === id && typeof nodeId === 'string') {
          adopted.push({ deviceId: device.id, nodeId })
        }
      }
      logFabricLeave({
        logger: this.ctx.logger,
        brokerId: id,
        leaves,
        adopted,
        deviceIdFor: (nodeId) => matterNodes.deviceIdFor(nodeId),
      })
    } catch (err) {
      this.ctx.logger.warn('Matter: leaving the fabric before removal failed', {
        tags: { brokerId: id },
        meta: { brokerId: id, error: errMsg(err) },
      })
    }
  }

  private async persistBrokerEntries(entries: readonly MatterBrokerEntry[]): Promise<void> {
    this.activeBrokers = [...entries]
    await this.requireBrokerStore().replaceAll(entries)
  }

  protected override async onConfigChanged(): Promise<void> {
    const reg = this.registry
    if (!reg) return
    this.activeBrokers = await this.loadPersistedBrokers()
    const persisted = this.activeBrokers
    const liveIds = new Set(reg.list().map((b) => b.id))
    const persistedIds = new Set(persisted.map((e) => e.id))

    for (const liveId of liveIds) {
      if (!persistedIds.has(liveId)) {
        try {
          await reg.removeEntry(liveId)
        } catch (err) {
          this.ctx.logger.warn('Matter onConfigChanged: removeEntry failed', {
            meta: { brokerId: liveId, error: errMsg(err) },
          })
        }
      }
    }

    for (const entry of persisted) {
      if (!isInstanceOn(entry.id)) continue
      if (entry.id && liveIds.has(entry.id)) {
        if (sameConnection(entry.connection, reg.getConnection(entry.id))) continue
        try {
          await reg.updateEntry(entry.id, entry.connection)
        } catch (err) {
          this.ctx.logger.warn('Matter onConfigChanged: updateEntry failed', {
            meta: { brokerId: entry.id, error: errMsg(err) },
          })
        }
        continue
      }
      try {
        const created = await reg.createEntry(entry.name, entry.connection)
        if (created.id !== entry.id) {
          const next = persisted.map((b) => (b === entry ? { ...b, id: created.id } : b))
          await this.persistBrokerEntries(next)
        }
      } catch (err) {
        this.ctx.logger.warn('Matter onConfigChanged: failed to start new broker', {
          meta: { brokerName: entry.name, error: errMsg(err) },
        })
      }
    }
  }

  protected override async onShutdown(): Promise<void> {
    matterMesh.detach()
    matterCommands.clear()
    matterLockPorts.clear()
    try {
      await this.registry?.shutdown()
    } catch (err) {
      this.ctx.logger.warn('Matter: addon shutdown error', {
        meta: { error: errMsg(err) },
      })
    }
    matterNodes.clear()
    this.registry = null
    await super.onShutdown()
  }

  /** One broker = one fabric; the node id distinguishes Containers within it. */
  protected override generateStableId(_type: DeviceType, config?: Record<string, unknown>): string {
    const brokerId = String(config?.['brokerId'] ?? 'unknown')
    const nodeId = String(config?.['nodeId'] ?? 'unknown')
    return matterNodeStableId(brokerId, nodeId)
  }

  /** Re-derive every adopted node Container's endpoints from the live inventory. */
  private async reconcileNodeEndpoints(
    brokerId: string,
    nodes: readonly MatterNodeSnapshot[],
  ): Promise<void> {
    const reg = this.ctx.kernel.deviceRegistry
    const devices = this.ctx.kernel.devices
    if (!reg || !devices) return
    await reconcileNodeEndpoints(
      {
        logger: this.ctx.logger,
        reporter: this.endpointReporter,
        loadAdopted: async () => {
          const out: { id: number; config: Record<string, unknown> }[] = []
          for (const d of reg.getAllForAddon(this.addonId)) {
            if (d.parentDeviceId !== null) continue
            const config = await devices.loadConfig(d.id).catch((): Record<string, unknown> => ({}))
            out.push({ id: d.id, config })
          }
          return out
        },
        markEndpointsRead: (deviceId) => {
          const device = reg.getById(deviceId)
          if (device instanceof MatterNodeDevice) device.markEndpointsRead()
        },
        applyEndpoints: async (deviceId, endpoints) => {
          await devices.applyDerivedSpec(deviceId, { config: { endpoints } })
        },
      },
      brokerId,
      nodes,
    )
  }

  /** Emit an inbound attribute report on the bus as a `broker.message` event. */
  private emitAttributeReport(brokerId: string, report: MatterAttributeReport): void {
    const event = createEvent(
      EventCategory.BrokerMessage,
      { type: 'addon', id: this.ctx.id },
      {
        brokerId,
        subscriptionId: '',
        key: `${report.nodeId}:${report.endpointId}`,
        payload: {
          clusterId: report.clusterId,
          attributeId: report.attributeId,
          value: report.value,
        },
      },
    )
    this.ctx.eventBus.emit(event)
  }

  // ── broker cap provider ────────────────────────────────────────────────

  private buildBrokerProvider(): IBrokerProvider {
    return buildMatterBrokerProvider({
      registry: this.requireRegistry(),
      getBrokers: () => this.activeBrokers,
      logger: this.ctx.logger,
    })
  }

  private async cascadeRemoveDevicesForBroker(brokerId: string): Promise<void> {
    const reg = this.ctx.kernel.deviceRegistry
    const devices = this.ctx.kernel.devices
    if (!reg || !devices) return
    await cascadeRemoveDevicesForBroker({
      reg,
      devices,
      addonId: this.addonId,
      brokerId,
      logger: this.ctx.logger,
    })
  }

  // ── adoption: automatic, right after the commissioning interview ───────

  /** Create the node Container from the live snapshot, with its endpoints and children. */
  private async adoptMatterNode(input: {
    readonly brokerId: string
    readonly nodeId: string
    readonly integrationId: string
    readonly name: string
  }): Promise<{
    readonly deviceId: number
    readonly accessoryDeviceIds: readonly number[]
  }> {
    const { brokerId, nodeId, integrationId, name } = input
    const devices = this.ctx.kernel.devices
    if (!devices) throw new Error('matter adopt: kernel.devices unavailable')
    const node = matterNodes.getNode(brokerId, nodeId)
    const endpoints: MatterEndpointEntry[] = node !== null ? mappableEndpoints(node) : []
    if (endpoints.length === 0) {
      // Never an empty container: a node with nothing mappable has no entities to show.
      throw new MatterAdoptionRefusal(
        CommissionFailureCode.UnsupportedDevice,
        `node ${nodeId} exposes no endpoint Dominevo can map to a device`,
      )
    }
    const config = {
      brokerId,
      nodeId,
      endpoints,
      system: 'matter',
      integrationId,
      name,
    }
    const stableId = this.generateStableId(DeviceType.Container, config)
    const device = await createOrKeepNodeDevice({
      devices,
      list: this.listPersistedRows,
      stableId,
      deviceClass: MatterNodeDevice,
      config,
      type: DeviceType.Container,
      name,
      integrationId,
    })
    const children = await devices.getChildren(device.id)
    return {
      deviceId: device.id,
      accessoryDeviceIds: children.map((c) => c.id),
    }
  }

  /**
   * A node finished its interview (name and endpoints are real): adopt it under the integration
   * linked to its fabric. Throws when it cannot, so the commissioning fails with the reason
   * instead of leaving a commissioned node nobody owns.
   */
  private async autoAdoptNode(brokerId: string, node: MatterNodeSnapshot): Promise<void> {
    const linked = (await this.requireInstances().listResolved()).filter(
      (entry) => linkedId(entry.body, 'brokerId') === brokerId,
    )
    const target = linked[0]
    if (target === undefined) {
      this.ctx.logger.warn('matter adopt: no integration is linked to the fabric', {
        tags: { brokerId },
        meta: { nodeId: node.nodeId, reason: 'no-integration' },
      })
      throw new Error(`no Matter integration is linked to fabric ${brokerId}`)
    }
    if (linked.length > 1) {
      this.ctx.logger.info('matter adopt: several integrations share the fabric, using the first', {
        tags: { brokerId },
        meta: {
          nodeId: node.nodeId,
          integrationId: target.id,
          count: linked.length,
        },
      })
    }
    if (await this.isNodeAdopted(brokerId, node.nodeId)) {
      this.ctx.logger.info('matter adopt: node already adopted, nothing to do', {
        tags: { brokerId },
        meta: { nodeId: node.nodeId },
      })
      return
    }
    const name = node.label.length > 0 ? node.label : `Matter node ${node.nodeId}`
    const { deviceId, accessoryDeviceIds } = await this.adoptMatterNode({
      brokerId,
      nodeId: node.nodeId,
      integrationId: target.id,
      name,
    })
    this.ctx.logger.info('matter adopt: node adopted after its interview', {
      tags: { deviceId },
      meta: {
        brokerId,
        nodeId: node.nodeId,
        name,
        children: accessoryDeviceIds.length,
      },
    })
  }

  /** A carry-over that cannot reach the store must fail, never report a copy it did not make. */
  private requireSettings(): NonNullable<AddonContext['settings']> {
    const settings = this.ctx.settings
    if (settings === undefined) throw new Error('matter-broker: no settings store on this context')
    return settings
  }

  /** The `device-removal-hook` provider: it carries a folded child's settings onto its node. */
  private buildRemovalHook(): IDeviceRemovalHookProvider {
    return createMatterRemovalHook({
      addonId: this.addonId,
      logger: this.ctx.logger,
      listRows: () =>
        this.ctx.api.deviceManager.listPersistedByAddon.query({
          addonId: this.addonId,
        }),
      readStore: (deviceId) => this.requireSettings().readDeviceStore(deviceId),
      writeStore: (deviceId, patch) => this.requireSettings().writeDeviceStore(deviceId, patch),
    })
  }

  /**
   * The owner's durable device rows, through the same device-manager read the kernel's restore
   * pass uses. It does not depend on that pass having run (the kernel skips an owner with zero
   * rows), and the in-process registry, empty until then, is never consulted.
   */
  private readonly listPersistedRows: ListPersistedRows = () =>
    this.ctx.api.deviceManager.listPersistedByAddon.query({
      addonId: this.addonId,
    })

  /**
   * The boot sweep asks this for every node of the fabric. It throws when the persisted read
   * fails: not knowing is not "unadopted".
   */
  private isNodeAdopted(brokerId: string, nodeId: string): Promise<boolean> {
    const stableId = this.generateStableId(DeviceType.Container, {
      brokerId,
      nodeId,
    })
    return isStableIdPersisted(this.listPersistedRows, stableId)
  }

  private async listAdoptedMatter(): Promise<
    ReadonlyArray<{
      readonly id: number
      readonly config: Record<string, unknown>
    }>
  > {
    const reg = this.ctx.kernel.deviceRegistry
    const devices = this.ctx.kernel.devices
    if (!reg || !devices) return []
    const out: { id: number; config: Record<string, unknown> }[] = []
    for (const d of reg.getAllForAddon(this.addonId)) {
      if (d.parentDeviceId !== null) continue
      const config = await devices.loadConfig(d.id).catch((): Record<string, unknown> => ({}))
      out.push({ id: d.id, config })
    }
    return out
  }

  // ── device-adoption cap provider ───────────────────────────────────────

  private buildAdoptionProvider(): IDeviceAdoptionProvider {
    return buildMatterAdoptionProvider({
      registry: {
        getNodesForBroker: (id) => matterNodes.getNodes(id),
        list: () =>
          this.requireRegistry()
            .list()
            .map((b) => ({ id: b.id, name: b.name })),
        has: (id) => this.requireRegistry().get(id) !== null,
        reinterviewNode: (brokerId, nodeId) =>
          this.requireRegistry().reinterviewNode(brokerId, nodeId),
      },
      logger: this.ctx.logger,
      getBrokerIdForIntegration: async (id) => {
        const brokerId = await linkedIdOf(this.requireInstances(), id, 'brokerId')
        if (brokerId === undefined) throw new Error(`integration ${id} has no broker`)
        return brokerId
      },
      listAdoptedMatter: () => this.listAdoptedMatter(),
      removeDevice: async (id) => {
        await this.ctx.kernel.devices?.remove(id)
      },
      findDeviceConfig: async (id) => {
        const devices = this.ctx.kernel.devices
        if (!devices) return null
        return devices.loadConfig(id).catch((): null => null)
      },
    })
  }

  // ── Manual creation: not supported (nodes are commissioned + adopted) ──

  override async supportsManualCreation(): Promise<boolean> {
    return false
  }

  protected async onGetCreationSchema(_type: DeviceType): Promise<ConfigUISchema | null> {
    return null
  }

  protected async onCreateDevice(
    _type: DeviceType,
    _config: Record<string, unknown>,
  ): Promise<CreateDeviceSpec> {
    throw new Error('Matter nodes are commissioned + adopted, not created manually')
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private setBrokerDevicesOnline(brokerId: string, online: boolean): void {
    const reg = this.ctx.kernel.deviceRegistry
    if (!reg) return
    const devices: ReadonlyArray<OfflineTarget> = reg.getAllForAddon(this.addonId)
    const n = setBrokerDevicesOnline(devices, brokerId, online)
    if (n > 0) {
      this.ctx.logger.info('Matter: broker devices ' + (online ? 'online' : 'offline'), {
        meta: { brokerId, count: n },
      })
    }
  }

  private requireRegistry(): MatterBrokerRegistry {
    if (!this.registry) throw new Error('Matter broker addon not initialised')
    return this.registry
  }
}
