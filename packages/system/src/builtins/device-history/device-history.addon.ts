/**
 * device-history — the ONE mechanism for numeric history (D850). Hub-only, its
 * own runner (not grouped, D29): it writes through the settings door into
 * `history.db`, a file with its own serving thread (D851), so a slow rollup can
 * never queue behind — or in front of — configuration reads.
 *
 * This shell only wires: the capability provider, the bus subscription, the
 * timers and the retention settings. The engine is {@link HistoryRuntime}.
 *
 * Boot waits for `onHubReachable` — the settings door and the device manager
 * are hub capabilities, and a forked runner cannot call them from
 * `onInitialize`. Until then the provider answers "starting" rather than an
 * empty history (an unanswered query is not an empty one, D315).
 *
 * Readiness follows the STORE, not the registration: the provider registers at
 * `onInitialize`, but `ready` is emitted only once the runtime is open in
 * `onHubReachable` (`autoEmitReadiness` is off). Producers declare their
 * series on `ready`; the automatic emit at registration sent every one of
 * them into "device-history is starting" on each boot (`.50`, 1.2.607:
 * metrics-native and pipeline-analytics).
 */
import {
  armRemovalReconcile,
  BaseAddon,
  type ConfigUISchema,
  type DeviceType,
  deviceHistoryCapability,
  deviceRemovalHookCapability,
  retentionSourceCapability,
  deviceRunsCapability,
  deviceTransitionsCapability,
  EventCategory,
  emitReadiness,
  HISTORY_CATALOG,
  HISTORY_ITEM_CATALOG,
  type IDeviceHistoryProvider,
  type IDeviceRunsProvider,
  type IDeviceTransitionsProvider,
  isReadingQuantity,
  type IDeviceRemovalHookProvider,
  nodeRemovalHookCapability,
  type IRetentionSourceProvider,
  type ProviderRegistration,
  type CapCaller,
  type DeviceHistoryQueryResult,
  type DeviceHistorySeriesInfo,
  ownerInChain,
  forbiddenError,
  mayReadPositions,
  positionPastCut,
} from '@dominevo/types'
import { randomUUID } from 'node:crypto'
import { parseConfirmedStateChanged } from '../shared/device-state-changed.js'
import type { SnapshotMap } from './capture/capture-engine.js'
import { isPositionKey } from './position-series.js'
import { DEFAULT_RETENTION, type RetentionPolicy } from './retention/retention.js'
import { createNodeRemovalHook } from './node-removal.js'
import { HistoryRuntime } from './runtime/history-runtime.js'
import { DeviceRunsService } from './runs/device-runs-service.js'
import { DerivedChanges } from './transitions/derived-changes.js'
import { EventFiresLedger } from './transitions/event-fires-ledger.js'
import { LockOperationsLedger } from './transitions/lock-operations-ledger.js'
import { HistoryChangePort } from './transitions/history-change-port.js'
import { TransitionsService } from './transitions/transitions-service.js'
import { parseRawOverride, readRawOverrides } from './retention/device-raw-overrides.js'
import { deviceHistoryKnobs } from './retention/retention-knobs.js'
import { energyKwhFromHistory } from './runs/energy-from-history.js'
import { UNRAID_ADDON_ID, type LegacyScale, unraidInformationScale } from './store/series-scale.js'

export interface DeviceHistoryConfig extends Record<string, unknown> {
  /** Raw points of a continuous series (`gauge`, `counter`). */
  rawDays: number
  /** Raw points of a discrete series (`boolean`, `enum`). */
  rawDiscreteDays: number
  fiveMinuteDays: number
  hourDays: number
  /** `0` keeps the daily tier forever. */
  dayDays: number
  /** Days a device transition is kept. */
  transitionDays: number
}

/** Whose series a read was about: a device, or a node by its id. */
type ReadSubject = { readonly deviceId: number } | { readonly forNodeId: string }

