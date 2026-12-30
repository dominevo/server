import { execFile } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  appSourceCapability,
  BaseDeviceProvider,
  deviceAdoptionCapability,
  DeviceType,
  errMsg,
  EventCategory,
  type AddonInitResult,
  integrationInstancesCapability,
  type ConfigUISchema,
  type ConfigUISchemaWithValues,
  type CreateDeviceOrigin,
  type CreateDeviceSpec,
  type DeviceClassRow,
  type DeviceConstructor,
  type DeviceSummary,
  type DiscoveryCandidate,
  type DiscoveryHit,
  type DiscoveryMode,
  type IDevice,
  type IDeviceAdoptionProvider,
  type SystemEvent,
} from '@dominevo/types'
import {
  buildBoardCreationSchema,
  espBoardCreationSchema,
  type EspAddonConfig,
  type EspBoardCreation,
} from './config.js'
import { intakeBoard } from './esphome-board-intake.js'
import { resolveMdnsHost } from './esphome-mdns.js'
import { EspBrokerRegistry } from './esphome-registry.js'
import { buildEspAdoptionProvider } from './esphome-adoption-provider.js'
import {
  cascadeRemoveDevicesForBroker,
  setBrokerDevicesOnline,
  type OfflineTarget,
} from './esphome-broker-devices.js'
import { clientLinkFactory } from './esphome-client-link.js'
import { boardCandidates, ESPHOME_DISCOVERY_MODES } from './esphome-discovery.js'
import { EspIntegrationBoards, type AddBoardInput } from './esphome-integration-boards.js'
import {
  buildEspBoardsStore,
  buildEspInstances,
  espConnectionsEntryKind,
} from './esphome-instances.js'
import { EspContainerDevice } from './devices/esp-container-device.js'
import { EspServiceRunner } from './esphome-services.js'
import { espIrOverrides, loadIrOverrides } from './esphome-ir-overrides.js'
import { espServiceActions } from './custom-actions.js'
import {
  importBoardKeys,
  lookupBoardKey,
  summarizeImport,
  type KeySourceClient,
} from './esphome-key-import.js'
import { EspKeyRotation } from './esphome-key-rotation.js'
import { createEsphomeBuilderAppSource } from './builder-app-source.js'
import { BUILDER_DATA_PLANE_PREFIX, buildBuilderEnv } from './builder/builder-args.js'
import { ensureBuilderEnv } from './builder/builder-env.js'
import { spawnBuilderChild, waitForSocket } from './builder/builder-process.js'
import { createBuilderProxy } from './builder/builder-proxy.js'
import {
  BUILDER_SETTINGS_CAP,
  espBuilderSettingsSchema,
  type EspBuilderSettings,
} from './builder/builder-settings.js'
import { BuilderSupervisor } from './builder/builder-supervisor.js'
import type { EspServiceArgValue, EspServiceInfo } from './esphome-link.js'

export { espServiceActions as customActions } from './custom-actions.js'

const DEFAULTS: EspAddonConfig = {}

/** The shape `generateStableId` gives a board. */
const BOARD_STABLE_ID = /^esp:[^:]+:board$/

const execFileAsync = promisify(execFile)

