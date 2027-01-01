/**
 * The `core-blocks` provider — CRUD over user-authored TypeScript, with the
 * compile gate in front of every write, and the supervisor that turns a stored
 * block into a running process.
 *
 * A builtin because a block belongs to the kernel, not to an addon: it is user
 * code the node runs, and it must exist on every install with no opt-in step.
 *
 * Blocks run on the hub.
 */

import { randomUUID } from 'node:crypto'
import * as path from 'node:path'
import {
  type AddonApi,
  ALL_CAPABILITY_DEFINITIONS,
  AutomationTemplatePayloadSchema,
  actionSourceCapability,
  actionsCapability,
  aiActionsCapability,
  armRemovalReconcile,
  BaseAddon,
  buildCapabilityLookup,
  COMPOSER_ADDON_ID,
  CORE_BLOCKS_ADDON_ID,
  type CompositionSourceRef,
  type ConfigUISchema,
  type CoreBlock,
  type CoreBlockCompileInput,
  type CoreBlockInput,
  climateWindowCapability,
  coreBlockComposition,
  coreBlocksCapability,
  daylightPhaseCapability,
  deviceRemovalHookCapability,
  EventCategory,
  fanPresetsCapability,
  forbiddenError,
  heroLayoutCapability,
  historyRetentionFromSettings,
  hydrateSchema,
  type IAutomationHostProvider,
  type IClusterBroker,
  type ICoreBlocksProvider,
  type IDeviceRemovalHookProvider,
  type IScopedLogger,
  integrationInstancesCapability,
  irLibraryCapability,
  isStampedAs,
  legacyCustomizeKindsOf,
  mediaPlayerCommandsCapability,
  normalizeCoreBlockWrite,
  PHASE_RECHECK_MS,
  type ProviderRegistration,
  pickableEntitiesCapability,
  powerSourceCapability,
  type RecordsAccess,
  remoteCapability,
  remoteLayoutComponentsCapability,
  resolveCoreBlockEntry,
  SERVICE_MENTIONS_CALLER,
  SUPPORTED_LOCALES,
  schedulersCapability,
  siteModesCapability,
  tagsCapability,
  templateCapability,
  timedRunCapability,
  topLevelFieldsOf,
} from '@dominevo/types'
import { frameworkCatalogDropped, frameworkCatalogLookup } from '@dominevo/types/node'
import { isRecord, parseConfirmedStateChanged } from '../shared/device-state-changed.js'
import { KeyedSerialiser } from '../shared/serialise-per-key.js'
import { type ActionsRuntime, buildActionsRuntime } from './actions-wiring.js'
import { buildAutomationAiActions } from './ai-actions-wiring.js'
import { automationHostDoor } from './automation-host-door.js'
import { requestAutomationRun } from './automation-run-now.js'
import {
  automationTemplateInstancesOver,
  listTemplateInstances,
} from './automation-template-instances.js'
import { createBlockAlerts, openRunnerAlerts } from './block-alerts.js'
import { BlockSettingsStore } from './block-settings-store.js'
import { staleBlockRefusal } from './block-stamp.js'
import {
  type BlockProcessHost,
  type BlockRunnerSnapshot,
  BlockSupervisor,
} from './block-supervisor.js'
import { type BlockTypeLib, loadBlockTypeDefs } from './block-type-defs.js'
import { blocksInstanceRecordKinds, buildBlocksInstances } from './blocks-instances.js'
import { armBlocksIntegration, reconcileBlocksIntegration } from './blocks-integration.js'
import { blocksIntegrationPorts } from './blocks-integration-wiring.js'
import { CapLinksService } from './cap-links.js'
import type { ClimateWindowService } from './climate-window-service.js'
import { buildClimateWindowService } from './climate-window-wiring.js'
import {
  type BlockBundleResult,
  type BlockTranspiler,
  blockCompilerStamp,
  compileBlock,
} from './compile-block.js'
import {
  buildCompositionWrites,
  type CompositionApi,
  type CompositionWrites,
  linkContributionDeleteRefusal,
  linkReconcilerCaller,
} from './composition-api.js'
import { describeCompositionSources } from './composition-sources.js'
import { CoreBlockStore } from './core-block-store.js'
import { withDaylightUse } from './daylight/daylight-device-use.js'
import { DaylightPhaseService } from './daylight/daylight-phase-service.js'
import { createCoreBlocksRemovalHook, recordsComposedDevices } from './device-removal.js'
import { extractSettingsSchema } from './extract-settings-schema.js'
import { fanLinkForwardRedirect, type LinkedControlReading } from './fan-link-forward.js'
import { buildFanPresetsRuntime, type FanPresetsRuntime } from './fan-presets-wiring.js'
import {
  armHelperReadingUpgrade,
  HelperReadingUpgrade,
  keepsDeviceReferences,
} from './helper-reading-upgrade.js'
import type { HelperReferencePorts } from './helper-references.js'
import { reportDroppedTranslations } from './hero-catalog-report.js'
import { HeroLayoutService, movementReader } from './hero-layout-service.js'
import { heroSliceReader } from './hero-layout-slice.js'
import { heroPageReader } from './hero-page-reader.js'
import { IrLibraryService } from './ir-library/ir-library-service.js'
import { LinkContributionReconciler } from './link-contributions.js'
import { composeRedirects, LockDoorGate } from './lock-door-gate.js'
import { type DeviceNames, doorSensorOf, linkedDoorOf, seedLockDoors } from './lock-door-sensor.js'
import { mediaKeysRedirect } from './media-keys-redirect.js'
import type { OwnKeyAction } from './media-roles.js'
import { PickableEntitiesService, pickableSourcesOver } from './pickable-entities-service.js'
import { powerSourceDevicesOver, switchOptionsOf } from './power-source-devices.js'
import {
  type PowerSourceDevices,
  PowerSourceService,
  timeoutScheduler,
} from './power-source-service.js'
import { coreBlocksRecordKinds } from './record-kinds.js'
import { remoteCallRedirect } from './remote-call-redirect.js'
import { RemoteComponentsService } from './remote-components-service.js'
import {
  buildRemoteRuntime,
  REMOTE_SLICE_INPUT_CAPS,
  type RemoteRuntime,
  reportedStatusOver,
  seedRemoteSlices,
} from './remote-wiring.js'
import { actionOwner, automationOwner, schedulerOwner } from './runs-ledger.js'
import { createSchedulerDevices, type SchedulerDevices } from './scheduler/scheduler-devices.js'
import {
  armSchedulerEngine,
  buildSchedulersRuntime,
  hostOver,
  type SchedulersRuntime,
} from './scheduler/scheduler-wiring.js'
import { serviceLeavesOfBlock, serviceSaveCheckOver } from './service-checks.js'
import { listServiceMentions } from './service-mentions.js'
import {
  SHARED_HOST_SETTINGS_SECTION,
  SharedHostSettingsSchema,
  sharedHostEnabled,
} from './shared-host-setting.js'
import { SiteModesService } from './site-modes/site-modes-service.js'
import { readComposedDeviceNames, writeComposedDeviceName } from './sync-composed-device-name.js'
import type { TagsService } from './tags-service.js'
import { buildTagsService } from './tags-wiring.js'
import { retiredRunSaveRefusal } from './timed-run/retired-runs-conversion.js'
import { RetiredRunsUpgrade } from './timed-run/retired-runs-wiring.js'
import type { TimedRunService } from './timed-run/timed-run-service.js'
import { armTimedRuns, buildTimedRunService } from './timed-run/timed-run-wiring.js'

/**
 * How often the supervisor re-reads the world.
 *
 * It is not the primary trigger — every write converges immediately — but the
 * one that catches what a write cannot: a runner that crashed, a breaker that
 * tripped, a spawn that never landed. D8: events may be dropped, so the
 * reconcile is what makes the outcome eventually true.
 */
/** How long after the last DeviceRegistered the composed devices are read again. */
const REMOVAL_LEARN_DEBOUNCE_MS = 2_000
const CONVERGE_INTERVAL_MS = 15_000

/** Where block packages are materialised, under this node's data root. */
const BLOCK_PACKAGE_DIRNAME = 'core-blocks'

export class CoreBlocksAddon extends BaseAddon {
  /**
   * `super({})` is NOT optional, and its absence is invisible until runtime:
   * `BaseAddon.resolveConfig` does `Object.keys(this.defaults)`, so an addon
   * that skips it dies at init with "Cannot convert undefined or null to
   * object" — while the build stays green, the tests pass, and the addon still
   * reports as `running`. Found in production, not here.
   */
  constructor() {
    super({})
  }

  private store: CoreBlockStore | null = null
  /** Saves of one block run one after another (D1098). */
  private readonly blockSaves = new KeyedSerialiser()
  /** Blocks already reported for an old-shape customization: said once each. */
  private readonly legacyShapeWarned = new Set<string>()
  private prefs: BlockSettingsStore | null = null
  private transpiler: BlockTranspiler | null = null
  private typeDefs: readonly BlockTypeLib[] | null = null
  private supervisor: BlockSupervisor | null = null

  protected override scopedSettingsCapabilities(): readonly string[] {
    return ['core-blocks']
  }

