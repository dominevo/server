import { join } from 'node:path'
import {
  type AddonContext,
  type AddonInitResult,
  addonPagesSourceCapability,
  addonWidgetsSourceCapability,
  appSourceCapability,
  BaseDeviceProvider,
  bestLocationMatch,
  type ConfigUISchema,
  type CreateDeviceSpec,
  collectOwnerIntegrationIds,
  type DeviceClassRow,
  type DeviceConstructor,
  type DeviceSummary,
  DeviceType,
  type DiscoveryCandidate,
  type DiscoveryHit,
  type DiscoveryMode,
  deviceAdoptionCapability,
  deviceRemovalHookCapability,
  EventCategory,
  errMsg,
  type IAddonPageProvider,
  type IAddonWidgetsSourceProvider,
  type IAppSourceProvider,
  type IConnectionProbe,
  type IDevice,
  type IDeviceAdoptionProvider,
  type IDeviceRemovalHookProvider,
  integrationInstancesCapability,
  type RecordIntegrationInstances,
  type SavedDevice,
  type SystemEvent,
} from '@dominevo/types'
import { readAppEntry } from '@dominevo/types/node'
import { buildHomematicApps, PLUGIN_HOST_API } from './app-source.js'
import { buildButtonEventHandlers } from './ccu/ccu-button-events.js'
import { buildCcuConfigHandlers } from './ccu/ccu-config-actions.js'
import { buildCcuDeviceStateHandlers } from './ccu/ccu-device-state-actions.js'
import { buildCcuDevicesHandlers } from './ccu/ccu-devices-actions.js'
import type { CcuActionDeps } from './ccu/ccu-facade.js'
import { buildCcuFaultHandlers } from './ccu/ccu-faults-actions.js'
import { buildCcuHeatingHandlers } from './ccu/ccu-heating-actions.js'
import { ccuImages } from './ccu/ccu-images.js'
import { buildCcuInboxHandlers } from './ccu/ccu-inbox-actions.js'
import { buildCcuLinkHandlers } from './ccu/ccu-links-actions.js'
import { buildCcuOverviewHandlers } from './ccu/ccu-overview-actions.js'
import { HOMEMATIC_PAGES } from './ccu/ccu-page.js'
import { buildCcuPairingHandlers } from './ccu/ccu-pairing-actions.js'
import { buildCcuProgramHandlers } from './ccu/ccu-programs-actions.js'
import { buildCcuRenameHandlers } from './ccu/ccu-rename-actions.js'
import { buildCcuRoomHandlers } from './ccu/ccu-rooms-actions.js'
import type { SysVarOption } from './ccu/ccu-system-variables.js'
import { homematicActions } from './custom-actions.js'
import { hmChildDeviceClass } from './devices/hm-child-class-factory.js'
import { HmContainerDevice } from './devices/hm-container-device.js'
import { hmActuatorFactsOf } from './devices/hm-container-fold.js'
import { deriveHmEntitySpecs } from './devices/hm-entity-spec.js'
import { hmPrimaryChildKeys } from './devices/hm-primary-child.js'
import { isStandaloneEntitySaved } from './devices/hm-standalone-entity.js'
import { HomematicGatewayDevice } from './devices/homematic-gateway-device.js'
import { isHmContainerStableId } from './hm-container-stable-id.js'
import { createHmRemovalHook } from './hm-removal-hook.js'
import { buildHmAdoptionProvider } from './homematic-adoption-provider.js'
import {
  ccusFromHits,
  HOMEMATIC_DISCOVERY_MODES,
  homematicDiscoveryCandidates,
  homematicDiscoverySummary,
  proposeHomematicCcus,
} from './homematic-ccu-discovery.js'
import { HmClientRegistry } from './homematic-client-registry.js'
import { buildHomematicConnectionTestProvider } from './homematic-connection-test.js'
import { homematicFacades } from './homematic-facade-resolver.js'
import {
  buildHomematicInstances,
  type HomematicConnectionBody,
  homematicConnectionsEntryKind,
  homematicRecordKinds,
  knownCcuHostsOf,
  readCcuConnection,
  readCcuSysVarCatalog,
  readCcuSysVarPicks,
} from './homematic-instances.js'
import { cascadeRemoveDevicesForIntegration } from './homematic-integration-device-cascade.js'
import { type OfflineTarget, setIntegrationDevicesOnline } from './homematic-integration-offline.js'
import { HomematicReconciler, type IntegrationLifecycleKind } from './homematic-reconciler.js'
import { homematicWidgets } from './widget-catalog.js'

/**
 * The ids of the migrations this addon used to ship (planning#916). Their applied ledger rows stay
 * in the database; declaring the ids keeps the engine from reading those rows as a newer database.
 */