/** The builder's settings form (D1134); the keys are those of `espBuilderSettingsSchema`. */
const BUILDER_CLUSTER_SCHEMA: ConfigUISchema = {
  sections: [
    {
      id: 'builder',
      title: 'ESPHome Builder',
      titleKey: 'provider-esphome:eSPHomeProviderAddon.clusterSettings.s_builder.title',
      fields: [
        {
          type: 'text',
          key: 'builderVersion',
          label: 'Builder version',
          labelKey:
            'provider-esphome:eSPHomeProviderAddon.clusterSettings.s_builder.builderVersion.label',
          description:
            'The ESPHome Device Builder release to run. A version that is not installed yet is installed beside the others the first time the builder starts; nothing is upgraded on its own.',
          descriptionKey:
            'provider-esphome:eSPHomeProviderAddon.clusterSettings.s_builder.builderVersion.description',
        },
        {
          type: 'number',
          key: 'builderIdleMinutes',
          label: 'Stop after idle (minutes)',
          labelKey:
            'provider-esphome:eSPHomeProviderAddon.clusterSettings.s_builder.builderIdleMinutes.label',
          description:
            'The builder stops when nobody has used it for this long. It never stops while a compile, upload or log view is open.',
          descriptionKey:
            'provider-esphome:eSPHomeProviderAddon.clusterSettings.s_builder.builderIdleMinutes.description',
        },
        {
          type: 'password',
          key: 'builderSecrets',
          label: 'secrets.yaml',
          labelKey:
            'provider-esphome:eSPHomeProviderAddon.clusterSettings.s_builder.builderSecrets.label',
          description:
            'The content of secrets.yaml (Wi-Fi names and passwords, keys). It lives in the keychain and is written to a private file only while the builder runs.',
          descriptionKey:
            'provider-esphome:eSPHomeProviderAddon.clusterSettings.s_builder.builderSecrets.description',
        },
      ],
    },
  ],
}

/**
 * The ids of the migrations this addon used to ship (planning#916). Their applied ledger rows stay
 * in the database; declaring the ids keeps the engine from reading those rows as a newer database.
 */
const RETIRED_MIGRATION_IDS: readonly string[] = [
  'provider-esphome/2026-11-05-integration-rows-to-record',
]

/**
 * ESPHome device-provider addon. An integration holds a list of boards and the
 * registry keeps one live native-API session per board; `device-adoption` turns
 * each connected board into its own container with one child per entity, and the
 * LAN scan proposes boards that announce themselves.
 */
/** The `deviceId` tag of a log line about a board, once its container exists. */
interface DeviceLogTags {
  readonly tags?: { readonly deviceId: number }
}

export class ESPHomeProviderAddon extends BaseDeviceProvider<EspAddonConfig> {
  protected readonly addonId = 'provider-esphome'
  protected readonly providerName = 'ESPHome'
  protected readonly deviceClasses: Partial<Record<DeviceType, DeviceConstructor<IDevice>>> = {
    [DeviceType.Container]: EspContainerDevice,
  }

  /**
   * A board that became one of its controls is stored with that control's type, which is no key of
   * {@link deviceClasses}: the default lookup would skip the row and the device would be gone at the
   * next boot. Its stable id names it (planning#1462); a child has a suffix after `:board`.
   */
  protected override deviceClassForRow(
    row: DeviceClassRow,
  ): DeviceConstructor<IDevice> | undefined {
    if (BOARD_STABLE_ID.test(row.stableId)) return EspContainerDevice
    return super.deviceClassForRow(row)
  }

  private registry: EspBrokerRegistry | null = null
  private services: EspServiceRunner | null = null
  private integrationBoards: EspIntegrationBoards | null = null
  private keyRotation: EspKeyRotation | null = null
  private builder: BuilderSupervisor | null = null
  private builderPlane: { dispose(): Promise<void> } | null = null

  constructor() {
    super({ ...DEFAULTS })
  }

  protected override async onInitialize(): Promise<AddonInitResult<typeof espServiceActions>> {
    this.declareRetiredMigrations(RETIRED_MIGRATION_IDS)
    const regs = this.providerRegistrationsFromSuper(await super.onInitialize())

    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('provider-esphome: ctx.records is required (hub-only addon)')
    }
    await records.declare({ connections: espConnectionsEntryKind })
    const instances = buildEspInstances(records, {
      onChanged: () => this.requireBoards().reconcile(),
    })
    this.declareRegistrySwitch({
      kind: espConnectionsEntryKind,
      initialBody: (name) => ({ name }),
    })
    await this.loadAllIrOverrides()