  protected override async clusterSettingsSchema(cap: string): Promise<ConfigUISchema | null> {
    return cap === 'core-blocks' ? this.schema({ sections: [SHARED_HOST_SETTINGS_SECTION] }) : null
  }
  /** The actions surface and the runs ledger — built with the store, gone with it. */
  private actions: ActionsRuntime | null = null
  /** The templates engine and the remote — needs the per-device settings store, so absent without one. */
  private remoteRuntime: RemoteRuntime | null = null
  /** The fan presets and the action entries that list them — same per-device store, same absence. */
  private fanPresets: FanPresetsRuntime | null = null
  private climateWindow: ClimateWindowService | null = null
  private schedulers: SchedulersRuntime | null = null
  /** The power-source provider; its pending switch-on timers are cancelled on shutdown. */
  private powerSource: PowerSourceService | null = null
  /** The timed-run provider (D993); its deadline timer is cancelled on shutdown. */
  private timedRun: TimedRunService | null = null
  /** The daylight phase authority (planning#736); its bounded re-check timer dies with it. */
  private daylight: {
    readonly service: DaylightPhaseService
    readonly timer: NodeJS.Timeout
  } | null = null
  /** The season and holiday authority (planning#1137); its re-check timer (re-armed per run) dies with it. */
  private siteModes: {
    readonly service: SiteModesService
    timer: NodeJS.Timeout | null
  } | null = null
  /** ONE composition API per process: its write queue is what keeps two saves from judging each other stale. */
  private compositionWrites: CompositionWrites | null = null
  /** The identity-link contributions (D1063); armed at boot. */
  private linkContributions: LinkContributionReconciler | null = null
  private disposed = false
  /** Seeds the lock door gate from the hub mirror; run at startup and when a composition changes. */
  private seedLockDoorGate: () => void = () => undefined
  private readonly seedFailed = new Set<number>()
  /** The shared integration, or null when this node does not own it. */
  private blocksIntegrationId: string | null = null
  private retiredRuns: RetiredRunsUpgrade | null = null
  /** The instance record the shared integration keeps (name only); built with the records. */
  private blocksInstances: ReturnType<typeof buildBlocksInstances> | null = null