const RETIRED_MIGRATION_IDS: readonly string[] = [
  'provider-homematic/2026-11-05-integration-rows-to-record',
]

/**
 * Homematic CCU3 / RaspberryMatic: `mode: account`, one integration per CCU.
 *
 * The integration holds the connection (host, interfaces, callback, optional
 * WebUI credentials in the keychain, TLS) and owns one live `nodehomematic`
 * session per enabled integration ({@link HmClientRegistry}). Adoption offers
 * the CCU box ({@link DeviceType.Gateway}) and its products (a Container per
 * CCU device, or standalone entities); none of them is a child of the gateway.
 * Adopted devices are keyed on an integration-scoped stable id
 * (`hm:${integrationId}:...`) so reconnects and reboots reuse the existing rows.
 */
export class HomematicProviderAddon extends BaseDeviceProvider {
  protected readonly addonId = 'provider-homematic'
  protected readonly providerName = 'Homematic'
  // Container is the parent class for the accessory-children model: it
  // declares `getAccessoryChildren()` so the kernel auto-spawns + reconciles
  // one child per functional entity. Accessory children are NOT mapped here:
  // they fall through the default `onRestoreDevices` Pass 2 as "accessory,
  // skip" and the parent Container rebuilds them on restore.
  protected readonly deviceClasses: Partial<Record<DeviceType, DeviceConstructor<IDevice>>> = {
    [DeviceType.Gateway]: HomematicGatewayDevice,
    [DeviceType.Container]: HmContainerDevice,
  }

  /** Live per-integration CCU sessions, or null before init / after shutdown. */
  private integrationReconciler: HomematicReconciler | null = null
  private clients: HmClientRegistry | null = null
  private instances: RecordIntegrationInstances<HomematicConnectionBody> | null = null

  constructor() {
    super({})
  }

  protected override async onInitialize(): Promise<AddonInitResult<typeof homematicActions>> {
    this.declareRetiredMigrations(RETIRED_MIGRATION_IDS)
    await this.serveDeviceImages()
    const regs = this.providerRegistrationsFromSuper(await super.onInitialize())
    homematicFacades.setAdoptedAddressSource((integrationId) =>
      this.adoptedAddressSet(integrationId),
    )

    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('provider-homematic: ctx.records is required (hub-only addon)')
    }
    await records.declare(homematicRecordKinds)
    const instances = buildHomematicInstances(records, {
      onChanged: () => this.reconcileIntegrations(),
      tester: this.buildConnectionTestProvider(),
    })
    this.instances = instances
    homematicFacades.setSysVarCatalogSink((integrationId, options) => {
      void this.storeSysVarCatalog(integrationId, options)
    })
    // The rows move BEFORE the instances provider registers (below): while it is registered the
    // hub answers from the record, not from the rows.
    this.declareRegistrySwitch({
      kind: homematicConnectionsEntryKind,
      initialBody: (name) => ({ name }),
    })

    this.clients = new HmClientRegistry(this.ctx.logger)
    this.clients.setOnConnected((integrationId) => {
      this.ctx.logger.info('Homematic: CCU connected', {
        meta: { integrationId },
      })
      this.setIntegrationDevicesOnline(integrationId, true)
      // Containers that restored while the CCU was unreachable left
      // `lastProbedAt === 0` (see HmContainerDevice.onProbe). Reprobe now that
      // the facade is populated so accessory children spawn/reconcile.
      void this.reprobeIntegrationContainers(integrationId)
    })
    this.clients.setOnDisconnected((integrationId) => {
      this.setIntegrationDevicesOnline(integrationId, false)
    })

    await this.reconcileIntegrations()
    this.subscribeIntegrationLifecycle()

    this.ctx.logger.info('Homematic: provider initialised', {
      meta: { integrationCount: this.clients.list().length },
    })