    this.registry = new EspBrokerRegistry({
      factory: clientLinkFactory,
      logger: this.ctx.logger,
      onConnected: (brokerId) => {
        this.keyRotation?.onConnected(brokerId)
        this.setBrokerDevicesOnline(brokerId, true)
        this.notifyBoardConnected(brokerId)
      },
      onDisconnected: (brokerId) => this.setBrokerDevicesOnline(brokerId, false),
      deviceIdFor: (brokerId) => this.containersFor(brokerId)[0]?.id,
      onAddressLearned: (brokerId, address) => {
        this.integrationBoards?.learnAddress(brokerId, address).catch((err: unknown) => {
          this.ctx.logger.warn('esphome: saving the learned board address failed', {
            ...this.deviceTags(brokerId),
            meta: { brokerId, error: errMsg(err) },
          })
        })
      },
      onPermanentFailure: (brokerId, reason) => {
        void this.keyRotation?.onPermanentFailure(brokerId, reason)
      },
    })
    const registry = this.registry
    this.integrationBoards = new EspIntegrationBoards({
      addonId: this.ctx.id,
      api: {
        listIntegrations: async () => {
          const all = await this.ctx.api.integrations.list.query()
          return all.map((i) => ({
            id: i.id,
            addonId: i.addonId,
            enabled: i.enabled,
          }))
        },
      },
      sessions: registry,
      store: buildEspBoardsStore(records, instances),
      cascadeRemoveDevices: (boardId) => this.cascadeRemoveDevicesForBroker(boardId),
      logger: this.ctx.logger,
    })
    this.keyRotation = new EspKeyRotation({
      boards: this.integrationBoards,
      keySources: () => this.keySources(),
      logger: this.ctx.logger.child('key-rotation'),
      deviceIdFor: (boardId) => this.containersFor(boardId)[0]?.id,
    })
    // Does not wait for any board to answer: an unreachable board must not hold
    // the addon's boot, and it retries on its own bounded schedule.
    await this.settleBoards()
    this.subscribeIntegrationLifecycle()

    this.ctx.logger.info('ESPHome: provider initialised', {
      meta: { boardCount: this.requireBoards().boards().length },
    })

    await this.serveBuilder()

    this.services = new EspServiceRunner({
      getLink: (brokerId) => registry.getLink(brokerId),
      logger: this.ctx.logger,
    })