  private stopHelperUpgrade: (() => void) | null = null

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const settingsStore = this.ctx.api?.settingsStore
    if (!settingsStore) {
      // Same discipline as local-auth: registering a cap that cannot persist
      // would be a lie the operator only discovers when their code vanishes.
      throw new Error(
        'core-blocks: settings-store API not available — refusing to register the cap',
      )
    }
    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('core-blocks needs ctx.records on the hub')
    }
    await records.declare(coreBlocksRecordKinds)
    await records.declare(blocksInstanceRecordKinds)
    this.blocksInstances = buildBlocksInstances(records)
    this.store = CoreBlockStore.of(records, this.ctx.logger.child('store'))
    this.prefs = new BlockSettingsStore({
      store: settingsStore,
      legacySettings: BlockSettingsStore.legacyKindOf(records),
      keychainFor: (owner) => this.ctx.secrets?.forOwner?.(owner) ?? null,
      onOrphaned: (blockId, refs) =>
        this.ctx.logger.warn('core block settings: dropped keychain refs could not be deleted', {
          meta: { blockId, refs: [...refs] },
        }),
    })
    // Before anything reads the rows: a retired "Run for" action no longer parses (D1315).
    const retiredRuns = this.buildRetiredRunsUpgrade(records)
    this.retiredRuns = retiredRuns
    await retiredRuns.beforeLoad()
    await this.store.load()
    this.actions = buildActionsRuntime({
      records,
      api: () => this.ctx.api,
      eventBus: this.ctx.eventBus,
      logger: this.ctx.logger,
    })
    const schedulers = buildSchedulersRuntime({
      records,
      api: () => this.ctx.api,
      eventBus: this.ctx.eventBus,
      logger: this.ctx.logger.child('scheduler'),
      ledger: this.actions.ledger,
    })
    this.schedulers = schedulers
    // ARMED, never awaited: the site is a hub-core cap, answerable only after boot.
    void armSchedulerEngine(schedulers.engine, this.ctx.logger.child('scheduler'), {
      isDisposed: () => this.disposed,
    })
    void this.sweepRunsLedger()
    this.remoteRuntime = this.buildRemote(records)
    this.fanPresets = this.buildFanPresets()
    this.climateWindow = this.buildClimateWindow()
    this.installDeviceCallRedirect()
    this.armRemoteSlices()
    const timedRun = buildTimedRunService({
      records,
      settings: () => this.ctx.settings,
      api: () => this.ctx.api,
      logger: this.ctx.logger.child('timed-run'),
    })
    this.timedRun = timedRun
    this.subscribe({ category: EventCategory.DeviceStateChanged }, (event) => {
      const data = parseConfirmedStateChanged(event.data)
      if (data !== null) void timedRun.onDeviceState(data)
    })
    this.subscribe({ category: EventCategory.DeviceBindingsChanged }, (event) => {
      timedRun.bindingsChanged(event.data.deviceId)
    })
    // ARMED, never awaited: the device registry answers only after boot.
    void armTimedRuns(timedRun, this.ctx.logger.child('timed-run'), {
      isDisposed: () => this.disposed,
    })

    this.daylight = this.buildDaylight(records, schedulers)
    this.siteModes = this.buildSiteModes(records, schedulers)

    // esbuild is imported lazily and ONCE: it is a real dependency, and a
    // failure to load it must degrade the compile gate rather than the node.
    this.transpiler = await loadTranspiler(this.ctx.logger)
    // After the compile gate exists: a release may have changed a shipped template.
    const reexpanded = this.remoteRuntime?.templates
      .reexpandBuiltinInstances()
      .catch((error: unknown) =>
        this.ctx.logger.warn('automation templates: built-in instances were not re-expanded', {
          meta: {
            error: error instanceof Error ? error.message : String(error),
          },
        }),
      )

    // The integration blocks' devices hang from — owned HERE, because a block
    // cannot own one (see `blocks-integration.ts`). ARMED, never awaited: it
    // reads a hub-CORE cap, and `$core-caps` is registered only after
    // `app.init()` returns — which is where this whole boot runs. Awaiting it
    // burned the full 30 s discovery deadline on the hub's serial builtin loop
    // and held `device-manager`, and with it every provider runner and every
    // camera (D167).
    armBlocksIntegration({
      logger: this.ctx.logger,
      reconcile: () => this.declareBlocksIntegration(),
      onLanded: (integrationId) => {
        this.blocksIntegrationId = integrationId
      },
    })

    // ARMED, never awaited: which devices are pet fountains is the registry's answer.
    void Promise.resolve(reexpanded).then(() => retiredRuns.arm())

    this.supervisor = this.buildSupervisor()
    // Not awaited here: only the first pass waits, so that a link whose code moved starts once.
    this.supervisor?.start(CONVERGE_INTERVAL_MS, reexpanded)
    this.armLinkContributions()
    const removalHook = this.armDeviceRemoval()
    this.stopHelperUpgrade = this.armHelperUpgrade()

    for (const block of this.requireStore().list()) void this.warnLegacyCustomizeShape(block)

    this.ctx.logger.info('core-blocks ready', {
      meta: {
        blocks: this.store.list().length,
        compile: this.transpiler !== null,
        supervising: this.supervisor !== null,
        integrationId: this.blocksIntegrationId,
      },
    })
    return [
      { capability: coreBlocksCapability, provider: this.buildProvider() },
      { capability: deviceRemovalHookCapability, provider: removalHook },
      {
        capability: integrationInstancesCapability,
        provider: this.requireBlocksInstances().toProvider(),
      },
      {
        capability: actionsCapability,
        provider: this.requireActions().service,
      },
      {
        capability: pickableEntitiesCapability,
        provider: new PickableEntitiesService(
          pickableSourcesOver(() => this.ctx.api),
          this.ctx.logger.child('pickable-entities'),
        ),
      },
      { capability: schedulersCapability, provider: schedulers.service },
      ...this.tagsRegistrations(),
      { capability: powerSourceCapability, provider: this.buildPowerSource() },
      { capability: timedRunCapability, provider: timedRun },
      { capability: daylightPhaseCapability, provider: this.requireDaylight() },
      { capability: siteModesCapability, provider: this.requireSiteModes() },
      // The built-in palette needs no store: it is served even when the remote is not.
      {
        capability: remoteLayoutComponentsCapability,
        provider: new RemoteComponentsService(),
      },
      {
        capability: irLibraryCapability,
        provider: new IrLibraryService({
          logger: this.ctx.logger.child('ir-library'),
          addonId: CORE_BLOCKS_ADDON_ID,
        }),
      },
      { capability: heroLayoutCapability, provider: this.buildHeroLayout() },
      ...this.remoteRegistrations(),
      ...this.fanPresetRegistrations(),
      ...this.climateWindowRegistrations(),
      {
        capability: aiActionsCapability,
        provider: buildAutomationAiActions({
          api: () => this.ctx.api,
          addonId: CORE_BLOCKS_ADDON_ID,
          logger: this.ctx.logger.child('ai-actions'),
        }),
      },
    ]
  }

  /** The tag styles and the one rename / remove that rewrites every owner (D1054). */
  private tagsRegistrations(): ProviderRegistration[] {
    const records = this.ctx.records
    if (records === undefined) {
      this.ctx.logger.warn('tags: no ctx.records on this node — the tags cap is not registered')
      return []
    }
    return [{ capability: tagsCapability, provider: this.buildTags(records) }]
  }

  private buildTags(records: RecordsAccess): TagsService {
    return buildTagsService({
      records,
      blocks: () => this.requireStore(),
      api: () => this.ctx.api,
      logger: this.ctx.logger.child('tags'),
    })
  }

  /** Read-only: the fixed layouts and the model built from the device's bindings and slices. */
  private buildHeroLayout(): HeroLayoutService {
    const requireApi = (): AddonApi => {
      const api = this.ctx.api
      if (!api)
        throw new Error('core-blocks: no ctx.api on this node — hero-layout cannot reach devices')
      return api
    }
    const heroLogger = this.ctx.logger.child('hero-layout')
    reportDroppedTranslations(
      heroLogger,
      SUPPORTED_LOCALES.filter((lang) => lang !== 'en'),
      (lang) => frameworkCatalogDropped(lang),
    )
    return new HeroLayoutService({
      logger: heroLogger,
      now: () => Date.now(),
      // The package's own catalog files, read in whichever process hosts core-blocks: no store to install.
      lookups: frameworkCatalogLookup,
      reader: {
        device: async (deviceId) => {
          const found = await requireApi().deviceManager.getDevice.query({
            deviceId,
          })
          return found === null
            ? null
            : {
                type: found.type,
                role: found.role ?? null,
                name: found.name,
                online: found.online,
                features: found.features,
                integration: manufacturerOf(found.metadata),
                quantity: found.sourceInfo?.quantity ?? null,
                display: found.display,
                dateTimeShape: found.sourceInfo?.dateTimeShape,
                tileChoice: found.tileChoice ?? null,
              }
        },
        caps: async (deviceId) =>
          (await requireApi().deviceManager.getBindings.query({ deviceId })).entries,
        slice: heroSliceReader((input) => requireApi().deviceState.getCapSlice.query(input)),
        remoteCommands: async (deviceId) =>
          (await requireApi().mediaPlayer.listKeys.query({ deviceId })).length,
        switchOptions: (deviceId) => switchOptionsOf(requireApi(), deviceId),
        powerSupplySettable: async (deviceId) =>
          (await requireApi().powerSource.getStatus.query({ deviceId })).switchSettable ?? null,
        movement: movementReader((input) =>
          requireApi().personalDeviceApp.getMovement.query(input),
        ),
        page: heroPageReader({
          logger: heroLogger,
          linkedDoor: (deviceId) =>
            linkedDoorOf(this.requireStore().list(), deviceId, this.deviceNames(requireApi())),
          usersWhoSee: async (deviceId, userIds) =>
            (await requireApi().auth.usersWhoSeeDevice.query({ deviceId, userIds: [...userIds] }))
              .userIds,
          slice: heroSliceReader((input) => requireApi().deviceState.getCapSlice.query(input)),
          fanPresets: (deviceId) => requireApi().fanPresets.getPresets.query({ deviceId }),
          sirenOptions: (deviceId) => requireApi().siren.getOptions.query({ deviceId }),
          dishwasherPrograms: async (deviceId) =>
            (await requireApi().dishwasher.getOptions.query({ deviceId })).programs,
        }),
      },
    })
  }

  private requireDaylight(): DaylightPhaseService {
    if (this.daylight === null) throw new Error('core-blocks: the daylight authority is not built')
    return this.daylight.service
  }

  private requireSiteModes(): SiteModesService {
    if (this.siteModes === null)
      throw new Error('core-blocks: the site modes authority is not built')
    return this.siteModes.service
  }

  /**
   * The season and holiday authority. A change is announced as an event and the scheduler is
   * re-judged (it reads `getModes` itself, so a dropped event only delays it until the next
   * re-check, D8, D49). The re-check is armed at the next date boundary, so a flip at midnight
   * does not wait for the poll.
   */
  private buildSiteModes(
    records: NonNullable<typeof this.ctx.records>,
    schedulers: SchedulersRuntime,
  ): NonNullable<typeof this.siteModes> {
    const host = hostOver(() => this.ctx.api)
    const service = new SiteModesService({
      settings: records.kind(coreBlocksRecordKinds['site-modes-settings']),
      host: { readSite: host.readSite },
      onChange: (reading) => {
        this.ctx.eventBus.emit({
          id: randomUUID(),
          timestamp: new Date(),
          source: { type: 'addon', id: 'core-blocks' },
          category: EventCategory.SiteModesChanged,
          data: reading,
        })
        void schedulers.engine.reload()
      },
      logger: this.ctx.logger.child('site-modes'),
    })
    const holder: NonNullable<typeof this.siteModes> = { service, timer: null }
    const arm = (delayMs: number): void => {
      if (this.disposed) return
      holder.timer = setTimeout(() => void run(), delayMs)
      holder.timer.unref()
    }
    const run = async (): Promise<void> => {
      arm(await service.recheck())
    }
    // The first judgement (a baseline, and it loads the stored sources) once the hub answers.
    void run()
    return holder
  }

  /**
   * The daylight phase authority. A transition is announced as an event and the
   * scheduler is re-judged (it reads `getPhase` itself, so a dropped event only
   * delays it until the bounded re-check below, D8, D49).
   */
  private buildDaylight(
    records: NonNullable<typeof this.ctx.records>,
    schedulers: SchedulersRuntime,
  ): NonNullable<typeof this.daylight> {
    const host = hostOver(() => this.ctx.api)
    const service = new DaylightPhaseService({
      settings: records.kind(coreBlocksRecordKinds['daylight-settings']),
      host: { readSite: host.readSite, fetchSlice: host.fetchSlice },
      onTransition: (reading) => {
        this.ctx.eventBus.emit({
          id: randomUUID(),
          timestamp: new Date(),
          source: { type: 'addon', id: 'core-blocks' },
          category: EventCategory.DaylightPhaseChanged,
          data: reading,
        })
        void schedulers.engine.reload()
      },
      logger: this.ctx.logger.child('daylight'),
    })
    this.subscribe({ category: EventCategory.DeviceStateChanged }, (event) => {
      const data = parseConfirmedStateChanged(event.data)
      if (data !== null) void service.onDeviceState(data.deviceId, data.capName)
    })
    const timer = setInterval(() => void service.recheck(), PHASE_RECHECK_MS)
    timer.unref()
    // The first judgement (a baseline, and it loads the stored source) once the hub answers.
    void service.recheck()
    return { service, timer }
  }

  private buildPowerSource(): PowerSourceService {
    const service = new PowerSourceService({
      blocks: () => this.store?.list() ?? [],
      devices: this.powerSourceDevices(),
      links: {
        read: async () => {
          const api = this.ctx.api
          if (!api)
            throw new Error('core-blocks: no ctx.api on this node — identity links cannot be read')
          return api.deviceManager.listIdentityLinks.query({})
        },
        // Every host is re-derived from the links: the lost host's stamp goes with the pass.
        lost: () => this.linkContributions?.requestPass(),
      },
      scheduler: timeoutScheduler,
      logger: this.ctx.logger.child('power-source'),
    })
    this.powerSource = service
    return service
  }

  private powerSourceDevices(): PowerSourceDevices {
    const requireApi = (): AddonApi => {
      const api = this.ctx.api
      if (!api)
        throw new Error('core-blocks: no ctx.api on this node — power-source cannot reach devices')
      return api
    }
    return powerSourceDevicesOver(requireApi)
  }

  private buildRetiredRunsUpgrade(
    records: NonNullable<typeof this.ctx.records>,
  ): RetiredRunsUpgrade {
    return new RetiredRunsUpgrade({
      records,
      logger: this.ctx.logger.child('timed-run'),
      isDisposed: () => this.disposed,
      fountainIds: () =>
        this.apiOrThrow().deviceManager.listDeviceIdsByCaps.query({ capNames: ['pet-fountain'] }),
      blocksLoaded: () => this.store?.isLoaded() === true,
      blocks: () => this.store?.list() ?? [],
      saveCode: (blockId, code, readAt) => this.saveGeneratedCode(blockId, code, readAt),
      schedulersChanged: async () => this.schedulers?.engine.reload(),
    })
  }

  private buildRemote(records: NonNullable<typeof this.ctx.records>): RemoteRuntime | null {
    const settings = this.ctx.settings
    if (settings === undefined) {
      this.ctx.logger.warn(
        'core-blocks: no settings store — the remote and templates are not registered',
      )
      return null
    }
    return buildRemoteRuntime({
      records,
      settings,
      api: () => this.ctx.api,
      logger: this.ctx.logger,
      hasNative: (deviceId) => this.hasNativeMediaPlayer(deviceId),
      nativeKeys: async (deviceId) =>
        (
          await reportedStatusOver(
            () => this.ctx.api,
            this.ctx.logger.child('media-keys'),
          )(deviceId)
        )?.keys ?? [],
      features: async (deviceId) =>
        new Set((await this.apiOrThrow().deviceManager.getDevice.query({ deviceId }))?.features),
      reading: async (deviceId) => {
        const status = await reportedStatusOver(
          () => this.ctx.api,
          this.ctx.logger.child('media-keys'),
        )(deviceId)
        return status === null ? null : { state: status.state, isMuted: status.isMuted }
      },
      perform: (deviceId, action) => this.performOwnKey(deviceId, action),
      automationInstances: automationTemplateInstancesOver({
        blocks: () => this.requireStore().list(),
        saveCode: (blockId, code, readAt) => this.saveGeneratedCode(blockId, code, readAt),
        logger: this.ctx.logger.child('automation-templates'),
      }),
    })
  }

  /**
   * A composition still holding a power source, lock door sensor or follow-switch in the OLD
   * unstamped shape (D1098) is read as having none of them: a restored or imported block the
   * migration did not see. Said once per block, tagged with its device, never silently.
   */
  private async warnLegacyCustomizeShape(block: CoreBlock): Promise<void> {
    const composition = coreBlockComposition(block)
    if (composition === null || this.legacyShapeWarned.has(block.id)) return
    const kinds = legacyCustomizeKindsOf(composition)
    if (kinds.length === 0) return
    this.legacyShapeWarned.add(block.id)
    const target = composition.target
    const deviceId =
      target.kind === 'existing' ? await this.deviceIdOfRef(target.device).catch(() => null) : null
    this.ctx.logger.warn(
      'core block holds a customization in the old unstamped shape — it is read as absent until it is saved again',
      {
        ...(deviceId === null ? {} : { tags: { deviceId } }),
        meta: { blockId: block.id, kinds },
      },
    )
  }

  /**
   * One block write, serialised per block (D1098): the stamp check and the write after it are
   * one step, the compile included, so two saves that read the same stamp cannot both pass.
   */
  private guardedBlockWrite<T>(
    method: 'update' | 'delete' | 'setEnabled' | 'regenerate',
    blockId: string,
    expectedUpdatedAt: number | undefined,
    by: string | undefined,
    write: () => Promise<T>,
  ): Promise<T> {
    return this.blockSaves.run(blockId, async () => {
      this.refuseStaleBlock(method, blockId, expectedUpdatedAt, by)
      return write()
    })
  }

  /**
   * The block's stamp is the `updatedAt` the caller read (D1098). A caller that names one
   * and finds the block changed since is refused by name — last-write-wins would drop the
   * other admin's edit. A caller that names none is deliberately NOT checked (a script, an
   * internal re-expansion) and says so in one line; an unknown block falls through to the
   * store, whose own refusal names it.
   */
  private refuseStaleBlock(
    method: string,
    blockId: string,
    expectedUpdatedAt: number | undefined,
    by: string | undefined,
  ): void {
    if (expectedUpdatedAt === undefined) {
      this.ctx.logger.info('core block write without a stamp — not checked for a concurrent edit', {
        meta: { method, blockId, ...(by === undefined ? {} : { by }) },
      })
      return
    }
    const refusal = staleBlockRefusal(this.requireStore().get(blockId), expectedUpdatedAt)
    if (refusal === null) return
    this.ctx.logger.warn('core block write refused — changed since read', {
      meta: { method, blockId, stored: refusal.stored, expected: refusal.expected },
    })
    throw refusal
  }

  /**
   * A regenerated automation (a template instance re-expanded, #527) saved the
   * way an operator's edit is: through the compile gate, then the store, then a
   * converge that restarts its runner. One step with the other writes of the
   * block (D1098): with `readAt`, a block saved since is refused and logged.
   */
  private saveGeneratedCode(blockId: string, code: string, readAt?: number): Promise<void> {
    return this.guardedBlockWrite('regenerate', blockId, readAt, undefined, async () => {
      const existing = this.requireStore().get(blockId)
      if (existing === null) throw new Error(`core-blocks: no block "${blockId}"`)
      // A multi-file block reads its entry file, so the new code goes THERE.
      const write: Pick<CoreBlockInput, 'code' | 'files' | 'entry'> =
        existing.files === undefined
          ? { code }
          : {
              code,
              files: {
                ...existing.files,
                [resolveCoreBlockEntry(existing.entry)]: code,
              },
              entry: resolveCoreBlockEntry(existing.entry),
            }
      await this.gate(write)
      await this.requireStore().update(blockId, write)
      this.convergeSoon()
    })
  }

  /** A driver's native media-player cap reads the device; the composer's own native holds no reading. */
  private hasNativeMediaPlayer(deviceId: number): boolean {
    const owner = this.ctx.kernel?.capabilityRegistry?.getNativeAddonId('media-player', deviceId)
    return owner !== undefined && owner !== null && owner !== COMPOSER_ADDON_ID
  }

  /**
   * Precedence at DISPATCH (D963, D984): the redirect lives in the registry, so it
   * holds for every caller. ONE slot, so the authorities compose: the remote's
   * media-player redirect (when the remote runs) and the lock's door gate.
   */
  private installDeviceCallRedirect(): void {
    const registry = this.ctx.kernel?.capabilityRegistry
    if (registry === undefined) return
    const gate = new LockDoorGate({
      sensorOf: (deviceId) => this.doorSensorOf(deviceId),
      logger: this.ctx.logger.child('lock-door'),
    })
    this.subscribe({ category: EventCategory.DeviceStateChanged }, (event) => {
      const data = parseConfirmedStateChanged(event.data)
      if (data !== null) gate.onStateChanged(data)
    })
    this.seedLockDoorGate = () => this.seedGate(gate)
    this.seedLockDoorGate()
    const runtime = this.remoteRuntime
    registry.setDeviceCallRedirect(
      composeRedirects([
        ...(runtime === null
          ? []
          : [
              remoteCallRedirect({
                remote: runtime.remote,
                hasNative: (deviceId) => this.hasNativeMediaPlayer(deviceId),
                logger: this.ctx.logger.child('remote'),
              }),
              mediaKeysRedirect({
                remote: runtime.remote,
                roles: runtime.roles,
                logger: this.ctx.logger.child('media-keys'),
              }),
            ]),
        gate.redirect(),
        fanLinkForwardRedirect(this.fanLinkPorts()),
      ]),
    )
  }

  private apiOrThrow(): AddonApi {
    const api = this.ctx.api
    if (!api)
      throw new Error('core-blocks: no ctx.api on this node — a media key cannot be pressed')
    return api
  }

  /** One of a player's OWN methods, for a key its features derive (`ownKeyAction`). */
  private async performOwnKey(deviceId: number, action: OwnKeyAction): Promise<void> {
    const player = this.apiOrThrow().mediaPlayer
    switch (action.method) {
      case 'play':
      case 'pause':
      case 'stop':
      case 'next':
      case 'previous':
        await player[action.method].mutate({ deviceId })
        return
      case 'volumeUp':
      case 'volumeDown':
      case 'channelUp':
      case 'channelDown':
        await player[action.method].mutate({ deviceId, steps: action.steps })
        return
      case 'setMute':
        await player.setMute.mutate({ deviceId, muted: action.muted })
        return
    }
  }

  /** The fan link forward's reach (D1034): the stored blocks and the linked devices, through `ctx.api`. */
  private fanLinkPorts(): Parameters<typeof fanLinkForwardRedirect>[0] {
    const requireApi = (): AddonApi => {
      const api = this.ctx.api
      if (!api)
        throw new Error('core-blocks: no ctx.api on this node — a fan link cannot be reached')
      return api
    }
    return {
      blocks: () => this.requireStore().list(),
      find: async (ref) => this.deviceNames(requireApi()).find(ref),
      readControl: async (deviceId): Promise<LinkedControlReading | null> => {
        const slice = await requireApi().deviceState.getCapSlice.query({
          deviceId,
          capName: 'control',
          confirmed: true,
        })
        if (slice === null) return null
        const kind = slice['kind']
        const options = slice['options']
        const min = slice['min']
        const max = slice['max']
        return {
          kind: typeof kind === 'string' ? kind : 'unknown',
          options: Array.isArray(options)
            ? options.filter((o): o is string => typeof o === 'string')
            : [],
          ...(typeof min === 'number' ? { min } : {}),
          ...(typeof max === 'number' ? { max } : {}),
        }
      },
      setSwitch: async (deviceId, on) => {
        await requireApi().switch.setState.mutate({ deviceId, on })
      },
      setControl: async (deviceId, control) => {
        await requireApi().control.setValue.mutate({ deviceId, control })
      },
      logger: this.ctx.logger.child('fan-links'),
    }
  }

  /**
   * The remote writes each of its devices' `media-player` slice itself: seeded
   * once at boot (never awaited), refreshed when a device registers, a config
   * is saved, a send lands, or a device that feeds the assumed state changes (its
   * running-state, or the switch of its linked plug). Our own slice write is a
   * `media-player` event, not one of those inputs, so it cannot loop.
   */
  private armRemoteSlices(): void {
    const remote = this.remoteRuntime?.remote
    if (remote === undefined) return
    void seedRemoteSlices(remote, this.ctx.logger.child('remote'))
    this.subscribe({ category: EventCategory.DeviceRegistered }, (event) => {
      const deviceId = isRecord(event.data) ? event.data['deviceId'] : undefined
      if (typeof deviceId === 'number') void remote.refreshSlice(deviceId)
    })
    this.subscribe({ category: EventCategory.DeviceStateChanged }, (event) => {
      const data = parseConfirmedStateChanged(event.data)
      if (data !== null && REMOTE_SLICE_INPUT_CAPS.has(data.capName)) {
        void remote.onInputChanged(data.deviceId)
      }
    })
  }

  private seedGate(gate: LockDoorGate): void {
    const api = this.ctx.api
    if (!api) return
    void seedLockDoors({
      blocks: this.requireStore().list(),
      names: this.deviceNames(api),
      readState: async (deviceId) => {
        const raw: unknown = await api.lockControl.getStatus.query({
          deviceId,
        })
        const state =
          raw !== null && typeof raw === 'object' ? Reflect.get(raw, 'state') : undefined
        return typeof state === 'string' ? state : null
      },
      apply: (deviceId, state) =>
        gate.onStateChanged({
          deviceId,
          capName: 'lock-control',
          slice: { state },
        }),
      logger: this.ctx.logger.child('lock-door'),
      failedLogged: this.seedFailed,
    }).catch((err: unknown) => {
      this.ctx.logger.warn('lock: seeding the door gate failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    })
  }

  private deviceNames(api: AddonApi): DeviceNames {
    return {
      find: async (ref) => {
        const rows = await api.deviceManager.listAll.query({
          addonId: ref.addonId,
          projection: 'slim',
        })
        const row = rows.find((r) => r.stableId === ref.stableId)
        return row === undefined ? null : { id: row.id, name: row.name }
      },
    }
  }

  /** The linked door sensor's name, read from the stored customization on a refusal only. */
  private async doorSensorOf(deviceId: number): Promise<string | null> {
    const api = this.ctx.api
    if (!api) return null
    return doorSensorOf(this.requireStore().list(), deviceId, this.deviceNames(api))
  }

  private buildFanPresets(): FanPresetsRuntime | null {
    const settings = this.ctx.settings
    if (settings === undefined) return null
    return buildFanPresetsRuntime({
      settings,
      api: () => this.ctx.api,
      addonId: CORE_BLOCKS_ADDON_ID,
      logger: this.ctx.logger,
    })
  }

  private buildClimateWindow(): ClimateWindowService | null {
    const settings = this.ctx.settings
    if (settings === undefined) return null
    return buildClimateWindowService({ settings, logger: this.ctx.logger })
  }

  /** The removal hook, plus the climate-window cleanup the tombstone drives. */
  private withClimateWindowRemoval(hook: IDeviceRemovalHookProvider): IDeviceRemovalHookProvider {
    const climateWindow = this.climateWindow
    return {
      ...hook,
      onDeviceRemoved: async (input) => {
        this.remoteRuntime?.remote.onDeviceRemoved(input.deviceId)
        const result = await hook.onDeviceRemoved(input)
        if (climateWindow === null) return result
        const counts = await climateWindow.onDeviceRemoved(input.deviceId)
        return { counts: { ...result.counts, ...counts } }
      },
      listDeviceData: async () => [
        ...(await hook.listDeviceData()),
        ...(climateWindow === null ? [] : await climateWindow.listDeviceData()),
      ],
    }
  }

  private climateWindowRegistrations(): ProviderRegistration[] {
    return this.climateWindow === null
      ? []
      : [{ capability: climateWindowCapability, provider: this.climateWindow }]
  }

  private fanPresetRegistrations(): ProviderRegistration[] {
    const runtime = this.fanPresets
    if (runtime === null) return []
    return [
      { capability: fanPresetsCapability, provider: runtime.presets },
      { capability: actionSourceCapability, provider: runtime.actionSource },
    ]
  }

  private remoteRegistrations(): ProviderRegistration[] {
    const runtime = this.remoteRuntime
    if (runtime === null) return []
    return [
      { capability: templateCapability, provider: runtime.templates },
      { capability: remoteCapability, provider: runtime.remote },
      { capability: mediaPlayerCommandsCapability, provider: runtime.commands },
    ]
  }

  /** Who refers to a helper's device: the save and the conversion ask the same (planning#1804). */
  private helperReferencePorts(): HelperReferencePorts {
    const requireApi = (): AddonApi => {
      const api = this.ctx.api
      if (!api) throw new Error('core-blocks: no ctx.api on this node — references cannot be read')
      return api
    }
    return {
      blocks: () => (this.store?.isLoaded() === true ? this.store.list() : null),
      deviceIdOf: (ref) => this.deviceIdOfRef(ref),
      deviceUse: (deviceId) => requireApi().deviceManager.getDeviceUse.query({ deviceId }),
      referenceOwners: async () =>
        (await requireApi().addons.list.query())
          .filter((addon) => keepsDeviceReferences(addon.manifest.capabilities))
          .map((addon) => addon.manifest.id),
      registeredOwners: async () =>
        (
          await requireApi().addons.listCapabilityProviders.query({
            capName: deviceRemovalHookCapability.name,
          })
        ).map((provider) => provider.addonId),
    }
  }

  /** Number helpers whose source is a temperature or a humidity (planning#1804). Hub only. */
  private armHelperUpgrade(): (() => void) | null {
    const api = this.ctx.api
    if (api === undefined || this.supervisor === null) return null
    const logger = this.ctx.logger.child('helper-reading')
    const upgrade = new HelperReadingUpgrade({
      ...this.helperReferencePorts(),
      save: (block, composition) =>
        this.blockSaves.run(block.id, async () => {
          this.refuseStaleBlock('update', block.id, block.updatedAt, undefined)
          await this.requireStore().updateComposition(block.id, { composition })
          await this.supervisor?.converge()
        }),
      logger,
    })
    return armHelperReadingUpgrade(upgrade, logger)
  }

  protected async onShutdown(): Promise<void> {
    this.stopHelperUpgrade?.()
    this.stopHelperUpgrade = null
    this.ctx.kernel?.capabilityRegistry?.setDeviceCallRedirect(null)
    this.remoteRuntime?.remote.shutdown()
    this.remoteRuntime = null
    this.fanPresets = null
    this.climateWindow = null
    this.powerSource?.stop()
    this.powerSource = null
    this.timedRun?.stop()
    this.timedRun = null
    if (this.daylight !== null) clearInterval(this.daylight.timer)
    this.daylight = null
    if (this.siteModes?.timer != null) clearTimeout(this.siteModes.timer)
    this.siteModes = null
    this.supervisor?.stop()
    this.supervisor = null
    this.store = null
    this.disposed = true
    this.schedulers?.dispose()
    this.actions?.dispose()
    this.actions = null
    this.prefs = null
    this.transpiler = null
    this.typeDefs = null
  }

  /**
   * Build the supervisor, or explain in one line why this node runs no blocks.
   *
   * Two ways to end up with none, and both are logged rather than inferred:
   * this is not the hub, or the kernel exposed
   * no cluster broker, which is the only door to `$process.*`.
   */
  private buildSupervisor(): BlockSupervisor | null {
    // `localNodeId` on a FORKED child carries a `<node>/<addon>` suffix, so
    // comparing it raw skips every node — including the one meant to act. The
    // alarm panel lost a day to exactly this.
    const rawNodeId = this.ctx.kernel.localNodeId ?? 'hub'
    const nodeId = rawNodeId.includes('/') ? (rawNodeId.split('/')[0] ?? 'hub') : rawNodeId
    if (nodeId !== 'hub') {
      this.ctx.logger.info('core-blocks execution is hub-only — no blocks will run on this node', {
        meta: { nodeId, rawNodeId },
      })
      return null
    }
    const broker = this.ctx.kernel.cluster?.broker
    if (!broker) {
      this.ctx.logger.warn(
        'core-blocks: no cluster broker — blocks can be stored and compiled, but nothing can run them',
      )
      return null
    }
    const store = this.requireStore()
    return new BlockSupervisor({
      nodeId,
      root: path.join(this.ctx.nodeDataDir, BLOCK_PACKAGE_DIRNAME),
      store: {
        list: () => store.list(),
        get: (blockId) => store.get(blockId),
        unreadableCompositions: () => store.unreadableCompositions(),
        setStatus: (blockId, status, error) => store.setStatus(blockId, status, error),
      },
      host: createBrokerProcessHost(broker),
      compile: async (source) => {
        if (this.transpiler === null) {
          return {
            ok: false,
            error: 'the compiler is unavailable on this node',
          }
        }
        const input =
          source.files !== undefined
            ? { files: { ...source.files }, entry: source.entry }
            : source.code
        return compileBlock(this.transpiler, input)
      },
      compilerStamp: blockCompilerStamp,
      // Events may be dropped (D8): the converge also retries the waiting links.
      afterPass: () => this.linkContributions?.retryWaiting(),
      logger: this.ctx.logger.child('supervisor'),
      // Compositions run in the shared `composer` builtin, never in a block
      // runner (D659). A composer that is not up yet throws here, and the
      // supervisor keeps each composition's last status (D49).
      composer: {
        apply: async (input) => {
          const api = this.ctx.api
          if (!api) throw new Error('no ctx.api on this node — the composer cannot be reached')
          return api.composer.applyBlocks.mutate(input)
        },
      },
      integrationId: () => this.blocksIntegrationId,
      // Links and editor automations run in the shared `automation-host` builtin (D1339).
      automationHost: automationHostDoor({
        provider: () =>
          this.ctx.kernel.capabilityRegistry?.getSingleton<IAutomationHostProvider>(
            'automation-host',
          ),
        restartRunner: (name) =>
          broker.call<{ name: string }, { success: boolean; reason?: string }>('$process.restart', {
            name,
          }),
      }),
      alerts: createBlockAlerts(this.ctx.eventBus, nodeId),
      openAlerts: async () => {
        const api = this.ctx.api
        if (!api) throw new Error('no ctx.api on this node — the alert centre cannot be asked')
        return openRunnerAlerts(await api.alerts.list.query({ limit: 1_000 }), nodeId)
      },
      sharedHostEnabled: async () =>
        sharedHostEnabled(
          await this.clusterSettings('core-blocks', SharedHostSettingsSchema).get(),
        ),
      storeLoaded: () => store.isLoaded(),
      loadStore: async () => {
        await this.retiredRuns?.beforeLoad()
        await store.load()
        // what the rows could not give before is converted through the store that holds them now
        if (store.isLoaded()) void this.retiredRuns?.arm()
      },
    })
  }

  /**
   * Own the integration blocks hang their devices from.
   *
   * A block cannot: every integration read is gated on the installed-addon set
   * and `core-block-<uuid>` is never in it, so a block's get-or-create minted a
   * fresh invisible row on every start. `core-blocks` IS installed, so it does
   * this once here and a block names the result by id.
   *
   * Failure is a feature missing, not a boot failure — blocks that declare no
   * devices are unaffected, and the next boot converges.
   */
  private async declareBlocksIntegration(): Promise<string | null> {
    const api = this.ctx.api
    if (!api?.integrations || !api?.deviceManager) {
      this.ctx.logger.warn(
        'core-blocks: no integrations API — a block that declares a device will have nowhere to hang it',
      )
      return null
    }
    // Deliberately NOT caught here: `armBlocksIntegration` owns the retry, and
    // the failure this sees during boot is the transient one (`$core-caps` not
    // registered yet). Swallowing it into `null` would make the first, doomed
    // attempt look like a final answer.
    return reconcileBlocksIntegration(
      blocksIntegrationPorts({
        api,
        registry: this.ctx.kernel.capabilityRegistry,
        logger: this.ctx.logger.child('integration'),
        devices: this.ctx.kernel.devices,
        localNodeId: this.ctx.kernel.localNodeId,
        instances: () => this.requireBlocksInstances().toProvider(),
      }),
    )
  }

  /**
   * Reconcile now, after a write.
   *
   * The timer would get there on its own, but an operator who presses Save and
   * watches a block sit at `stopped` for fifteen seconds has been told nothing
   * happened. Deliberately NOT awaited by the cap method: converging forks a
   * process, and the write is already durable.
   */
  private convergeSoon(): void {
    void this.supervisor?.converge()
  }

  private requireBlocksInstances(): NonNullable<typeof this.blocksInstances> {
    if (this.blocksInstances === null) throw new Error('core-blocks: not initialized')
    return this.blocksInstances
  }

  private requireActions(): ActionsRuntime {
    if (this.actions === null) throw new Error('core-blocks: not initialized')
    return this.actions
  }

  /**
   * Remove the ledger rows whose block is gone. Armed, not awaited: it is
   * housekeeping and a failure leaves orphans, which the next boot retries —
   * the failure is on the record, never a boot failure.
   */
  private async sweepRunsLedger(): Promise<void> {
    const actions = this.actions
    const store = this.store
    if (actions === null || store === null) return
    try {
      await actions.ledger.sweep(async () => {
        const live = new Set<string>()
        for (const block of store.list()) live.add(automationOwner(block.id))
        for (const entry of await actions.service.listInternal()) live.add(actionOwner(entry.id))
        for (const sched of (await this.schedulers?.store.list()) ?? [])
          live.add(schedulerOwner(sched.id))
        return live
      })
    } catch (err: unknown) {
      this.ctx.logger.warn('runs ledger sweep failed — orphan rows stay until the next start', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  private requireStore(): CoreBlockStore {
    if (this.store === null) throw new Error('core-blocks: not initialized')
    return this.store
  }

  /**
   * Compile, or explain why not. Returns the emitted JS so a successful gate
   * can also extract `settingsSchema` without compiling twice.
   *
   * A missing transpiler REFUSES the write rather than waving it through: code
   * that reached disk uncompiled is code the runner will fail on, far from the
   * person who wrote it.
   */
  private async gate(input: Pick<CoreBlockInput, 'code' | 'files' | 'entry'>): Promise<string> {
    if (this.transpiler === null) {
      throw new Error('core-blocks: the compiler is unavailable — refusing to store unchecked code')
    }
    const normalized = normalizeCoreBlockWrite(input)
    const retired = [normalized.code, ...Object.values(normalized.files ?? {})]
      .map(retiredRunSaveRefusal)
      .find((reason) => reason !== null)
    if (retired !== undefined) {
      this.ctx.logger.warn('core block write refused: it holds a retired "Run for" action')
      throw new Error(`core-blocks: ${retired}`)
    }
    const source =
      normalized.files !== undefined
        ? { files: normalized.files, entry: normalized.entry }
        : normalized.code
    const result = await compileBlock(this.transpiler, source)
    if (!result.ok || result.js === undefined) {
      const where = result.line !== undefined ? ` (line ${result.line})` : ''
      throw new Error(
        `core-blocks: the code does not compile${where}: ${result.error ?? 'unknown'}`,
      )
    }
    return result.js
  }

  /** An automation whose condition names a service value that cannot be used is not saved. */
  private async requireServices(block: Pick<Partial<CoreBlockInput>, 'code' | 'name'>) {
    const check = serviceSaveCheckOver(() => this.ctx.api, this.ctx.logger)
    const { name } = block
    const problem = await check(serviceLeavesOfBlock(block), { kind: 'automation', name })
    if (problem !== null) throw new Error(`core-blocks: ${problem}`)
  }

  private requirePrefs(): BlockSettingsStore {
    if (this.prefs === null) throw new Error('core-blocks: not initialized')
    return this.prefs
  }

  /**
   * After a successful compile, cache the entry's `settingsSchema` export on
   * the block when the author did not set one by hand. Never overwrites an
   * explicit schema the editor already stored.
   */
  private async maybeCacheSettingsSchema(
    blockId: string,
    js: string,
    existingSchema: ConfigUISchema | undefined,
  ): Promise<CoreBlock | null> {
    if (existingSchema !== undefined) return null
    const schema = await extractSettingsSchema(js)
    if (schema === null) return null
    return this.requireStore().update(blockId, { settingsSchema: schema })
  }

  private buildProvider(): ICoreBlocksProvider {
    return {
      list: async () => ({ blocks: [...this.requireStore().list()] }),
      listServiceMentions: async (input) => {
        if (!isStampedAs(input, SERVICE_MENTIONS_CALLER)) {
          throw forbiddenError('only the services door asks what names a service')
        }
        return listServiceMentions(
          {
            blocks: () => {
              const store = this.requireStore()
              return { blocks: store.list(), complete: store.isComplete() }
            },
            schedulers: async () => {
              if (this.schedulers === null) throw new Error('core-blocks: not initialized')
              return this.schedulers.store.list()
            },
            actions: () => this.requireActions().store.read(),
            logger: this.ctx.logger.child('service-mentions'),
          },
          input.service,
        )
      },
      get: async ({ blockId }) => ({ block: this.requireStore().get(blockId) }),

      create: async ({ block, caller }) => {
        await this.requireServices(block)
        const js = await this.gate(block)
        let created = await this.requireStore().create(block, caller.userId)
        const withSchema = await this.maybeCacheSettingsSchema(
          created.id,
          js,
          created.settingsSchema,
        )
        if (withSchema !== null) created = withSchema
        void this.warnLegacyCustomizeShape(created)
        this.ctx.logger.info('core block created', {
          meta: { blockId: created.id, name: created.name, by: caller.userId },
        })
        this.convergeSoon()
        return { block: created }
      },

      update: ({ blockId, block, caller, expectedUpdatedAt }) =>
        this.guardedBlockWrite('update', blockId, expectedUpdatedAt, caller.userId, async () => {
          // Only when the SOURCE changed: re-compiling on a rename would fail a
          // rename because of a pre-existing error, which is not the operator's
          // problem at that moment.
          const sourceChanged =
            block.code !== undefined || block.files !== undefined || block.entry !== undefined
          let js: string | null = null
          if (sourceChanged) {
            const existing = this.requireStore().get(blockId)
            await this.requireServices({ code: block.code, name: block.name ?? existing?.name })
            js = await this.gate({
              code: block.code ?? existing?.code,
              files: block.files ?? existing?.files,
              entry: block.entry ?? existing?.entry,
            })
          }
          let updated = await this.requireStore().update(blockId, block)
          if (js !== null && block.settingsSchema === undefined) {
            const withSchema = await this.maybeCacheSettingsSchema(
              blockId,
              js,
              // Re-extract when source changed even if an old schema was cached —
              // the export may have changed with the code.
              undefined,
            )
            if (withSchema !== null) updated = withSchema
          }
          void this.warnLegacyCustomizeShape(updated)
          this.ctx.logger.info('core block updated', {
            meta: { blockId, by: caller.userId },
          })
          this.convergeSoon()
          return { block: updated }
        }),

      delete: ({ blockId, expectedUpdatedAt }) =>
        this.guardedBlockWrite('delete', blockId, expectedUpdatedAt, undefined, async () => {
          const existing = this.requireStore().get(blockId)
          const linkRefusal = linkContributionDeleteRefusal(existing)
          if (linkRefusal !== null) {
            const target = existing === null ? null : coreBlockComposition(existing)?.target
            const deviceId =
              target?.kind === 'existing'
                ? await this.deviceIdOfRef(target.device).catch(() => null)
                : null
            this.ctx.logger.warn('core block delete refused: it holds device-link contributions', {
              ...(deviceId === null ? {} : { tags: { deviceId } }),
              meta: { blockId, reason: linkRefusal },
            })
            throw new Error(linkRefusal)
          }
          await this.removeBlock(blockId, existing)
          return { success: true }
        }),

      setEnabled: ({ blockId, enabled, expectedUpdatedAt }) =>
        this.guardedBlockWrite('setEnabled', blockId, expectedUpdatedAt, undefined, async () => {
          const updated = await this.requireStore().update(blockId, { enabled })
          this.convergeSoon()
          return { block: updated }
        }),

      /**
       * Awaited, like a composition delete.
       *
       * `create`/`update` of a code block deliberately do not wait — the write is already
       * durable and converging forks a process. A restart has no durable half:
       * the whole thing IS the converge, so returning before it ran would hand
       * the operator the old status and read as "nothing happened".
       */
      restart: async ({ blockId }) => {
        const store = this.requireStore()
        const block = store.get(blockId)
        if (block === null) throw new Error(`core-blocks: no block "${blockId}"`)
        if (!block.enabled) {
          // Restarting a disabled block would stop nothing and start nothing.
          // Saying so beats a button that appears to work.
          throw new Error(
            `core-blocks: "${block.name}" is disabled — enable it instead of restarting it`,
          )
        }
        if (this.supervisor === null) {
          throw new Error(
            'core-blocks: no block supervisor runs on this node — nothing here can restart a block',
          )
        }
        this.ctx.logger.info('core block restart requested', {
          meta: { blockId, name: block.name },
        })
        await this.supervisor.restart(blockId)
        return { block: store.get(blockId) ?? block }
      },

      compile: async (input: CoreBlockCompileInput) => {
        if (this.transpiler === null) {
          return {
            ok: false,
            error: 'the compiler is unavailable on this node',
          }
        }
        const source =
          input.files !== undefined
            ? { files: input.files, entry: input.entry }
            : (input.code ?? '')
        const { js: _js, ...verdict } = await compileBlock(this.transpiler, source)
        return verdict
      },

      getBlockSettings: async ({ blockId }) => {
        const block = this.requireStore().get(blockId)
        if (block === null) return null
        const schema = block.settingsSchema
        if (schema === undefined) return null
        // Markers, never values: a password reads as a "set" view (D789).
        const stored = await this.requirePrefs().readStored(blockId)
        return hydrateSchema(schema, stored, { inlineSecretsAsViews: true })
      },

      updateBlockSettings: async ({ blockId, patch }) => {
        const block = this.requireStore().get(blockId)
        if (block === null) throw new Error(`core-blocks: no block "${blockId}"`)
        await this.requirePrefs().mergeValues(blockId, block.settingsSchema, patch)
        return { success: true as const }
      },

      migrateRawSecrets: async ({ apply }) =>
        this.requirePrefs().migrateRawSecrets(
          this.requireStore()
            .list()
            .map((b) => ({ id: b.id, settingsSchema: b.settingsSchema })),
          apply,
        ),

      getTypeDefs: async () => {
        // Read once and held: 344 files off disk per keystroke would be absurd,
        // and they cannot change without the process restarting.
        this.typeDefs ??= await loadBlockTypeDefs(this.ctx.logger)
        return {
          libs: this.typeDefs.map((l) => ({
            filePath: l.filePath,
            content: l.content,
          })),
        }
      },

      ...this.requireActions().runsApi,

      runNow: async (input) =>
        requestAutomationRun(
          {
            block: this.requireStore().get(input.blockId),
            eventBus: this.ctx.eventBus,
            ledger: this.requireActions().ledger,
            logger: this.ctx.logger,
            notRunning: this.supervisor?.notRunningReason(input.blockId) ?? null,
          },
          input,
        ),

      ...this.sharedCompositionApi(),

      listTemplateInstances: async ({ templateId, deviceId }) => ({
        instances: [...listTemplateInstances(this.requireStore().list(), templateId, deviceId)],
      }),

      getCapLinks: async ({ deviceId }) => this.sharedCapLinks().read(deviceId),
      migrateCapLinks: async ({ dryRun }) => this.sharedCapLinks().migrate(dryRun),
    }
  }

  private capLinks: CapLinksService | null = null

  /** Whole-capability links (D1076): the read and the one-off migration, over `ctx.api`. */
  private sharedCapLinks(): CapLinksService {
    this.capLinks ??= this.buildCapLinks()
    return this.capLinks
  }

  private buildCapLinks(): CapLinksService {
    const requireApi = (): AddonApi => {
      const api = this.ctx.api
      if (!api) throw new Error('core-blocks: no ctx.api on this node — cap links cannot be read')
      return api
    }
    const store = this.requireStore()
    const compositions = this.sharedCompositionApi()
    const lookupCap = buildCapabilityLookup(ALL_CAPABILITY_DEFINITIONS)
    return new CapLinksService({
      blocks: () => (store.isLoaded() ? store.list() : null),
      refOfDevice: async (deviceId) => {
        const found = await requireApi().deviceManager.getDevice.query({
          deviceId,
        })
        return found === null ? null : { addonId: found.addonId, stableId: found.stableId }
      },
      deviceIdOf: (ref) => this.deviceIdOfRef(ref),
      hostFieldsOf: (cap) => topLevelFieldsOf(cap, lookupCap),
      rewrite: async (block, composition) => {
        const { block: updated } = await compositions.updateComposition({
          blockId: block.id,
          expectedUpdatedAt: block.updatedAt,
          block: { composition },
          caller: { userId: 'cap-links-migration', isAdmin: true },
        })
        return updated
      },
      logger: this.ctx.logger.child('cap-links'),
    })
  }

  private sharedCompositionApi(): CompositionApi {
    return this.sharedCompositionWrites().api
  }

  private sharedCompositionWrites(): CompositionWrites {
    this.compositionWrites ??= this.buildCompositionWrites()
    return this.compositionWrites
  }

  /** The device id of a composition target ref; null when no row carries it. */
  private async deviceIdOfRef(ref: CompositionSourceRef): Promise<number | null> {
    const api = this.ctx.api
    if (!api)
      throw new Error('core-blocks: no ctx.api on this node — the device cannot be resolved')
    const rows = await api.deviceManager.listAll.query({
      addonId: ref.addonId,
      projection: 'slim',
    })
    return rows.find((r) => r.stableId === ref.stableId)?.id ?? null
  }

  /**
   * Delete a block's records and release a composition's claims. The caller has already
   * judged whether the block may go (the operator's delete refuses a block that holds
   * link contributions; the link reconciler removes one it has just emptied).
   */
  private async removeBlock(blockId: string, existing: CoreBlock | null): Promise<void> {
    const composition = existing !== null && coreBlockComposition(existing) !== null
    await this.requireStore().delete(blockId)
    await this.requirePrefs().delete(blockId)
    await this.requireActions().ledger.delete(automationOwner(blockId))
    // A composition's claims must be gone before this returns: the next
    // create for the same device would otherwise be refused for good.
    // A code block's runner is stopped by the converge, which forks nothing
    // the caller has to wait on.
    if (composition && this.supervisor === null) {
      this.ctx.logger.error('composition deleted but no supervisor can release its claims', {
        meta: { blockId },
      })
      throw new Error(
        `core-blocks: "${blockId}" was deleted but no supervisor runs here — its claims were not released`,
      )
    }
    if (composition && this.supervisor !== null) {
      const unreleased = await this.supervisor.retireComposition(blockId)
      if (unreleased.length > 0) {
        for (const claim of unreleased) {
          this.ctx.logger.error('composition deleted but its claim was not released', {
            tags: { deviceId: claim.deviceId },
            meta: {
              blockId,
              cap: claim.capName,
              owner: claim.owner,
              error: claim.error,
            },
          })
        }
        const detail = unreleased
          .map((claim) => `${claim.capName} on device ${claim.deviceId}: ${claim.error}`)
          .join('; ')
        throw new Error(
          `core-blocks: "${blockId}" was deleted but its claims were not released — ${detail}`,
        )
      }
    } else {
      this.convergeSoon()
    }
  }

  /** The schedulers as the removal hook reads and rewrites them (the store, then an engine reload). */
  private removalSchedulers(logger: IScopedLogger): SchedulerDevices {
    const runtime = this.schedulers
    if (runtime === null) throw new Error('core-blocks: the schedulers are not built yet')
    return createSchedulerDevices({
      store: runtime.store,
      reload: () => runtime.engine.reload(),
      logger: logger.child('schedulers'),
    })
  }

  /**
   * The `device-removal-hook` (D865, #706): a deleted device retires the composition
   * it owned and drops itself from the triggers that name it. Caught up from
   * device-manager's tombstones at start and periodically.
   */
  private armDeviceRemoval(): IDeviceRemovalHookProvider {
    const records = this.ctx.records
    if (records === undefined) throw new Error('core-blocks needs ctx.records on the hub')
    const composed = recordsComposedDevices(records.kind(coreBlocksRecordKinds['composed-devices']))
    const log = this.ctx.logger.child('device-removal')
    const learn = async (): Promise<void> => {
      const api = this.ctx.api
      if (!api) {
        log.warn(
          'composed devices not read — no ctx.api on this node, the removal mapping is stale',
        )
        return
      }
      try {
        await composed.learn(
          await api.deviceManager.listAll.query({
            addonId: COMPOSER_ADDON_ID,
            projection: 'slim',
          }),
        )
      } catch (error: unknown) {
        log.warn('composed devices unreadable, the stored removal mapping kept', {
          meta: {
            error: error instanceof Error ? error.message : String(error),
          },
        })
      }
    }
    const requireRemovalApi = (): AddonApi => {
      const api = this.ctx.api
      if (!api) throw new Error('core-blocks: no ctx.api on this node — the device cannot be read')
      return api
    }
    const store = this.requireStore()
    const baseHook = createCoreBlocksRemovalHook({
      blocks: () => store.list(),
      composed,
      removeBlock: (blockId, existing) => this.removeBlock(blockId, existing),
      retireClaims: (blockId) => this.retireClaimsOf(blockId),
      saveCode: (blockId, code) => this.saveGeneratedCode(blockId, code),
      refOfDevice: async (deviceId) => {
        const found = await requireRemovalApi().deviceManager.getDevice.query({ deviceId })
        return found === null ? null : { addonId: found.addonId, stableId: found.stableId }
      },
      rewriteComposition: async (block, composition, postFold) => {
        await this.sharedCompositionWrites().repoint.repointComposition({
          blockId: block.id,
          expectedUpdatedAt: block.updatedAt,
          composition,
          ...(postFold === undefined ? {} : { postFold }),
        })
      },
      checkComposition: async (block, composition, postFold, leaving) => {
        await this.sharedCompositionWrites().repoint.checkRepoint({
          blockId: block.id,
          expectedUpdatedAt: block.updatedAt,
          composition,
          ...(postFold === undefined ? {} : { postFold }),
          leaving,
        })
      },
      actions: this.requireActions().store,
      schedulers: this.removalSchedulers(log),
      templatePayload: async (templateId) => {
        const runtime = this.remoteRuntime
        // Not ready is not "no such template": it throws, so the caller retries instead of
        // reading a missing template (planning#1464).
        if (runtime === null) throw new Error('the template store is not ready yet')
        const record = await runtime.templates.get({ id: templateId })
        const parsed = AutomationTemplatePayloadSchema.safeParse(record?.payload)
        return parsed.success ? parsed.data : null
      },
      logger: log,
    })
    const hook = withDaylightUse(this.withClimateWindowRemoval(baseHook), this.requireDaylight())
    // A burst of registrations (boot) is ONE read, a moment after the last one.
    let pending: ReturnType<typeof setTimeout> | null = null
    this.subscribe({ category: EventCategory.DeviceRegistered }, () => {
      if (pending !== null) clearTimeout(pending)
      pending = setTimeout(() => {
        pending = null
        void learn()
      }, REMOVAL_LEARN_DEBOUNCE_MS)
      pending.unref?.()
    })
    // The mapping is read BEFORE the first reconcile pass, so a tombstone of a
    // device deleted while this addon was down finds its owner.
    let disarm: (() => void) | null = null
    let disposed = false
    void learn().finally(() => {
      if (disposed) return
      disarm = armRemovalReconcile({
        api: this.ctx.api,
        logger: this.ctx.logger,
        remove: (input) => hook.onDeviceRemoved(input),
      })
    })
    this.ctx.addDisposer(() => {
      disposed = true
      if (pending !== null) clearTimeout(pending)
      disarm?.()
    })
    return hook
  }

  /** Release the claims of a composition whose block is already gone; throws when one stays. */
  private async retireClaimsOf(blockId: string): Promise<void> {
    if (this.supervisor === null) {
      throw new Error(`core-blocks: no supervisor runs here — the claims of "${blockId}" stay`)
    }
    const unreleased = await this.supervisor.retireComposition(blockId)
    if (unreleased.length > 0) {
      throw new Error(
        `core-blocks: the claims of "${blockId}" were not released — ${unreleased
          .map((c) => `${c.capName} on device ${c.deviceId}: ${c.error}`)
          .join('; ')}`,
      )
    }
  }

  /**
   * The Customize features identity links contribute (D1063). A pass runs on
   * every `identity-link.created` / `.lost`, once now, and — until a pass has
   * read the links (device-manager answers only once it has booted) — on each
   * device registration. No timer.
   */
  private armLinkContributions(): void {
    const requireApi = (): AddonApi => {
      const api = this.ctx.api
      if (!api)
        throw new Error('core-blocks: no ctx.api on this node — identity links cannot be read')
      return api
    }
    const compositions = this.sharedCompositionApi()
    const store = this.requireStore()
    const caller = linkReconcilerCaller()
    const links = new LinkContributionReconciler({
      listLinks: () => requireApi().deviceManager.listIdentityLinks.query({}),
      deviceIdOf: (ref) => this.deviceIdOfRef(ref),
      boundCaps: async (deviceId) =>
        (await requireApi().deviceManager.getBindings.query({ deviceId })).entries.map(
          (e) => e.capName,
        ),
      blocks: () => (store.isLoaded() ? store.list() : null),
      create: async (host, features) => {
        await compositions.createComposition({
          block: {
            enabled: true,
            composition: {
              target: { kind: 'existing', device: host },
              features: [...features],
            },
          },
          caller,
        })
      },
      update: async (block, composition) => {
        await compositions.updateComposition({
          blockId: block.id,
          expectedUpdatedAt: block.updatedAt,
          block: { composition },
          caller,
        })
      },
      remove: async (block) => {
        await this.removeBlock(block.id, block)
      },
      logger: this.ctx.logger.child('identity-links'),
    })
    this.subscribe({ category: EventCategory.IdentityLinkCreated }, () => links.requestPass())
    this.subscribe({ category: EventCategory.IdentityLinkLost }, () => links.requestPass())
    this.subscribe({ category: EventCategory.DeviceRegistered }, () => {
      if (!links.hasAnswered()) links.requestPass()
    })
    // A contribution whose source was not up is tried again when that device comes.
    this.subscribe({ category: EventCategory.DeviceRegistered }, (event) => {
      links.deviceChanged(event.data.deviceId)
    })
    this.subscribe({ category: EventCategory.DeviceBindingsChanged }, (event) => {
      links.deviceChanged(event.data.deviceId)
    })
    this.ctx.addDisposer(() => links.stop())
    this.linkContributions = links
    links.requestPass()
  }

  /**
   * The composition methods (D659), flat. Sources and existing targets are read
   * over `ctx.api` at SAVE time — one slim listing per owning addon, one binding
   * read per found device — and a read that fails refuses the save rather than
   * skipping it.
   */
  private buildCompositionWrites(): CompositionWrites {
    const requireApi = (): AddonApi => {
      const api = this.ctx.api
      if (!api)
        throw new Error('core-blocks: no ctx.api on this node — compositions cannot be read')
      return api
    }
    return buildCompositionWrites({
      store: this.requireStore(),
      describe: (sources, targets, unionReads) =>
        describeCompositionSources(
          {
            listByAddon: async (addonId) => {
              const rows = await requireApi().deviceManager.listAll.query({
                addonId,
                projection: 'slim',
              })
              return rows.map((row) => ({
                id: row.id,
                stableId: row.stableId,
                type: row.type,
                ...(row.role === undefined ? {} : { role: row.role }),
                ...(row.sourceInfo?.quantity === undefined
                  ? {}
                  : { quantity: row.sourceInfo.quantity }),
              }))
            },
            bindings: async (deviceId) =>
              (await requireApi().deviceManager.getBindings.query({ deviceId })).entries,
            // A union field is a top-level leaf (`control.value`); a dotted path reads as unknown.
            readField: async (deviceId, cap, fieldPath) => {
              const slice = await requireApi().deviceState.getCapSlice.query({
                deviceId,
                capName: cap,
                confirmed: true,
              })
              return slice === null ? undefined : slice[fieldPath]
            },
          },
          sources,
          targets,
          unionReads,
        ),
      lookupCap: buildCapabilityLookup(ALL_CAPABILITY_DEFINITIONS),
      composerStates: async (blockIds) =>
        (
          await requireApi().composer.getStates.query({
            blockIds: [...blockIds],
          })
        ).states,
      convergeSoon: () => {
        this.convergeSoon()
        this.seedLockDoorGate()
      },
      // An operator write of a customization re-derives the link contributions (D1063).
      compositionWritten: () => this.linkContributions?.requestPass(),
      helperReferences: this.helperReferencePorts(),
      convergeForClaims: () => {
        if (this.supervisor === null) {
          return Promise.reject(
            new Error(
              'core-blocks: no block supervisor runs on this node — claims cannot be released',
            ),
          )
        }
        return this.supervisor.convergeForClaims()
      },
      runningProposal: {
        listSeries: (deviceId) => requireApi().deviceHistory.listSeries.query({ deviceId }),
        query: (input) =>
          requireApi().deviceHistory.query.query({
            deviceId: input.deviceId,
            key: input.key,
            from: input.from,
            to: input.to,
            resolution: input.resolution,
            maxPoints: input.maxPoints,
          }),
        retention: async () =>
          historyRetentionFromSettings(
            await requireApi().addonSettingsRaw.getGlobal.query({
              addonId: 'device-history',
            }),
          ),
        now: () => Date.now(),
        logger: this.ctx.logger.child('running-proposal'),
      },
      logger: this.ctx.logger.child('compositions'),
      readComposedDeviceNames: async () =>
        readComposedDeviceNames({
          listPersistedByAddon: async (addonId) =>
            requireApi().deviceManager.listPersistedByAddon.query({ addonId }),
        }),
      writeComposedDeviceName: (blockId, name) =>
        writeComposedDeviceName(
          {
            listPersistedByAddon: async (addonId) =>
              requireApi().deviceManager.listPersistedByAddon.query({
                addonId,
              }),
            setOperatorName: async (deviceId, deviceName) => {
              await requireApi().deviceManager.setName.mutate({
                deviceId,
                name: deviceName,
              })
            },
          },
          this.ctx.logger.child('compositions'),
          blockId,
          name,
        ),
      capabilityDefinitions: ALL_CAPABILITY_DEFINITIONS,
    })
  }
}

/**
 * The process plane, over the kernel's cluster broker.
 *
 * `$process.*` is the SAME infrastructure every addon runner uses — no new
 * Moleculer action, no second spawner, no parallel supervisor. That is the
 * whole point: a block gets fork, the UDS `ctx`, `CrashSupervisor` (D6) and
 * `execution.placement` because it is spawned exactly like an addon.
 */
function createBrokerProcessHost(broker: IClusterBroker): BlockProcessHost {
  return {
    list: async () => {
      const procs = await broker.call<undefined, readonly { name: string; state: string }[]>(
        '$process.list',
      )
      // `$process.list` is an untyped infra boundary; `state` is narrowed by
      // the supervisor's own state map, which treats an unknown value as
      // "not a state I act on".
      return procs as readonly BlockRunnerSnapshot[]
    },
    spawn: async ({ runnerId, addonId, addonDir }) => {
      await broker.call('$process.spawnRunner', {
        runnerId,
        addons: [{ addonId, addonDir }],
      })
    },
    stop: async (runnerId) => {
      await broker.call('$process.stop', { name: runnerId })
    },
  }
}

/**
 * Load esbuild lazily, and PROVE IT WORKS before trusting it.
 *
 * Returns null — never throws — so a node without a usable compiler still
 * boots, with the compile gate refusing writes rather than the node refusing
 * to start.
 *
 * The probe is not defensive decoration. On the live hub, 2026-08-08, the
 * import succeeded and `transform()` threw *"The esbuild JavaScript API cannot
 * be bundled"* (it had been inlined into `@dominevo/server/system`'s dist, so it could
 * no longer find its own native binary). Importing successfully was therefore
 * NOT evidence the compiler worked — and because the failure arrived at
 * transform time, every save came back as
 * `core-blocks: the code does not compile: …`, which blames the author for a
 * broken node. Nobody could have written source that passed. One transform at
 * boot converts that into the honest answer the rest of this file already
 * gives: the compiler is unavailable here.
 */
async function loadTranspiler(logger: IScopedLogger): Promise<BlockTranspiler | null> {
  try {
    const mod: unknown = await import('esbuild')
    const transform = (mod as { transform?: unknown }).transform
    const build = (mod as { build?: unknown }).build
    if (typeof transform !== 'function' || typeof build !== 'function') return null
    const transpiler: BlockTranspiler = {
      build: async (options) => {
        const result = (await (build as (o: typeof options) => Promise<BlockBundleResult>)(
          options,
        )) as BlockBundleResult
        return { errors: result.errors, ...(result.metafile ? { metafile: result.metafile } : {}) }
      },
    }
    // The probe (see above): one transform proves esbuild reaches its native binary.
    await (
      transform as (
        code: string,
        o: { loader: 'ts'; format: 'esm'; target: string },
      ) => Promise<unknown>
    )('export default 0', { loader: 'ts', format: 'esm', target: 'node22' })
    return transpiler
  } catch (err) {
    logger.warn('core-blocks: esbuild unusable — code cannot be compiled on this node', {
      meta: { error: err instanceof Error ? err.message : String(err) },
    })
    return null
  }
}

export type { CoreBlock }

/** The manufacturer a driver recorded in the device's identity blob, or `null`. */
function manufacturerOf(
  metadata: Readonly<Record<string, unknown>> | null | undefined,
): string | null {
  const value = metadata?.['manufacturer']
  return typeof value === 'string' && value.trim() !== '' ? value : null
}