const DEFAULT_CONFIG: DeviceHistoryConfig = {
  rawDays: DEFAULT_RETENTION.rawDays,
  rawDiscreteDays: DEFAULT_RETENTION.rawDiscreteDays,
  fiveMinuteDays: DEFAULT_RETENTION.fiveMinuteDays,
  hourDays: DEFAULT_RETENTION.hourDays,
  dayDays: 0,
  transitionDays: DEFAULT_RETENTION.transitionDays,
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A position series as someone who may read it from `cut` on sees it; none when all of it is older. */
function seriesFrom(series: DeviceHistorySeriesInfo, cut: number): DeviceHistorySeriesInfo[] {
  if (!isPositionKey(series.key)) return [series]
  if (series.lastTs < cut) return []
  return [{ ...series, firstTs: Math.max(series.firstTs, cut) }]
}

/** Not an administrator, nor an addon's own call (which has no caller). */
function isPerson(caller: CapCaller | undefined): boolean {
  return caller !== undefined && !caller.isAdmin
}

/** The caller the transport stamped (never in an input schema); `null` when unstamped. */
export function callerOf(input: unknown): string | null {
  if (!isRecord(input)) return null
  const raw = input['callerAddonId']
  return typeof raw === 'string' && raw.length > 0 ? raw : null
}

function positiveOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

export class DeviceHistoryAddon extends BaseAddon<DeviceHistoryConfig> {
  private runtime: HistoryRuntime | null = null
  private unsubscribe: (() => void) | null = null
  private removalHook: IDeviceRemovalHookProvider | null = null
  private runsProvider: IDeviceRunsProvider | null = null
  private runs: DeviceRunsService | null = null
  private transitions: TransitionsService | null = null
  private fires: EventFiresLedger | null = null
  private lockOps: LockOperationsLedger | null = null
  private unsubscribeFires: (() => void) | null = null

  /** This instance's readiness generation (the base class keeps its own private). */
  private readonly readinessGeneration: string = `device-history-${Date.now().toString(36)}`

  constructor() {
    super({ ...DEFAULT_CONFIG })
  }

  /** `ready` is the store being open, emitted by {@link emitStoreReadiness}. */
  protected override get autoEmitReadiness(): boolean {
    return false
  }

  /** Readiness of both provided caps, on the bare node this runner belongs to. */
  private emitStoreReadiness(state: 'starting' | 'ready' | 'down'): void {
    const ctx = this.ctxIfReady
    if (ctx === null) return
    const raw = ctx.kernel?.localNodeId ?? 'hub'
    const nodeId = raw.includes('/') ? (raw.split('/')[0] ?? raw) : raw
    for (const capName of [
      deviceHistoryCapability.name,
      deviceRunsCapability.name,
      deviceTransitionsCapability.name,
      deviceRemovalHookCapability.name,
    ]) {
      try {
        emitReadiness(ctx.eventBus, {
          capName,
          scope: { type: 'node', nodeId },
          state,
          generation: this.readinessGeneration,
          sourceNodeId: nodeId,
        })
      } catch (err: unknown) {
        ctx.logger.warn('device-history: readiness not emitted', {
          meta: {
            capName,
            state,
            error: err instanceof Error ? err.message : String(err),
          },
        })
      }
    }
  }

  private retention(): RetentionPolicy {
    const c = this.config
    return {
      rawDays: positiveOr(c.rawDays, DEFAULT_RETENTION.rawDays),
      rawDiscreteDays: positiveOr(c.rawDiscreteDays, DEFAULT_RETENTION.rawDiscreteDays),
      fiveMinuteDays: positiveOr(c.fiveMinuteDays, DEFAULT_RETENTION.fiveMinuteDays),
      hourDays: positiveOr(c.hourDays, DEFAULT_RETENTION.hourDays),
      dayDays: positiveOr(c.dayDays, 0) > 0 ? c.dayDays : null,
      transitionDays: positiveOr(c.transitionDays, DEFAULT_RETENTION.transitionDays),
    }
  }

  /** Unraid array counters still stored in GiB. A failed listing throws to the caller. */
  private async legacyScales(): Promise<readonly LegacyScale[]> {
    const devices = await this.ctx.api.deviceManager.listAll.query({})
    const scales: LegacyScale[] = []
    for (const device of devices) {
      if (device.addonId !== UNRAID_ADDON_ID) continue
      const entityKey = device.config['entityKey']
      if (typeof entityKey !== 'string') continue
      const scale = unraidInformationScale(device.id, entityKey)
      if (scale !== null) scales.push(scale)
    }
    return scales
  }

  /**
   * What `caller` may read of the positions of a device: `false` = nothing ({@link mayReadPositions},
   * the rule of the stays), else from when on ({@link positionPastCut}; `null` = all of them).
   * Read from the hub every time, never kept: an owner read that fails fails the query.
   */
  private async positionCut(
    deviceId: number,
    caller: CapCaller | undefined,
  ): Promise<number | null | false> {
    if (caller === undefined || caller.isAdmin) return null
    const { ownerUserId, since } = await ownerInChain(
      (id) => this.ctx.api.deviceManager.getDevice.query({ deviceId: id }),
      deviceId,
    )
    return mayReadPositions(caller, ownerUserId) && positionPastCut(caller, since)
  }

  private requireRuntime(): HistoryRuntime {
    if (this.runtime === null) {
      throw new Error('device-history is starting — the history store is not open yet')
    }
    return this.runtime
  }

  private requireRuns(): IDeviceRunsProvider {
    if (this.runsProvider === null) {
      throw new Error('device-runs is starting — the run ledger is not open yet')
    }
    return this.runsProvider
  }

  private requireTransitions(): TransitionsService {
    if (this.transitions === null) {
      throw new Error('device-transitions is starting — the transition ledger is not open yet')
    }
    return this.transitions
  }

  /** A read too long for its points answers its newest part only (`truncated`): said once per read. */
  private logCutRead(
    read: ReadSubject,
    asked: { readonly key: string; readonly maxPoints: number },
    result: DeviceHistoryQueryResult,
  ): void {
    if (!result.truncated) return
    this.ctx.logger.info('device-history: a read was cut to its newest points', {
      ...('deviceId' in read ? { tags: { deviceId: read.deviceId } } : {}),
      meta: {
        ...('deviceId' in read ? {} : { forNodeId: read.forNodeId }),
        key: asked.key,
        resolution: result.resolution,
        maxPoints: asked.maxPoints,
        series: result.series.length,
        points: result.series.reduce((sum, s) => sum + s.points.length, 0),
      },
    })
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const provider: IDeviceHistoryProvider = {
      listSeries: async ({ deviceId, caller }) => {
        const series = await this.requireRuntime().query.listSeries(
          { kind: 'device', deviceId },
          isPerson(caller),
        )
        if (!series.some((s) => isPositionKey(s.key))) return series
        const cut = await this.positionCut(deviceId, caller)
        if (cut === false) return series.filter((s) => !isPositionKey(s.key))
        return cut === null ? series : series.flatMap((s) => seriesFrom(s, cut))
      },
      listNodeSeries: async (input) =>
        this.requireRuntime().query.listSeries({
          kind: 'node',
          nodeId: input.forNodeId,
        }),
      query: async ({ deviceId, caller, ...window }) => {
        const cut = isPositionKey(window.key) ? await this.positionCut(deviceId, caller) : null
        if (cut === false) throw forbiddenError('the positions of a device are read by its owner')
        const result = await this.requireRuntime().query.query({
          ...window,
          subject: { kind: 'device', deviceId },
          forPerson: isPerson(caller),
          ...(cut === null ? {} : { notBefore: cut }),
        })
        this.logCutRead({ deviceId }, window, result)
        return result
      },
      queryNode: async ({ forNodeId, ...window }) => {
        const result = await this.requireRuntime().query.query({
          ...window,
          subject: { kind: 'node', nodeId: forNodeId },
        })
        this.logCutRead({ forNodeId }, window, result)
        return result
      },
      queryMany: async (input) => {
        const results = await this.requireRuntime().query.queryMany(input)
        input.items.forEach((item, i) => {
          const entry = results[i]
          if (entry?.ok !== true) return
          this.logCutRead(
            'deviceId' in item ? { deviceId: item.deviceId } : { forNodeId: item.forNodeId },
            { key: item.key, maxPoints: input.maxPoints },
            entry.result,
          )
        })
        return { results }
      },
      declareSeries: async (input) =>
        this.requireRuntime().ingest.declareSeries(callerOf(input), input),
      record: async (input) => this.requireRuntime().ingest.record(callerOf(input), input.points),
      recordCapSamples: async (input) =>
        this.requireRuntime().capture.backfill(
          input.deviceId,
          input.capName,
          input.samples,
          Date.now(),
        ),
      recordBuckets: async (input) =>
        this.requireRuntime().ingest.recordBuckets(callerOf(input), input.buckets),
      getDeviceEnabled: async (input) => ({
        enabled: this.requireRuntime().isEnabled(input.deviceId),
      }),
      setDeviceEnabled: async (input) => ({
        enabled: await this.requireRuntime().setEnabled(input.deviceId, input.enabled),
      }),
      getStatus: async () => this.requireRuntime().status(),
      listOrphanSeries: async () => this.requireRuntime().listOrphans(),
      deleteSeriesRange: async (input) => this.requireRuntime().deleteSeriesRange(input),
      deleteOrphanSeries: async (input) => ({
        results: await this.requireRuntime().deleteOrphans(input.seriesIds),
      }),
    }
    const runsFacade: IDeviceRunsProvider = {
      listRuns: async (input) => this.requireRuns().listRuns(input),
      getRun: async (input) => this.requireRuns().getRun(input),
      getCurrentRun: async (input) => this.requireRuns().getCurrentRun(input),
    }
    const transitionsFacade: IDeviceTransitionsProvider = {
      listTransitions: async (input) => this.requireTransitions().list(input),
      getTransition: async (input) => this.requireTransitions().get(input),
      listRecentTransitions: async (input) => this.requireTransitions().listRecent(input),
      record: async (input) => this.requireTransitions().record(callerOf(input), input.transitions),
      getStatus: async () => this.requireTransitions().status(),
      listLockPrincipals: async (input) =>
        this.requireTransitions().listLockPrincipals(input.deviceId),
    }
    const retentionSource: IRetentionSourceProvider = {
      listRetentionKnobs: async (input) => {
        const deviceId = input.deviceId
        const stored =
          deviceId === undefined ? undefined : await this.ctx.settings?.readDeviceStore(deviceId)
        return deviceHistoryKnobs(
          this.retention(),
          deviceId,
          stored === undefined ? undefined : parseRawOverride(stored),
        )
      },
    }
    this.emitStoreReadiness('starting')
    this.ctx.logger.info(
      'Initialized — device-history provider registered (store opens on hub link)',
    )
    const removalHook: IDeviceRemovalHookProvider = {
      onDeviceRemoved: async (input) => {
        const { series } = await this.requireRuntime().removeDevice(input.deviceId)
        const deviceRuns = (await this.runs?.removeDevice(input.deviceId)) ?? 0
        const deviceTransitions = (await this.transitions?.removeDevice(input.deviceId)) ?? 0
        const deviceEventFires = (await this.fires?.removeDevice(input.deviceId)) ?? 0
        const deviceLockOperations = (await this.lockOps?.removeDevice(input.deviceId)) ?? 0
        if (
          series > 0 ||
          deviceRuns > 0 ||
          deviceTransitions > 0 ||
          deviceEventFires > 0 ||
          deviceLockOperations > 0
        ) {
          this.ctx.logger.info('device-history: removed the history of a deleted device', {
            tags: { deviceId: input.deviceId },
            meta: {
              counts: {
                series,
                deviceRuns,
                deviceTransitions,
                deviceEventFires,
                deviceLockOperations,
              },
              deletedAt: input.deletedAt,
            },
          })
        }
        return {
          counts: {
            series,
            deviceRuns,
            deviceTransitions,
            deviceEventFires,
            deviceLockOperations,
          },
        }
      },
      listDeviceData: async () => [
        ...[...this.requireRuntime().seriesByDevice()].map(([deviceId, count]) => ({
          store: 'series',
          deviceId,
          count,
        })),
        ...((await this.runs?.countByDevice()) ?? []).map(({ deviceId, count }) => ({
          store: 'runs',
          deviceId,
          count,
        })),
        ...((await this.transitions?.countByDevice()) ?? []).map(({ deviceId, count }) => ({
          store: 'transitions',
          deviceId,
          count,
        })),
        ...((await this.fires?.countByDevice()) ?? []).map(({ deviceId, count }) => ({
          store: 'event-fires',
          deviceId,
          count,
        })),
        ...((await this.lockOps?.countByDevice()) ?? []).map(({ deviceId, count }) => ({
          store: 'lock-operations',
          deviceId,
          count,
        })),
      ],
    }
    this.removalHook = removalHook
    const nodeRemovalHook = createNodeRemovalHook({
      removeNode: (nodeId) => this.requireRuntime().removeNode(nodeId),
      logger: this.ctx.logger.child('node-removal'),
    })
    return [
      { capability: deviceHistoryCapability, provider },
      { capability: deviceRunsCapability, provider: runsFacade },
      { capability: deviceTransitionsCapability, provider: transitionsFacade },
      { capability: deviceRemovalHookCapability, provider: removalHook },
      { capability: nodeRemovalHookCapability, provider: nodeRemovalHook },
      { capability: retentionSourceCapability, provider: retentionSource },
    ]
  }

  override async onHubReachable(): Promise<void> {
    const api = this.ctx.api
    const runtime = new HistoryRuntime({
      door: api.settingsStore,
      catalog: HISTORY_CATALOG,
      itemCatalog: HISTORY_ITEM_CATALOG,
      deviceSource: {
        listAll: async () => {
          const devices = await api.deviceManager.listAll.query({
            projection: 'slim',
          })
          return devices.map((d): { id: number; type: DeviceType } => ({
            id: d.id,
            type: d.type,
          }))
        },
        getDevice: async (deviceId) => {
          const d = await api.deviceManager.getDevice.query({ deviceId })
          return d === null ? null : { id: d.id, type: d.type }
        },
      },
      readSnapshots: async (): Promise<SnapshotMap> =>
        api.deviceState.getAllSnapshots.query({ confirmed: true }),
      readCapSlice: (deviceId, capName) =>
        api.deviceState.getCapSlice.query({
          deviceId,
          capName,
          confirmed: true,
        }),
      readDeviceQuantity: async (deviceId) => {
        const device = await api.deviceManager.getDevice.query({ deviceId })
        const quantity = device?.sourceInfo?.quantity
        return isReadingQuantity(quantity) ? quantity : null
      },
      listLegacyScales: () => this.legacyScales(),
      retention: () => this.retention(),
      logger: this.ctx.logger,
      clock: () => Date.now(),
    })
    await runtime.prepare()
    const runs = this.openRuns(runtime)
    const runsOpened = await runs.open()
    this.runsProvider = runsOpened.provider
    this.runs = runs
    const fires = await this.openFires()
    this.fires = fires
    const lockOps = await this.openLockOps()
    this.lockOps = lockOps
    const transitions = await this.openTransitions(runtime, fires, lockOps)
    this.transitions = transitions
    runtime.retentionJob.attachTransitions(transitions)
    const settings = this.ctx.settings
    if (settings !== undefined) {
      runtime.retentionJob.attachDeviceOverrides(() => readRawOverrides(settings))
    }
    this.unsubscribe = this.ctx.eventBus.subscribe(
      { category: EventCategory.DeviceStateChanged },
      (event) => {
        // What the device REPORTED, never a held command (D1061).
        const data = parseConfirmedStateChanged(event.data)
        if (data === null) return
        const { deviceId, capName, slice } = data
        const at = event.timestamp instanceof Date ? event.timestamp.getTime() : Date.now()
        runtime.capture.handleState(deviceId, capName, slice, at)
        runs.handleState(deviceId, capName, slice, at)
        // A lock names who operated it on its slice: every provider, one signal.
        lockOps.handleState(deviceId, capName, slice)
      },
    )
    // A device's own event (a button press) has no state series: it is a row of the fire
    // ledger. The bus may drop one (D8) - then that press is missing from history, no more.
    this.unsubscribeFires = this.ctx.eventBus.subscribe(
      { category: EventCategory.EventEmitted },
      (event) =>
        fires.handleEvent(
          event.data,
          event.source.type === 'device' && typeof event.source.id === 'number'
            ? event.source.id
            : undefined,
        ),
    )
    this.ctx.addDisposer(async () => this.stopRuntime())
    this.runtime = runtime
    await runtime.finishBoot()
    runtime.startTimers()
    runs.startTimer()
    // Catch up on deletions missed while this addon was down (D865) — from
    // device-manager's tombstones, never from a device being absent.
    const removalHook = this.removalHook
    if (removalHook !== null) {
      this.ctx.addDisposer(
        armRemovalReconcile({
          api: this.ctx.api,
          logger: this.ctx.logger,
          remove: (input) => removalHook.onDeviceRemoved(input),
        }),
      )
    }
    this.emitStoreReadiness('ready')
    this.ctx.logger.info('device-history: capturing', {
      meta: {
        series: runtime.status().series,
        metrics: runtime.status().metrics,
      },
    })
  }

  private openRuns(runtime: HistoryRuntime): DeviceRunsService {
    const { ctx } = this
    const records = ctx.records
    if (records === undefined) {
      throw new Error('device-history needs ctx.records on the hub for the run ledger')
    }
    return new DeviceRunsService({
      records,
      readSnapshots: async (): Promise<SnapshotMap> =>
        ctx.api.deviceState.getAllSnapshots.query({ confirmed: true }),
      readCapSlice: (deviceId, capName) =>
        ctx.api.deviceState.getCapSlice.query({
          deviceId,
          capName,
          confirmed: true,
        }),
      deviceTypeOf: (deviceId) => runtime.directory.ensure(deviceId),
      energyFromHistory: (deviceId, from, to) =>
        energyKwhFromHistory((query) => runtime.query.query(query), deviceId, from, to),
      emit: (category, run) =>
        ctx.eventBus.emit({
          id: randomUUID(),
          timestamp: new Date(),
          source: { type: 'device', id: run.deviceId },
          category,
          data: run,
        }),
      logger: ctx.logger,
      clock: () => Date.now(),
    })
  }

  private async openFires(): Promise<EventFiresLedger> {
    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('device-history needs ctx.records on the hub for the event-fire ledger')
    }
    const fires = new EventFiresLedger({ records, logger: this.ctx.logger })
    await fires.open()
    return fires
  }

  private async openLockOps(): Promise<LockOperationsLedger> {
    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('device-history needs ctx.records on the hub for the lock-operations ledger')
    }
    const lockOps = new LockOperationsLedger({
      records,
      logger: this.ctx.logger,
    })
    await lockOps.open()
    return lockOps
  }

  private async openTransitions(
    runtime: HistoryRuntime,
    fires: EventFiresLedger,
    lockOps: LockOperationsLedger,
  ): Promise<TransitionsService> {
    const { ctx } = this
    const records = ctx.records
    if (records === undefined) {
      throw new Error('device-history needs ctx.records on the hub for the transition ledger')
    }
    const transitions = new TransitionsService({
      records,
      logger: ctx.logger,
      clock: () => Date.now(),
      fires,
      lockOps,
      derived: new DerivedChanges(
        new HistoryChangePort({
          registry: runtime.registry,
          query: runtime.query,
          logger: ctx.logger,
        }),
        () => Date.now(),
      ),
    })
    await transitions.open()
    return transitions
  }

  private async stopRuntime(): Promise<void> {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.unsubscribeFires?.()
    this.unsubscribeFires = null
    await this.fires?.stop()
    await this.lockOps?.stop()
    await this.runs?.stop()
    await this.runtime?.stop()
  }

  protected override async onShutdown(): Promise<void> {
    this.emitStoreReadiness('down')
    await this.stopRuntime()
    this.runtime = null
    this.runs = null
    this.runsProvider = null
    this.transitions = null
    this.fires = null
    this.lockOps = null
  }

  protected override scopedSettingsCapabilities(): readonly string[] {
    return ['device-history']
  }

  /**
   * D865: the two raw windows a device may override, in the standard per-device store. Unset
   * means the device follows the cluster value (shown by the retention catalog).
   */
  protected override deviceSettingsSchema(): ConfigUISchema | null {
    return this.schema({
      sections: [
        {
          id: 'retention',
          title: 'History retention',
          titleKey: 'server:deviceHistoryAddon.deviceSettings.s_retention.title',
          description: 'Leave a field empty to follow the system-wide window (Data → Retention).',
          descriptionKey: 'server:deviceHistoryAddon.deviceSettings.s_retention.description',
          columns: 2,
          fields: [
            {
              type: 'number',
              key: 'rawDays',
              label: 'Raw points of measurements (days)',
              labelKey: 'server:deviceHistoryAddon.deviceSettings.s_retention.rawDays.label',
              min: 1,
              max: 60,
              step: 1,
            },
            {
              type: 'number',
              key: 'rawDiscreteDays',
              label: 'Raw points of states (days)',
              labelKey:
                'server:deviceHistoryAddon.deviceSettings.s_retention.rawDiscreteDays.label',
              min: 1,
              max: 365,
              step: 1,
            },
          ],
        },
      ],
    })
  }

  protected override async clusterSettingsSchema(cap: string): Promise<ConfigUISchema | null> {
    if (cap !== 'device-history') return null
    return this.schema({
      sections: [
        {
          id: 'retention',
          title: 'Retention',
          titleKey: 'server:deviceHistoryAddon.clusterSettings.s_retention.title',
          description:
            'How long each tier is kept. The raw points feed the 5-minute rollup, and a state series keeps them longer than a measurement; the 1-day tier is kept forever unless a number of days is set. Device transitions (who changed what) are kept for their own number of days.',
          descriptionKey: 'server:deviceHistoryAddon.clusterSettings.s_retention.description',
          columns: 2,
          fields: [
            {
              type: 'number',
              key: 'rawDays',
              label: 'Raw points of measurements (days)',
              labelKey: 'server:deviceHistoryAddon.clusterSettings.s_retention.rawDays.label',
              description: 'Gauges and counters: temperature, power, battery level.',
              descriptionKey:
                'server:deviceHistoryAddon.clusterSettings.s_retention.rawDays.description',
              min: 1,
              max: 60,
              step: 1,
            },
            {
              type: 'number',
              key: 'rawDiscreteDays',
              label: 'Raw points of states (days)',
              labelKey:
                'server:deviceHistoryAddon.clusterSettings.s_retention.rawDiscreteDays.label',
              description:
                'Booleans and enums: on/off, open/closed, modes. These are the changes the Interactions view lists, so they are kept longer.',
              descriptionKey:
                'server:deviceHistoryAddon.clusterSettings.s_retention.rawDiscreteDays.description',
              min: 1,
              max: 365,
              step: 1,
            },
            {
              type: 'number',
              key: 'fiveMinuteDays',
              label: '5-minute rollup (days)',
              labelKey:
                'server:deviceHistoryAddon.clusterSettings.s_retention.fiveMinuteDays.label',
              min: 1,
              max: 365,
              step: 1,
            },
            {
              type: 'number',
              key: 'hourDays',
              label: '1-hour rollup (days)',
              labelKey: 'server:deviceHistoryAddon.clusterSettings.s_retention.hourDays.label',
              min: 7,
              max: 3650,
              step: 1,
            },
            {
              type: 'number',
              key: 'dayDays',
              label: '1-day rollup (days, 0 = forever)',
              labelKey: 'server:deviceHistoryAddon.clusterSettings.s_retention.dayDays.label',
              min: 0,
              max: 36500,
              step: 1,
            },
            {
              type: 'number',
              key: 'transitionDays',
              label: 'Device transitions (days)',
              labelKey:
                'server:deviceHistoryAddon.clusterSettings.s_retention.transitionDays.label',
              min: 7,
              max: 3650,
              step: 1,
            },
          ],
        },
      ],
    })
  }
}

export default DeviceHistoryAddon