    return {
      providers: [
        ...regs,
        { capability: integrationInstancesCapability, provider: instances.toProvider() },
        {
          capability: deviceAdoptionCapability,
          provider: this.buildAdoptionProvider(),
        },
        {
          capability: deviceRemovalHookCapability,
          provider: this.buildRemovalHook(),
        },
        {
          capability: addonPagesSourceCapability,
          provider: this.buildPagesProvider(),
        },
        {
          capability: appSourceCapability,
          provider: this.buildAppsProvider(),
        },
        {
          capability: addonWidgetsSourceCapability,
          provider: this.buildWidgetsProvider(),
        },
      ],
      customActions: homematicActions,
      actionHandlers: {
        ...buildCcuOverviewHandlers(this.ccuActionDeps()),
        ...buildCcuDevicesHandlers(this.ccuActionDeps()),
        ...buildCcuFaultHandlers(this.ccuActionDeps()),
        ...buildCcuHeatingHandlers(this.ccuActionDeps()),
        ...buildCcuPairingHandlers(this.ccuActionDeps()),
        ...buildCcuConfigHandlers(this.ccuActionDeps()),
        ...buildButtonEventHandlers(this.ccuActionDeps()),
        ...buildCcuLinkHandlers(this.ccuActionDeps()),
        ...buildCcuProgramHandlers(this.ccuActionDeps()),
        ...buildCcuRenameHandlers(this.ccuActionDeps()),
        ...buildCcuInboxHandlers(this.ccuActionDeps()),
        ...buildCcuRoomHandlers(this.ccuActionDeps()),
        ...buildCcuDeviceStateHandlers(this.ccuActionDeps()),
        discoverCcu: async () => {
          const { candidates } = await this.ctx.api.deviceManager.discoverProvider.mutate({
            addonId: this.ctx.id,
          })
          const hosts = candidates.map((candidate) => ({
            host: String(candidate.prefilledConfig['host'] ?? ''),
            name: candidate.suggestedName,
            id: candidate.stableId.replace(/^homematic:/, ''),
          }))
          return {
            hosts,
            summary: homematicDiscoverySummary(hosts.length, hosts.length),
          }
        },
      },
    }
  }

  /** The CCU management page, mirroring the manifest `pages[]` entry. */
  private buildPagesProvider(): IAddonPageProvider {
    return { id: this.addonId, listPages: () => HOMEMATIC_PAGES }
  }

  /** The device page panel widget (`widget-catalog.ts`), mounted by `HmContainerDevice`. */
  private buildAppsProvider(): IAppSourceProvider {
    // `dist/` of the built addon sits one level under its package directory, like the plugin bundles.
    return {
      listApps: async () =>
        buildHomematicApps(readAppEntry(join(__dirname, '..'), 'dist/rn-app', PLUGIN_HOST_API)),
    }
  }

  private buildWidgetsProvider(): IAddonWidgetsSourceProvider {
    return { listWidgets: async () => homematicWidgets }
  }

  /** The child a new container stands for, from the live CCU descriptor. */
  private primaryChildPreference(integrationId: string, address: string): readonly string[] {
    const facade = homematicFacades.get(integrationId)
    if (facade === null) return []
    const device = facade.devices().find((candidate) => candidate.address === address)
    if (device === undefined) return []
    const custom = facade.customEntities().filter((entity) => entity.device === address)
    return hmPrimaryChildKeys(deriveHmEntitySpecs(device, custom))
  }

  /**
   * The persisted facts of the only actuator the device has on the live facade, so the first
   * register can declare the fold and the child is never built (planning#1445). Empty when
   * the facade is down or the device has no single actuator.
   */
  protected soleActuatorFacts(integrationId: string, address: string) {
    const facade = homematicFacades.get(integrationId)
    if (facade === null) return []
    const device = facade.devices().find((candidate) => candidate.address === address)
    if (device === undefined) return []
    const custom = facade.customEntities().filter((entity) => entity.device === address)
    const facts = hmActuatorFactsOf(deriveHmEntitySpecs(device, custom))
    return facts.length === 1 ? facts : []
  }

  /** The `device-removal-hook` provider: it carries a folded child's settings onto its container. */
  protected buildRemovalHook(): IDeviceRemovalHookProvider {
    return createHmRemovalHook({
      addonId: this.addonId,
      logger: this.ctx.logger,
      listRows: () =>
        this.ctx.api.deviceManager.listPersistedByAddon.query({ addonId: this.addonId }),
      readStore: (deviceId) => this.requireSettings().readDeviceStore(deviceId),
      writeStore: (deviceId, patch) => this.requireSettings().writeDeviceStore(deviceId, patch),
    })
  }

  private requireSettings(): NonNullable<AddonContext['settings']> {
    const settings = this.ctx.settings
    if (settings === undefined)
      throw new Error('provider-homematic: no settings store on this context')
    return settings
  }

  /** A connected session's facade, or null while the integration is down. */
  private connectedFacade(integrationId: string): ReturnType<CcuActionDeps['facade']> {
    const connected = this.clients
      ?.sessions()
      .some((session) => session.id === integrationId && session.status === 'connected')
    return connected === true ? homematicFacades.get(integrationId) : null
  }

  /** The adopted gateway device of an integration: a `DeviceType.Gateway` with the stable id `hm:<integration>:gateway`. */
  private gatewayDeviceId(integrationId: string): number | null {
    const reg = this.ctx.kernel.deviceRegistry
    if (!reg) return null
    const stableId = `hm:${integrationId}:gateway`
    const found = reg
      .getAllForAddon(this.addonId)
      .find((device) => device.type === DeviceType.Gateway && device.stableId === stableId)
    return found?.id ?? null
  }

  /** CCU address → Dominevo device id for containers adopted from one integration. */
  private async adoptedAddressSet(integrationId: string): Promise<ReadonlySet<string> | null> {
    const found = await this.adoptedContainers(integrationId)
    return found === null ? null : new Set(found.ids.keys())
  }

  private async adoptedCcuAddresses(integrationId: string): Promise<ReadonlyMap<string, number>> {
    const found = await this.adoptedContainers(integrationId)
    return found?.ids ?? new Map()
  }

  /** CCU address → Dominevo device name, for the same containers. */
  private async adoptedCcuNames(integrationId: string): Promise<ReadonlyMap<string, string>> {
    const found = await this.adoptedContainers(integrationId)
    return found?.names ?? new Map()
  }

  /** `null` is unanswered (the registry is not there, or a config would not load), never "nothing adopted". */
  private async adoptedContainers(integrationId: string): Promise<{
    readonly ids: ReadonlyMap<string, number>
    readonly names: ReadonlyMap<string, string>
  } | null> {
    const reg = this.ctx.kernel.deviceRegistry
    const devices = this.ctx.kernel.devices
    const ids = new Map<string, number>()
    const names = new Map<string, string>()
    if (!reg || !devices) return null
    for (const device of reg.getAllForAddon(this.addonId)) {
      if (device.parentDeviceId !== null) continue
      const config = await devices.loadConfig(device.id).catch((): null => null)
      if (config === null) return null
      if (config['integrationId'] !== integrationId) continue
      if (typeof config['hmEntityKey'] === 'string') continue
      const address = config['hmAddress']
      if (typeof address !== 'string' || address.length === 0) continue
      ids.set(address, device.id)
      names.set(address, device.name)
    }
    return { ids, names }
  }

  /** The CCU's WebUI origin (where its device pictures are), or null while its connection is unknown. */
  private ccuBaseUrl(integrationId: string): string | null {
    const connection = this.clients?.getConnection(integrationId) ?? null
    if (connection === null) return null
    return `${connection.tls ? 'https' : 'http'}://${connection.host}`
  }

  /** Device type pictures: cached under the data dir, served to the viewer on this addon's data plane. */
  private async serveDeviceImages(): Promise<void> {
    try {
      ccuImages.configure({ dir: join(this.ctx.dataDir, 'device-images'), logger: this.ctx.logger })
      const plane = this.ctx.dataPlane
      if (plane !== undefined) await ccuImages.serve(plane)
    } catch (err) {
      this.ctx.logger.warn('Homematic: device pictures are not available', {
        meta: { error: errMsg(err) },
      })
    }
  }

  /** What the CCU management actions reach: connected sessions only, never a half-started facade. */
  private ccuActionDeps(): CcuActionDeps {
    return {
      facade: (integrationId) => this.connectedFacade(integrationId),
      integrations: () => {
        const clients = this.clients
        if (clients === null) return []
        const connectedIds = new Set(
          clients
            .sessions()
            .filter((session) => session.status === 'connected')
            .map((session) => session.id),
        )
        return clients.list().map((integrationId) => ({
          integrationId,
          name: clients.getName(integrationId) ?? integrationId,
          connected: connectedIds.has(integrationId),
        }))
      },
      logger: this.ctx.logger,
      adoptedAddresses: (integrationId) => this.adoptedCcuAddresses(integrationId),
      adoptedNames: (integrationId) => this.adoptedCcuNames(integrationId),
      ccuChanged: (integrationId) => homematicFacades.emitSnapshot(integrationId),
      gatewayDeviceId: (integrationId) => this.gatewayDeviceId(integrationId),
      deviceImageRef: (integrationId, deviceType) =>
        ccuImages.refFor(this.addonId, deviceType, this.ccuBaseUrl(integrationId)),
      refreshGateway: (integrationId) => homematicFacades.refreshGateway(integrationId),
      gatewayFaults: (integrationId) => homematicFacades.gatewayFaults(integrationId),
    }
  }

  protected override async onShutdown(): Promise<void> {
    try {
      await this.clients?.shutdown()
    } catch (err) {
      this.ctx.logger.warn('Homematic: provider shutdown error', {
        meta: { error: errMsg(err) },
      })
    }
    this.clients = null
    this.integrationReconciler?.dispose()
    this.integrationReconciler = null
    homematicFacades.clear()
    await super.onShutdown()
  }

  private requireInstances(): RecordIntegrationInstances<HomematicConnectionBody> {
    if (!this.instances) throw new Error('Homematic provider not initialised')
    return this.instances
  }

  /**
   * Stable id, integration-scoped so two CCUs exposing the same device address
   * never collide: the CCU box `hm:<integration>:gateway`, a standalone entity
   * `hm:<integration>:entity:<address>#<key>`, a Container `hm:<integration>:<address>`.
   */
  protected override generateStableId(_type: DeviceType, config?: Record<string, unknown>): string {
    const integrationId = config?.['integrationId']
    if (typeof integrationId !== 'string' || integrationId.length === 0) {
      throw new Error('provider-homematic generateStableId: integrationId required')
    }
    const hmAddress = config?.['hmAddress'] ?? config?.['address']
    if (typeof hmAddress !== 'string' || hmAddress.length === 0) {
      return `hm:${integrationId}:gateway`
    }
    const entityKey = config?.['hmEntityKey']
    if (typeof entityKey === 'string' && entityKey.length > 0) {
      return `hm:${integrationId}:entity:${hmAddress}#${entityKey}`
    }
    return `hm:${integrationId}:${hmAddress}`
  }

  // ── discovery (LAN scan, pre-fills the integration form) ───────────────

  override async supportsManualCreation(): Promise<boolean> {
    return false
  }

  /** A CCU is found by the scan engine's http-probe; this addon classifies the hits. */
  override async supportsDiscovery(): Promise<boolean> {
    return true
  }

  override async getDiscoveryModes(): Promise<readonly DiscoveryMode[]> {
    return HOMEMATIC_DISCOVERY_MODES
  }

  override async classifyDiscoveryHits(input: {
    hits: readonly DiscoveryHit[]
    params?: Record<string, unknown>
  }): Promise<readonly DiscoveryCandidate[]> {
    const found = ccusFromHits(input.hits)
    const proposals = proposeHomematicCcus(found, await this.knownCcuHosts())
    this.ctx.logger.info('Homematic CCU discovery finished', {
      meta: { found: found.length, proposed: proposals.length },
    })
    return homematicDiscoveryCandidates(proposals)
  }

  override async adoptDiscoveredDevice(_input: {
    candidate: DiscoveryCandidate
  }): Promise<DeviceSummary> {
    throw new Error('A Homematic CCU is added from the integration form')
  }

  protected async onGetCreationSchema(_type: DeviceType): Promise<ConfigUISchema | null> {
    return null
  }

  protected async onCreateDevice(
    _type: DeviceType,
    _config: Record<string, unknown>,
  ): Promise<CreateDeviceSpec> {
    throw new Error('Homematic devices are adopted from the integration, not created manually')
  }

  private async knownCcuHosts(): Promise<readonly string[]> {
    try {
      const all = await this.ctx.api.integrations.list.query()
      return await knownCcuHostsOf({
        instances: this.requireInstances(),
        integrationIds: all.filter((i) => i.addonId === this.ctx.id).map((i) => i.id),
        onUnreadable: (integrationId, err) =>
          this.ctx.logger.warn('Homematic discovery: settings read failed', {
            tags: { integrationId },
            meta: { error: errMsg(err) },
          }),
      })
    } catch (err) {
      this.ctx.logger.warn('Homematic discovery: integration list failed', {
        meta: { error: errMsg(err) },
      })
      return []
    }
  }

  // ── restore ────────────────────────────────────────────────────────────

  /**
   * Homematic restore is two-shaped (mirrors the HA addon).
   *
   * The default `BaseDeviceProvider.onRestoreDevices` resolves a top-level row's
   * class strictly from `deviceClasses[type]`, which for Homematic only maps
   * `Container → HmContainerDevice`. A STANDALONE entity device (adopted via the
   * `entities` granularity) persists with an ENTITY device-type (Switch /
   * Sensor / EventEmitter / Update / …) NOT in that map — so the default pass
   * would skip it (warn + continue) and it would silently vanish on reboot.
   *
   * Partition the rows: standalone entity devices are re-instantiated here via
   * `kernel.devices.create(stableId, hmChildDeviceClass, {})` — the SAME create
   * primitive (and captured cap-re-derive rebuild factory) the `adopt('entities')`
   * path uses, so the dispatcher re-derives the concrete child class from the
   * persisted `config.capabilities`. Everything else (Container parents +
   * accessory children) is delegated to the default pass unchanged: container
   * accessory children carry a `parentDeviceId` and an entity device-type not in
   * `deviceClasses`, so the default Pass 2 cleanly skips them and the parent
   * Container's `getAccessoryChildren()` rebuilds them.
   */
  /**
   * A container folded into its only actuator is stored with the actuator's type, which is no
   * key of {@link deviceClasses}: the default lookup would skip it and the device would vanish
   * at the next boot. The container's stable-id shape names it (planning#1445); the gateway,
   * a standalone entity and an accessory child have other shapes and keep their own paths.
   */
  protected override deviceClassForRow(
    row: DeviceClassRow,
  ): DeviceConstructor<IDevice> | undefined {
    if (isHmContainerStableId(row.stableId)) return HmContainerDevice
    return super.deviceClassForRow(row)
  }

  protected override async onRestoreDevices(savedDevices: readonly SavedDevice[]): Promise<void> {
    const standalone: SavedDevice[] = []
    const rest: SavedDevice[] = []
    for (const saved of savedDevices) {
      if (isStandaloneEntitySaved(saved)) standalone.push(saved)
      else rest.push(saved)
    }

    // Under the bounded restore retry (D347): a build refused on a
    // runtime-state load that did not answer (D677) is retried, not lost
    // until a restart.
    await this.restoreWithBoundedRetry(standalone, async (saved) => {
      await this.ctx.kernel.devices.create(saved.stableId, hmChildDeviceClass, {})
    })

    await super.onRestoreDevices(rest)
  }

  // ── integration reconcile ──────────────────────────────────────────────

  /**
   * Mirror the enabled integrations of this addon into live CCU sessions: open
   * or update one for each (an unchanged connection is left alone), close the
   * ones whose integration is gone or disabled and cascade-remove their adopted
   * devices. Idempotent; runs on boot and on every integration lifecycle event.
   * Guarded: a failing read warns and returns, `onInitialize` must not fail.
   */
  private reconciler(): HomematicReconciler {
    this.integrationReconciler ??= new HomematicReconciler({
      addonId: this.ctx.id,
      logger: this.ctx.logger,
      clients: {
        list: () => this.requireClients().list(),
        remove: async (id) => {
          await this.requireClients().remove(id)
        },
      },
      listIntegrations: () => this.ctx.api.integrations.list.query(),
      applySettings: async (integration) => {
        const { connection, secretsLocked } = await readCcuConnection(
          this.requireInstances(),
          integration.id,
        )
        // A locked keychain makes the WebUI password unknown, not empty (D49): leave the session as it is.
        if (secretsLocked || !connection) return false
        await this.requireClients().upsert(integration.id, integration.name, connection)
        homematicFacades.setSysVarPicks(
          integration.id,
          await readCcuSysVarPicks(this.requireInstances(), integration.id),
        )
        return true
      },
      removeDevices: (integrationId) => this.cascadeRemoveDevicesForIntegration(integrationId),
      ownerIntegrationIds: () => this.ownerIntegrationIds(),
    })
    return this.integrationReconciler
  }

  /** Integrations whose catalog write is in flight: a second offer waits for the next read. */
  private readonly catalogWrites = new Set<string>()

  /**
   * Keep the entries the system-variable picker offers on the integration's record.
   * Written only when it differs from what is stored, so the write that follows a
   * change settles after one round. An empty read is never stored: an empty list
   * could be a failed or partial read, and replacing the catalog with it would
   * empty the picker and hide the picks already made (D49: it changes nothing).
   */
  private async storeSysVarCatalog(
    integrationId: string,
    options: readonly SysVarOption[],
  ): Promise<void> {
    const records = this.ctx.records
    if (records === undefined || options.length === 0 || this.catalogWrites.has(integrationId))
      return
    this.catalogWrites.add(integrationId)
    try {
      const stored = await readCcuSysVarCatalog(this.requireInstances(), integrationId)
      if (JSON.stringify(stored) === JSON.stringify(options)) return
      await records
        .kind(homematicConnectionsEntryKind)
        .patch(integrationId, { systemVariableCatalog: [...options] })
    } catch (err: unknown) {
      this.ctx.logger.warn('Homematic: system variable names could not be stored', {
        tags: { integrationId },
        meta: { error: errMsg(err) },
      })
    } finally {
      this.catalogWrites.delete(integrationId)
    }
  }

  /** Upsert one client per enabled integration; never removes a device (D49). */
  private async reconcileIntegrations(): Promise<void> {
    await this.reconciler().reconcile()
  }

  /** Lifecycle events: only an explicit Deleted/Disabled naming an integration removes devices. */
  private subscribeIntegrationLifecycle(): void {
    const on =
      (kind: IntegrationLifecycleKind) =>
      (event: SystemEvent): void => {
        const addonId = event.data['addonId']
        if (typeof addonId === 'string' && addonId !== this.ctx.id) return
        const integrationId = event.data['integrationId']
        void this.reconciler().onLifecycle(
          kind,
          typeof integrationId === 'string' ? integrationId : null,
        )
      }
    this.requireInstances().onSwitched((id, enabled) => {
      void this.reconciler().onLifecycle(enabled ? 'enabled' : 'disabled', id)
    })
    this.ctx.eventBus.subscribe({ category: EventCategory.IntegrationDeleted }, on('deleted'))
  }

  /** The integrations that own devices here, for the orphan sweep. */
  private async ownerIntegrationIds(): Promise<readonly string[]> {
    const reg = this.ctx.kernel.deviceRegistry
    const devices = this.ctx.kernel.devices
    if (!reg || !devices) return []
    return await collectOwnerIntegrationIds({
      reg,
      devices,
      addonId: this.addonId,
      ownerOf: (cfg) => {
        const owner = cfg['integrationId']
        return cfg['system'] === 'homematic' && typeof owner === 'string' ? owner : null
      },
    })
  }

  private async cascadeRemoveDevicesForIntegration(integrationId: string): Promise<number> {
    const reg = this.ctx.kernel.deviceRegistry
    const devices = this.ctx.kernel.devices
    if (!reg || !devices) return 0
    return await cascadeRemoveDevicesForIntegration({
      reg,
      devices,
      addonId: this.addonId,
      integrationId,
      logger: this.ctx.logger,
    })
  }

  private buildConnectionTestProvider(): IConnectionProbe {
    return buildHomematicConnectionTestProvider({ logger: this.ctx.logger })
  }

  // ── device-adoption cap provider ───────────────────────────────────────

  /**
   * Create the Container parent of one adopted CCU device, with the facts of its only actuator
   * stamped into the config when the live facade shows exactly one (planning#1445).
   */
  protected async adoptContainerDevice(input: {
    readonly hmAddress: string
    readonly integrationId: string
    readonly name: string
  }): Promise<{ deviceId: number; accessoryDeviceIds: number[] }> {
    const { hmAddress, integrationId, name } = input
    const devices = this.ctx.kernel.devices
    if (!devices) {
      throw new Error('homematic adopt: kernel.devices unavailable')
    }
    // Adoption ALWAYS creates a Container parent; the inferred `type` is for
    // the candidate icon only. Stamp both `address` (read by HmContainerDevice)
    // and `hmAddress` (the adopted-state scan + cascade key).
    const actuators = this.soleActuatorFacts(integrationId, hmAddress)
    const config = {
      address: hmAddress,
      hmAddress,
      system: 'homematic',
      integrationId,
      name,
      ...(actuators.length > 0 ? { actuators } : {}),
    }
    const stableId = this.generateStableId(DeviceType.Container, config)
    const primaryChildPreference = this.primaryChildPreference(integrationId, hmAddress)
    const device = await devices.create(stableId, HmContainerDevice, config, null, {
      type: DeviceType.Container,
      name,
      integrationId,
      ...(primaryChildPreference.length > 0 ? { primaryChildPreference } : {}),
    })
    const children = await devices.getChildren(device.id)
    return {
      deviceId: device.id,
      accessoryDeviceIds: children.map((c) => c.id),
    }
  }

  /**
   * Build the `device-adoption` cap provider. The operator picks the CCU box
   * and which enumerated CCU devices to adopt; nothing is auto-created.
   * `adoptDevice` creates a {@link DeviceType.Container} parent whose
   * `getAccessoryChildren()` auto-spawns one accessory child per functional
   * entity, then fetches them to return their real ids. `integrationId` is
   * stamped into config (our own offline filter + cascade) and into meta (so the
   * core `removeByIntegration` cascade fires on integration delete).
   */
  private buildAdoptionProvider(): IDeviceAdoptionProvider {
    return buildHmAdoptionProvider({
      registry: this.requireClients(),
      logger: this.ctx.logger,
      isOnline: (integrationId) =>
        homematicFacades.getSession(integrationId)?.getInfo().status === 'connected',
      listAdopted: async () => {
        const reg = this.ctx.kernel.deviceRegistry
        const devices = this.ctx.kernel.devices
        if (!reg || !devices) return []
        const out: { id: number; config: Record<string, unknown> }[] = []
        for (const d of reg.getAllForAddon(this.addonId)) {
          // Only top-level (parent) devices: children, if any, cascade.
          if (d.parentDeviceId !== null) continue
          const config = await devices.loadConfig(d.id).catch((): Record<string, unknown> => ({}))
          out.push({ id: d.id, config })
        }
        return out
      },
      adoptGateway: async ({ integrationId, nativeId, name }) => {
        const devices = this.ctx.kernel.devices
        if (!devices) throw new Error('homematic adopt: kernel.devices unavailable')
        const config = {
          integrationId,
          system: 'homematic' as const,
          nativeId,
        }
        const stableId = this.generateStableId(DeviceType.Gateway, config)
        const device = await devices.create(stableId, HomematicGatewayDevice, config, null, {
          type: DeviceType.Gateway,
          name,
          integrationId,
        })
        return { deviceId: device.id }
      },
      adoptDevice: (input) => this.adoptContainerDevice(input),
      adoptStandaloneEntity: async ({ deviceType, role, name, integrationId, config }) => {
        const devices = this.ctx.kernel.devices
        if (!devices) {
          throw new Error('homematic adopt entity: kernel.devices unavailable')
        }
        // The class is the cap-re-derive dispatcher (`hmChildDeviceClass`), which
        // reads `config.capabilities` to pick the concrete child class on create
        // and on every captured rebuild.
        const stableId = this.generateStableId(deviceType, config)
        const meta = {
          type: deviceType,
          name,
          integrationId,
          ...(role !== null ? { role } : {}),
        }
        const device = await devices.create(stableId, hmChildDeviceClass, config, null, meta)
        return { deviceId: device.id }
      },
      removeDevice: async (id) => {
        await this.ctx.kernel.devices?.remove(id)
      },
      findDeviceConfig: async (id) => {
        const devices = this.ctx.kernel.devices
        if (!devices) return null
        return devices.loadConfig(id).catch((): null => null)
      },
      listLocations: async () => this.ctx.api.deviceManager.listLocations.query(),
      assignLocation: async (deviceId, externalLocation, knownLocations) =>
        this.assignImportedLocation(deviceId, externalLocation, knownLocations),
    })
  }

  /**
   * Best-effort: resolve an imported CCU room to a Dominevo location and assign
   * it to a freshly-adopted device. Reuses an existing Dominevo location via
   * fuzzy match (`bestLocationMatch`), otherwise creates a new label.
   *
   * Takes the known-locations list and returns the possibly-extended list so
   * the caller can thread it across candidates in one adopt call (a label
   * created here is reused — never created twice in the same call).
   *
   * A location failure NEVER fails the adopt — any error is logged and the
   * unchanged known-locations list is returned.
   */
  private async assignImportedLocation(
    deviceId: number,
    externalLocation: string,
    knownLocations: readonly string[],
  ): Promise<readonly string[]> {
    try {
      const match = bestLocationMatch(externalLocation, knownLocations)
      const name = match ?? externalLocation
      let locations = knownLocations
      if (match === null) {
        await this.ctx.api.deviceManager.addLocation.mutate({ name })
        locations = [...knownLocations, name]
      }
      await this.ctx.api.deviceManager.setLocation.mutate({
        deviceId,
        location: name,
      })
      return locations
    } catch (err) {
      this.ctx.logger.warn('homematic adopt: location import failed (non-fatal)', {
        meta: { deviceId, externalLocation, error: errMsg(err) },
      })
      return knownLocations
    }
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  /**
   * Set every adopted Homematic device of `integrationId` to the requested
   * online state and log a summary when any devices actually transitioned.
   * No-ops when `deviceRegistry` is not yet available.
   */
  private setIntegrationDevicesOnline(integrationId: string, online: boolean): void {
    const reg = this.ctx.kernel.deviceRegistry
    if (!reg) return
    const devices: ReadonlyArray<OfflineTarget> = reg.getAllForAddon(this.addonId)
    const n = setIntegrationDevicesOnline(devices, integrationId, online)
    if (n > 0) {
      this.ctx.logger.info('Homematic: integration devices ' + (online ? 'online' : 'offline'), {
        meta: { integrationId, count: n },
      })
    }
  }

  /**
   * Reprobe every adopted {@link HmContainerDevice} for `integrationId` so the
   * kernel re-runs accessory reconcile against the live facade. Best-effort:
   * one container's failure must not block the rest (same discipline as HA's
   * post-connect reconcile).
   */
  private async reprobeIntegrationContainers(integrationId: string): Promise<void> {
    const reg = this.ctx.kernel.deviceRegistry
    if (!reg) return
    const containers = reg
      .getAllForAddon(this.addonId)
      .filter(
        (d): d is HmContainerDevice =>
          d instanceof HmContainerDevice && d.config.get('integrationId') === integrationId,
      )
    for (const container of containers) {
      try {
        await container.reprobe()
      } catch (err: unknown) {
        this.ctx.logger.warn('Homematic: container reprobe failed', {
          tags: { deviceId: container.id },
          meta: { integrationId, error: errMsg(err) },
        })
      }
    }
  }

  private requireClients(): HmClientRegistry {
    if (!this.clients) throw new Error('Homematic provider not initialised')
    return this.clients
  }
}