    return {
      providers: [
        ...regs,
        {
          capability: deviceAdoptionCapability,
          provider: this.buildAdoptionProvider(),
        },
        {
          capability: integrationInstancesCapability,
          provider: instances.toProvider(),
        },
        {
          capability: appSourceCapability,
          provider: createEsphomeBuilderAppSource(),
        },
      ],
      customActions: espServiceActions,
      actionHandlers: {
        importBoardKeys: async (input) => {
          const results = await importBoardKeys({
            boards: this.requireBoards(),
            keySources: this.keySources(),
            logger: this.ctx.logger.child('key-import'),
            ...(input.integrationId !== undefined ? { integrationId: input.integrationId } : {}),
          })
          return { results, summary: summarizeImport(results) }
        },
        listServices: async (input) => this.listServices(input.brokerId),
        executeService: async (input) => {
          await this.executeService(input.brokerId, input.name, input.args)
          return { ok: true }
        },
      },
    }
  }

  protected override scopedSettingsCapabilities(): readonly string[] {
    return ['device-provider']
  }

  protected override async clusterSettingsSchema(cap: string): Promise<ConfigUISchema | null> {
    return cap === 'device-provider' ? BUILDER_CLUSTER_SCHEMA : null
  }

  private builderSettings() {
    return this.clusterSettings(BUILDER_SETTINGS_CAP, espBuilderSettingsSchema)
  }

  /**
   * Serve the ESPHome Device Builder through this addon's data plane (D1134, D1133). The child is
   * not started here: the first request starts it, and it stops again when nobody uses it.
   */
  private async serveBuilder(): Promise<void> {
    const dataPlane = this.ctx.dataPlane
    if (dataPlane === undefined) {
      this.ctx.logger.warn('ESPHome Builder: no data plane, the builder app is unavailable')
      return
    }
    const root = join(this.ctx.dataDir, 'builder')
    const configDir = join(root, 'config')
    const settings = this.builderSettings()
    const supervisor = new BuilderSupervisor({
      configDir,
      runDir: join(root, 'run'),
      settings: async () => {
        const s: EspBuilderSettings = await settings.get()
        return {
          version: s.builderVersion,
          idleMs: s.builderIdleMinutes * 60_000,
        }
      },
      ensureEnv: (version) =>
        ensureBuilderEnv(
          {
            envsDir: join(root, 'envs'),
            ensurePython: () => this.ctx.deps.ensurePython(),
            run: async (cmd, args) => {
              await execFileAsync(cmd, [...args], {
                maxBuffer: 16 * 1024 * 1024,
              })
            },
            exists: existsSync,
            remove: (path) => rmSync(path, { recursive: true, force: true }),
          },
          version,
        ),
      secrets: {
        read: async () => (await settings.get()).builderSecrets,
        write: (content) => settings.patch({ builderSecrets: content }),
      },
      spawn: (cmd, args) =>
        spawnBuilderChild(cmd, args, {
          cwd: configDir,
          env: buildBuilderEnv(process.env, {
            binDir: dirname(cmd),
            platformioDir: join(root, 'platformio'),
          }),
        }),
      waitReady: (socketPath, signal) => waitForSocket(socketPath, signal),
      logger: this.ctx.logger.child('builder'),
    })
    supervisor.sweepLeftovers()
    const proxy = createBuilderProxy({
      ensureRunning: () => supervisor.ensureRunning(),
      begin: (kind) => supervisor.begin(kind),
      logger: this.ctx.logger.child('builder'),
    })
    this.builder = supervisor
    this.builderPlane = await dataPlane.serve({
      prefix: BUILDER_DATA_PLANE_PREFIX,
      access: 'admin',
      frameable: true,
      handler: proxy.handler,
      websocket: true,
      upgrade: proxy.upgrade,
    })
  }

  /** The key sources the integration can read a board's encryption key from. */
  private keySources(): KeySourceClient {
    return {
      listSources: () => this.ctx.api.boardKeySource.listSources.query(),
      listBoards: (i) => this.ctx.api.boardKeySource.listBoards.query(i),
      getBoardKey: (i) => this.ctx.api.boardKeySource.getBoardKey.query(i),
    }
  }

  /** The user-defined services a connected board exposes. Throws {@link EspServiceError} when it is not connected. */
  listServices(boardId: string): readonly EspServiceInfo[] {
    return this.requireServices().listServices(boardId)
  }

  /** Run a board's service; `deviceId` tags the log line when a device asks. */
  executeService(
    boardId: string,
    name: string,
    args: Readonly<Record<string, EspServiceArgValue>>,
    deviceId?: number,
  ): Promise<void> {
    return this.requireServices().executeService(boardId, name, args, deviceId)
  }

  private requireServices(): EspServiceRunner {
    if (!this.services) throw new Error('ESPHome provider not initialised')
    return this.services
  }

  protected override async onShutdown(): Promise<void> {
    try {
      await this.builderPlane?.dispose()
      await this.builder?.shutdown()
    } catch (err: unknown) {
      this.ctx.logger.warn('ESPHome: builder shutdown error', {
        meta: { error: errMsg(err) },
      })
    }
    this.builderPlane = null
    this.builder = null
    try {
      await this.registry?.shutdown()
    } catch (err: unknown) {
      this.ctx.logger.warn('ESPHome: provider shutdown error', {
        meta: { error: errMsg(err) },
      })
    }
    this.registry = null
    this.keyRotation = null
    await super.onShutdown()
  }

  /** Board-scoped, so two boards can never collide on one id. */
  protected override generateStableId(_type: DeviceType, config?: Record<string, unknown>): string {
    const brokerId = String(config?.['brokerId'] ?? 'unknown')
    return `esp:${brokerId}:board`
  }

  // ── per-board transmitter override (device settings store) ──────────────

  protected override deviceSettingsSchema(): ConfigUISchema | null {
    return this.schema({
      sections: [
        {
          id: 'esp-ir',
          title: 'Infrared / RF transmitters',
          titleKey: 'provider-esphome:eSPHomeProviderAddon.deviceSettings.s_esp-ir.title',
          columns: 1,
          fields: [
            {
              type: 'tags' as const,
              key: 'irServices',
              label: 'Transmitter services',
              labelKey:
                'provider-esphome:eSPHomeProviderAddon.deviceSettings.s_esp-ir.irServices.label',
              description:
                'API services of this board that become transmitters. Leave unset for automatic ' +
                '(every service whose only argument is an int[]). Write a name, or name:rf for a ' +
                'radio transmitter. Setting the list empty removes every transmitter.',
              descriptionKey:
                'provider-esphome:eSPHomeProviderAddon.deviceSettings.s_esp-ir.irServices.description',
            },
          ],
        },
      ],
    })
  }

  /** Only a board container has a transmitter list; its children and other devices show nothing. */
  override async getDeviceSettings(deviceId: number): Promise<ConfigUISchemaWithValues> {
    if (this.containerById(deviceId) === undefined) return { sections: [] }
    return super.getDeviceSettings(deviceId)
  }

  override async updateDeviceSettings(
    deviceId: number,
    patch: Record<string, unknown>,
  ): Promise<void> {
    await super.updateDeviceSettings(deviceId, patch)
    const container = this.containerById(deviceId)
    if (container === undefined) return
    await this.loadIrOverridesFor([deviceId])
    await container.reconcileBoard()
  }

  private containerById(deviceId: number): EspContainerDevice | undefined {
    return this.ctx.kernel.deviceRegistry
      ?.getAllForAddon(this.addonId)
      .find((d): d is EspContainerDevice => d instanceof EspContainerDevice && d.id === deviceId)
  }

  private async loadAllIrOverrides(): Promise<void> {
    const settings = this.ctx.settings
    if (settings === undefined) return
    await this.loadIrOverridesFor(await settings.listDeviceStoreIds())
  }

  private async loadIrOverridesFor(deviceIds: readonly number[]): Promise<void> {
    const settings = this.ctx.settings
    if (settings === undefined) return
    await loadIrOverrides({
      deviceIds,
      overrides: espIrOverrides,
      logger: this.ctx.logger,
      readStores: (ids) => settings.readDeviceStoreBatch(ids),
    })
  }

  // ── LAN scan ────────────────────────────────────────────────────────────

  override async supportsDiscovery(): Promise<boolean> {
    return true
  }

  override async getDiscoveryModes(): Promise<readonly DiscoveryMode[]> {
    return ESPHOME_DISCOVERY_MODES
  }

  /** Every unconfigured board is pickable: several picked are added to one integration. */
  override async classifyDiscoveryHits(input: {
    hits: readonly DiscoveryHit[]
    params?: Record<string, unknown>
  }): Promise<readonly DiscoveryCandidate[]> {
    const known = this.requireBoards()
      .boards()
      .flatMap((b) => [b.connection.host, b.connection.mdnsName ?? ''])
    return boardCandidates(input.hits, known)
  }

  /**
   * Add a board found on the network to the integration the operator adopts into
   * and adopt it as its own container. A board that announced encryption needs its
   * key: the operator's, else the one the key sources hold, else a refusal that says
   * where to find it.
   */
  override async adoptDiscoveredDevice(input: {
    candidate: DiscoveryCandidate
    integrationId?: string
  }): Promise<DeviceSummary> {
    const { candidate } = input
    const board = this.boardFromConfig(candidate.prefilledConfig, candidate.suggestedName)
    const taken = await this.takeBoard(
      input.integrationId ?? candidate.integrationId,
      board,
      candidate.needsParams?.includes('encryptionKey') === true,
    )
    const created = await this.adoptBoardContainer({
      brokerId: taken.board.id,
      integrationId: taken.integrationId,
      name: taken.board.name,
      boardName: taken.board.name,
    })
    const device = this.ctx.kernel.deviceRegistry
      ?.getAllForAddon(this.addonId)
      .find((d) => d.id === created.deviceId)
    if (device === undefined) {
      throw new Error(`ESPHome board ${taken.board.id}: device not registered`)
    }
    return this.toSummary(device)
  }

  private boardFromConfig(
    config: Record<string, unknown> | undefined,
    fallbackName: string,
  ): EspBoardCreation {
    const parsed = espBoardCreationSchema.safeParse({
      ...config,
      name:
        typeof config?.['name'] === 'string' && config['name'] !== ''
          ? config['name']
          : fallbackName,
    })
    if (!parsed.success) throw new Error('ESPHome board needs a host')
    return parsed.data
  }

  private takeBoard(integrationId: unknown, board: EspBoardCreation, keyRequired: boolean) {
    return intakeBoard(
      {
        resolveIntegration: (named) => this.targetIntegration(named),
        lookupKey: (b) => lookupBoardKey(this.keySources(), b),
        resolveHost: (hostname) => resolveMdnsHost(hostname),
        addBoard: (id, input) => this.addBoardToIntegration(id, input),
      },
      { integrationId, board, keyRequired },
    )
  }

  /**
   * Add a board to an ESPHome integration. Only the new board connects; the
   * integration's saved list is the single record of it. Idempotent on host and
   * port. The network scan calls this for every board the operator picks.
   */
  addBoardToIntegration(
    integrationId: string,
    input: AddBoardInput,
  ): Promise<{ readonly id: string; readonly name: string }> {
    return this.requireBoards().addBoard(integrationId, input)
  }

  /** Remove a board from its integration: it disconnects and its devices go. */
  removeBoardFromIntegration(integrationId: string, boardId: string): Promise<void> {
    return this.requireBoards().removeBoard(integrationId, boardId)
  }

  private async targetIntegration(named: unknown): Promise<string> {
    const mine = (await this.ctx.api.integrations.list.query()).filter(
      (i) => i.addonId === this.ctx.id,
    )
    if (typeof named === 'string') {
      if (mine.some((i) => i.id === named)) return named
      throw new Error(`'${named}' is not an ESPHome integration`)
    }
    const only = mine.length === 1 ? mine[0] : undefined
    if (only === undefined) {
      throw new Error(
        mine.length === 0
          ? 'Create an ESPHome integration first'
          : 'More than one ESPHome integration: name the one to add the board to',
      )
    }
    return only.id
  }

  // ── caps ────────────────────────────────────────────────────────────────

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

  /** Create the container device of a board, with its entity children. */
  private async adoptBoardContainer(input: {
    readonly brokerId: string
    readonly integrationId: string
    readonly name: string
    readonly boardName: string
  }): Promise<{
    readonly deviceId: number
    readonly accessoryDeviceIds: readonly number[]
  }> {
    const devices = this.ctx.kernel.devices
    if (!devices) throw new Error('esphome adopt: kernel.devices unavailable')
    const { brokerId, integrationId, name, boardName } = input
    const config = { brokerId, system: 'esphome', integrationId, boardName }
    const stableId = this.generateStableId(DeviceType.Container, config)
    const device = await devices.create(stableId, EspContainerDevice, config, null, {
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

  private buildAdoptionProvider(): IDeviceAdoptionProvider {
    return buildEspAdoptionProvider({
      registry: this.requireRegistry(),
      logger: this.ctx.logger,
      getBoardIdsForIntegration: async (id) =>
        this.requireBoards()
          .boardsOf(id)
          .map((b) => b.id),
      listAdopted: async () => {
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
      },
      adoptDevice: (input) => this.adoptBoardContainer(input),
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

  // ── integration → board reconcile ───────────────────────────────────────

  /** Start every board of every enabled integration. */
  private async settleBoards(): Promise<void> {
    try {
      await this.requireBoards().reconcile()
    } catch (err: unknown) {
      this.ctx.logger.warn('ESPHome integration→board reconcile failed', {
        meta: { error: errMsg(err) },
      })
    }
  }

  private subscribeIntegrationLifecycle(): void {
    const handler = (event: SystemEvent): void => {
      const addonId = event.data['addonId']
      if (typeof addonId === 'string' && addonId !== this.ctx.id) return
      void this.requireBoards()
        .reconcile()
        .catch((err: unknown) => {
          this.ctx.logger.warn('ESPHome integration→board reconcile failed', {
            meta: { error: errMsg(err) },
          })
        })
    }
    // A switch needs no subscription here: `onChanged(id, 'enabled')` of the instances above reconciles.
    this.ctx.eventBus.subscribe({ category: EventCategory.IntegrationDeleted }, handler)
  }

  // ── settings / manual creation ──────────────────────────────────────────

  override async supportsManualCreation(): Promise<boolean> {
    return true
  }

  /** A board is a container; the form asks for the connection, and for the key only when it is needed. */
  protected async onGetCreationSchema(type: DeviceType): Promise<ConfigUISchema | null> {
    return type === DeviceType.Container ? buildBoardCreationSchema() : null
  }

  /** Save the board in the integration the operator is on, then hand the kernel its container. */
  protected async onCreateDevice(
    type: DeviceType,
    config: Record<string, unknown>,
    origin?: CreateDeviceOrigin,
  ): Promise<CreateDeviceSpec> {
    if (type !== DeviceType.Container) {
      throw new Error('ESPHome devices are boards: add one as a container')
    }
    const parsed = espBoardCreationSchema.safeParse(config)
    if (!parsed.success) throw new Error('ESPHome board needs a host')
    const taken = await this.takeBoard(origin?.integrationId, parsed.data, false)
    return {
      meta: {
        type: DeviceType.Container,
        name: taken.board.name,
        integrationId: taken.integrationId,
      },
      config: {
        brokerId: taken.board.id,
        system: 'esphome',
        integrationId: taken.integrationId,
        boardName: taken.board.name,
      },
    }
  }

  // ── helpers ─────────────────────────────────────────────────────────────

  private setBrokerDevicesOnline(brokerId: string, online: boolean): void {
    const reg = this.ctx.kernel.deviceRegistry
    if (!reg) return
    const devices: ReadonlyArray<OfflineTarget> = reg.getAllForAddon(this.addonId)
    const n = setBrokerDevicesOnline(devices, brokerId, online)
    if (n > 0) {
      this.ctx.logger.info('ESPHome: board devices ' + (online ? 'online' : 'offline'), {
        ...this.deviceTags(brokerId),
        meta: { brokerId, count: n },
      })
    }
  }

  /** Tell each container of this board that its session is up. The container decides when to reconcile. */
  private notifyBoardConnected(brokerId: string): void {
    for (const container of this.containersFor(brokerId)) container.onBoardConnected()
  }

  private deviceTags(brokerId: string): DeviceLogTags {
    const deviceId = this.containersFor(brokerId)[0]?.id
    return deviceId === undefined ? {} : { tags: { deviceId } }
  }

  private containersFor(brokerId: string): readonly EspContainerDevice[] {
    const reg = this.ctx.kernel.deviceRegistry
    if (!reg) return []
    return reg
      .getAllForAddon(this.addonId)
      .filter(
        (d): d is EspContainerDevice =>
          d instanceof EspContainerDevice && d.config.get('brokerId') === brokerId,
      )
  }

  private requireRegistry(): EspBrokerRegistry {
    if (!this.registry) throw new Error('ESPHome provider not initialised')
    return this.registry
  }

  private requireBoards(): EspIntegrationBoards {
    if (!this.integrationBoards) throw new Error('ESPHome provider not initialised')
    return this.integrationBoards
  }
}
