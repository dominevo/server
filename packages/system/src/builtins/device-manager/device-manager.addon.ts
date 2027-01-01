/**
 * Device Manager addon — hub-side singleton that unifies device persistence,
 * live registry queries, and all management operations into a single
 * tRPC-routable capability.
 *
 * Persistence strategy: all device data is stored via `ctx.settings`, the same
 * settings API every other addon uses. No raw SQLite access.
 *
 *   Addon store layout:
 *     deviceIndex  → Record<addonId, stableId[]>          (which devices exist per addon)
 *     deviceMeta   → Record<numericId, DeviceMeta>        (keyed by numeric device id;
 *                                                          addonId + stableId are FIELDS on the record)
 *
 *   Device store (per-device config):
 *     readDeviceStore(numericDeviceId)  → config blob
 *     writeDeviceStore(numericDeviceId, patch)
 *
 * Live registry: resolved from the kernel capability registry after Phase 2.
 * This gives direct access to in-memory IDevice instances registered by provider addons.
 * The DeviceManagerAddon is the single owner of the live device operations API.
 *
 * Replaces:
 *   - `device-persistence` capability (absorbed here)
 *   - live operations previously served by `device-management.router.ts`
 */

import { randomUUID } from 'node:crypto'
import type {
  DeviceBindingEntry,
  DeviceReportInput,
  DeviceReportResult,
  ICapabilityRegistry,
  IDeviceAdoptionProvider,
  IDeviceOpsProvider,
  InferProvider,
  IScopedLogger,
  RecordsAccess,
} from '@dominevo/types'
import {
  BaseAddon,
  DeviceFeature,
  deviceExtensionCapability,
  deviceManagerCapability,
  deviceProviderCapability,
  deviceStateCapability,
  EventCategory,
  type IIntegrationInstancesProvider,
  errMsg,
  ProviderRegistration,
  SECRET_CLEAR,
} from '@dominevo/types'
import { purgeRetiredSettingsRows } from '../sqlite-storage/retired-settings-keys.js'
import { deviceReport } from './device-report.js'
import { AdoptionAutopilot } from './adoption-autopilot.js'
import { AdoptionJobEngine } from './adoption-job-engine.js'
import { RecordsAdoptionLedger } from './adoption-ledger.js'
import * as adoptionPicked from './adoption-picked.js'
import * as areaActions from './area-actions.js'
import * as areaPlacement from './area-placement.js'
import { AreaStore } from './area-store.js'
import { type BindingsStoreMemo, createBindingsStoreMemo } from './bindings-store-memo.js'
import { installClaimedStatusOverlay } from './claimed-status-overlay.js'
import { startCommandHolds } from './command-holds-wiring.js'
import { createFoldAutopilot, type FoldAutopilot } from './fold-autopilot.js'
import { getDeviceForms, setDeviceForm } from './device-forms.js'
import {
  type AggregationDeps,
  type DeviceFormSecretsDeps,
  dispatchDeviceAction,
  getDeviceAggregate,
  getDeviceStatusAggregate,
  getDeviceStatusAggregateBatch,
  getWireableFields,
  listBindableCapsForDeviceType,
  listWrappersForCap,
  updateDeviceField,
  updateDeviceFieldsBatch,
} from './device-aggregation.js'
import { mergeAggregates } from './device-aggregation-merge.js'
import * as aliasActions from './device-alias-actions.js'
import {
  type BindingsDeps,
  getAllBindings,
  getAllBindingsVerdicts,
  getBindings,
  getBindingsVerdict,
  getBindingsBatch,
  hasFunctionCapOf,
  type ListDeviceIdsByCapsInput,
  listDeviceIdsByCaps,
  type RemoteNativeCaps,
  readBindingsStoreFresh,
  wireRemoteNativeCapSync,
} from './device-bindings-store.js'
import {
  createDeviceConfigMemo,
  type DeviceConfigMemo,
  type DeviceConfigReader,
  type DeviceConfigReads,
  touchingDeviceConfigWrites,
} from './device-config-memo.js'
import { DeviceEventPropagator } from './device-event-propagator.js'
import { createDeviceManagerExtensionProvider } from './device-extension-linked-slot.js'
import { setAttachedIdentifiers, setIdentifiers } from './device-identifiers-action.js'
import { DeviceIdentityIndex } from './device-identity-index.js'
import { DeviceOwners, type DeviceOwnersDeps } from './device-owner.js'
import { adoptOwned, type OwnedCreationDeps } from './owned-creation.js'
import { getLinkedDevices, getLinkedDevicesBatch } from './device-linked-devices.js'
import * as linkedPicks from './device-linked-picks.js'
import {
  createDeviceManagerCallCensus,
  DEVICE_MANAGER_CALL_CENSUS_WINDOW_MS,
  DEVICE_MANAGER_CALL_TOP_N,
  formatDeviceManagerCallWindow,
  withDeviceManagerCallCensus,
} from './device-manager-call-census.js'
import * as metaActions from './device-meta-actions.js'
import { type DeviceManagerSettings, DeviceMetaStore } from './device-meta-store.js'
import type { ContributionShape } from './device-meta-types.js'
import type { ProviderContext, ProviderHost } from './device-provider-context.js'
import * as queries from './device-queries.js'
import {
  cleanupDeletedDevicesData,
  DEVICE_REMOVAL_HOOK_CAP,
  type SettingsScopeAccess,
  settingsScopes,
} from './device-removal-hooks.js'
import { describeOwnLinks, repointDeviceReferences } from './device-repoint.js'
import { DeviceRowStore, deviceRowBackendOf } from './device-row-store.js'
import { searchDevices } from './device-search.js'
import {
  makeSearchCapSources,
  registryCapKind,
  searchFieldsOf,
  shippedKindNames,
} from './device-search-sources.js'
import {
  readWrapperActivation,
  setWrapperActive,
  type WrapperActivationDeps,
} from './device-source-activation.js'
import { createDeviceStateClaimMethods } from './device-state-claims.js'
import { DeviceStateMirror } from './device-state-mirror.js'
import * as syncResolvers from './device-sync-resolvers.js'
import { DeviceTemplateActions } from './device-template-actions.js'
import { DeviceTombstoneStore } from './device-tombstone-store.js'
import { getDeviceUse } from './device-use.js'
import { type DiscoveryOrchestratorDeps, discoverProviders } from './discovery-orchestrator.js'
import { DiscoveryProposalService } from './discovery-proposal-service.js'
import { DiscoveryOffers } from './discovery-offers.js'
import { DiscoveryProposalStore } from './discovery-proposal-store.js'
import {
  FeatureDeriver,
  IN_PROCESS_CONNECTION,
  subscribeFeatureDeriver,
} from './feature-deriver.js'
import { FieldClaimsIndex } from './field-claims-index.js'
import { IdentityLinkReconciler } from './identity-link-reconciler.js'
import { IdentityLinksStore } from './identity-links-store.js'
import { runLinkedDevicesManualBackfillAtBoot } from './linked-devices-manual-backfill.js'
import { runLocationBackfillAtBoot } from './location-alignment.js'
import { DEVICE_MANAGER_STORE_KEYS } from './store-keys.js'
import { applyChildNativeCapsChange, ownerCapListing } from './child-native-caps.js'
import { createMigrationGuard } from './migrate-guard.js'
import { OwnershipAlerts } from './ownership-alerts.js'
import { OwnershipRepair, OwnershipRepairStart } from './ownership-repair.js'
import { deviceManagerRecordKinds } from './record-kinds.js'
import { createRemovalCleanup, type RemovalCleanup } from './removal-cleanup.js'
import { createRemovalFence, type RemovalFence } from './removal-fence.js'
import * as roomActions from './room-actions.js'
import { RoomStore } from './room-store.js'
import { createSecretConfigPathRegistry } from './secret-config-paths.js'
import { StaleWrapperActivations } from './stale-wrapper-activations.js'
import { integrationGroupKey } from './state-refresh-scheduler.js'
import { startStateRefresh } from './state-refresh-wiring.js'
import { TagNames } from './tag-names.js'
import {
  type DeviceTransitionsHandle,
  startDeviceTransitions,
} from './transitions/transitions-wiring.js'
import { declaresDeviceProvider, TvProviders } from './tv-providers.js'
import { TvSearchService } from './tv-search.js'
import { createWriteLock, type WriteLock } from './write-lock.js'

type IDeviceManagerProvider = InferProvider<typeof deviceManagerCapability>
type IDeviceProviderCap = InferProvider<typeof deviceProviderCapability>

// Re-export the pure aggregator-merge helper so existing importers
// (`import { mergeAggregates } from '…/device-manager.addon.js'`, e.g. the
// device-aggregate spec) keep resolving it from this module after the
// implementation moved to `device-aggregation-merge.ts`.
export { mergeAggregates }

export class DeviceManagerAddon extends BaseAddon {
  protected override readonly internalSettingsKeys: readonly string[] = DEVICE_MANAGER_STORE_KEYS

  constructor() {
    super({})
  }

  /** Shorthand for the kernel-injected capability registry. */
  private get capabilityRegistry(): ICapabilityRegistry | undefined {
    return this.ctx.kernel.capabilityRegistry
  }

  /**
   * Parent-chain event propagator. Started in `onInitialize` once the
   * hub's `deviceRegistry` is available; listens to every device-sourced
   * event and re-emits a copy on each ancestor scope with `via[]`
   * populated. Stopped in `onShutdown`.
   */
  private propagator: DeviceEventPropagator | null = null
  /** Stops the bindings → features subscription; run in `onShutdown`. */
  private unsubscribeFeatureDeriver: (() => void) | null = null
  /**
   * Hub-side mirror of every device's cap-keyed runtime state.
   * Populated whenever any caller writes via `deviceState.setCapSlice`
   * (the canonical cross-layer write entrypoint) and on first load
   * via `loadRuntimeState`. Cross-process consumers reach the mirror
   * through the `deviceState` cap router; per-cap event subscribers
   * (e.g. `battery.onStatusChanged`) get the same data via
   * cap-specific events still emitted by the owning device.
   *
   * Key: deviceId. Value: per-cap slice map. Empty by default.
   *
   * The mirror + its debounced disk-writer + the cross-device link overlay
   * live in `DeviceStateMirror`. Constructed once in `onInitialize` (needs
   * `ctx`); `null` before initialise / when `ctx.settings` is absent.
   */
  private stateMirrorImpl: DeviceStateMirror | null = null
  /** The words the device search finds a kind by. */
  private readonly kindNames = shippedKindNames()

  /** The transition audit (D1022): command + mirror correlation, shipped to device-history. */
  private transitions: DeviceTransitionsHandle | null = null
  /** Unsubscribes the command hold (D1061). */
  private stopCommandHolds: (() => void) | null = null
  private stopStateRefresh: (() => void) | null = null

  /**
   * Removes the claimed-status overlay this addon installed on the capability
   * registry (D663, S3): `getStatus` of a claimed cap answers the mirror for
   * every caller while it is installed. Run in `onShutdown`; `null` before
   * init or when the kernel handed the addon no registry.
   */
  private uninstallStatusOverlay: (() => void) | null = null

  /**
   * Cross-process native-provider cache: deviceId (numeric) → capName → { addonId, nodeId }.
   * Kept in sync with `DeviceBindingsChanged` push events emitted by forked
   * workers on `ctx.registerNativeCap` / device removal. Union'd into
   * `getBindings` so hub-side consumers see every native cap regardless of
   * which process owns the IDevice.
   *
   * No persistence — entries re-populate when the worker re-handshakes or
   * re-emits its native-cap registrations after restart. Entries that were
   * lost in the Moleculer transport handshake window are recovered lazily:
   * `resolveNativeCapOwnerSync` and `getBindings` fall through to
   * `ctx.kernel.listClusterNativeCaps()` (the handshake-fed
   * `HubNodeRegistry`) when the push-based cache misses.
   *
   * The previous pull-based recovery (`syncWorkerNativeCaps`, driven by
   * `$node.connected` + `addon.restarted`) has been removed in Task 13 —
   * the D3 re-handshake after device restore is the reliable replacement.
   */
  private remoteNativeCaps: RemoteNativeCaps = new Map()

  /** Background adoption jobs — lazily constructed (needs `ctx.logger`). */
  private adoptionJobEngine: AdoptionJobEngine | null = null
  private ownedCreation: OwnedCreationDeps | null = null
  /** Adopt mode, who-adopted records and `withdrawn` marking (D1090); built in onInitialize. */
  private adoptionAutopilotImpl: AdoptionAutopilot | null = null
  /**
   * ONE removal fence for this process, shared by the provider context and the
   * adoption-job engine.
   *
   * It used to be constructed inline into the context, so the job engine had
   * no way to reach it and an operator re-adopting hardware they had just
   * deleted was refused for the whole 5-minute TTL — their own action, denied.
   * Two fences would be worse than one: the engine would suspend a fence that
   * `allocateDeviceId` never consults.
   */
  private readonly removalFence: RemovalFence = createRemovalFence()
  /** Store-by-store clean-up of a removed device, with a bounded retry (D864). */
  private removalCleanupImpl: RemovalCleanup | null = null
  private templateActions: DeviceTemplateActions | null = null
  private removalHooksCleanupImpl: RemovalCleanup | null = null
  /** Declared secret config paths per device, as last registered (D783). */
  private readonly secretConfigPaths = createSecretConfigPathRegistry()
  /** The keychain side of driver device forms (D789), wired in onInitialize. */
  private deviceFormSecrets: DeviceFormSecretsDeps | undefined

  /** The runtime-state mirror, asserted present (constructed in onInitialize). */
  private get stateMirror(): DeviceStateMirror {
    if (!this.stateMirrorImpl) {
      throw new Error('DeviceManagerAddon: state mirror accessed before onInitialize')
    }
    return this.stateMirrorImpl
  }

  /**
   * The per-field claims index (D663): which devices carry a claim, for the
   * seed and for `listClaims`. Constructed at init and loaded before the first
   * provider method can run; a load that fails leaves it `not-loaded`, and
   * every seed reads its row until a later call loads it.
   */
  private fieldClaimsImpl: FieldClaimsIndex | null = null
  /** The settings view the claims index loads through, kept for on-demand loads. */
  private claimsSettings: DeviceManagerSettings | null = null

  /** The claims index, asserted present (constructed in onInitialize). */
  private get fieldClaims(): FieldClaimsIndex {
    if (!this.fieldClaimsImpl) {
      throw new Error('DeviceManagerAddon: claims index accessed before onInitialize')
    }
    return this.fieldClaimsImpl
  }

  /** Build the `ProviderHost` the extracted provider-method modules
   *  (`device-meta-actions`, `device-queries`) reach — exposes the addon's
   *  private state/methods they need without leaking the class internals.
   *
   *  `remoteNativeCaps` is mutated in place (never reassigned) so a direct
   *  reference preserves the live semantics. */
  private get providerHost(): ProviderHost {
    const capabilityRegistry = (): ICapabilityRegistry | undefined => this.capabilityRegistry
    const fieldClaims = (): FieldClaimsIndex => this.fieldClaims
    const autopilot = (): AdoptionAutopilot => {
      if (!this.adoptionAutopilotImpl) {
        throw new Error('DeviceManagerAddon: adoption autopilot accessed before onInitialize')
      }
      return this.adoptionAutopilotImpl
    }
    return {
      ctx: this.ctx,
      get capabilityRegistry(): ICapabilityRegistry | undefined {
        return capabilityRegistry()
      },
      remoteNativeCaps: this.remoteNativeCaps,
      seedMirror: (deviceId, blob, mode) => this.stateMirror.seedMirror(deviceId, blob, mode),
      seedMirrorFromRow: (deviceId, row, settings) =>
        this.stateMirror.seedMirrorFromRow(deviceId, row, settings),
      withResetSessionProbe: (blob) => this.stateMirror.withResetSessionProbe(blob),
      get fieldClaims(): FieldClaimsIndex {
        return fieldClaims()
      },
      holdMirrorWrites: (deviceIds, settings) =>
        this.stateMirror.holdDiskWrites(deviceIds, settings),
      mirrorOwnedCaps: (deviceId) => this.stateMirror.ownedCaps(deviceId),
      forgetMirrorDevice: (deviceId) => {
        return this.stateMirror.forgetDevice(deviceId)
      },
      resolveDeviceOnline: (deviceId, fallbackOnline) =>
        this.stateMirror.resolveDeviceOnline(deviceId, fallbackOnline),
      resolveDeviceLastSeen: (deviceId) => this.stateMirror.resolveDeviceLastSeen(deviceId),
      resolveDeviceProbed: (deviceId) => this.stateMirror.resolveDeviceProbed(deviceId),
      // `false` ("diagnostic only") needs proof the worker finished registering:
      // a device with no mirrored probe slice reads `probed: true` (nothing to
      // wait for) but may simply not have delivered its caps yet. Unknown then.
      resolveHasFunctionCap: (deviceId) => {
        const has = hasFunctionCapOf(this.bindingsDeps, deviceId)
        return has === false && !this.stateMirror.hasProbeEvidence(deviceId) ? undefined : has
      },
      waitDeviceProvider: (addonId, timeoutMs) => this.waitDeviceProvider(addonId, timeoutMs),
      requireDeviceProvider: (addonId) => this.requireDeviceProvider(addonId),
      requireDeviceAdoptionProvider: (addonId) => this.requireDeviceAdoptionProvider(addonId),
      discoveryDeps: () => this.discoveryDeps(),
      adoptionJobs: this.adoptionJobsImpl,
      get adoptionAutopilot(): AdoptionAutopilot {
        return autopilot()
      },
    }
  }

  /**
   * Background adoption jobs. In-RAM and process-lifetime: a restart forgets
   * them, which is safe because adoption is keyed by a stable id — re-running a
   * job re-adopts nothing (see `AdoptionJobEngine`).
   */
  private get adoptionJobsImpl(): AdoptionJobEngine {
    if (!this.adoptionJobEngine) {
      this.adoptionJobEngine = new AdoptionJobEngine({
        resolveProvider: async (addonId) => this.requireDeviceAdoptionProvider(addonId),
        logger: this.ctx.logger,
        // The SAME fence `allocateDeviceId` consults — a job is the operator's
        // own action and must not be refused by it.
        removalFence: this.removalFence,
        // The integration is checked before, and written after, every candidate (D1256).
        underOwner: (owner, adopt) => adoptOwned(this.requireOwnedCreation(), owner, adopt),
        // Who adopted each device is the device manager's record (D1090).
        onAdopted: async (adopted) => {
          await this.adoptionAutopilotImpl?.recordAdopted(adopted)
        },
      })
    }
    return this.adoptionJobEngine
  }

  private requireOwnedCreation(): OwnedCreationDeps {
    if (this.ownedCreation === null) throw new Error('device-manager is still starting')
    return this.ownedCreation
  }

  /**
   * The owner rule over this hub. The instances provider comes from the hub's own registry, not
   * from `ctx.api`: a create must run the HUB half the registry wraps (the registry row, the test,
   * the announcement), and the in-process api sends it on to the mesh instead, which has no pin and
   * does not reach an addon in its own process.
   */
  private makeDeviceOwners(metaStore: DeviceMetaStore): DeviceOwners {
    return new DeviceOwners({
      metaStore,
      logger: this.ctx.logger,
      ...this.integrationReads(),
      addonName: async (addonId) => {
        const roster = await this.ctx.api.addons.list.query({})
        return roster.find((item) => item.manifest.id === addonId)?.manifest.name ?? null
      },
      announce: (deviceId, integrationId) =>
        this.ctx.eventBus.emit({
          id: randomUUID(),
          timestamp: new Date(),
          source: { type: 'device', id: deviceId },
          category: EventCategory.DeviceMetaChanged,
          data: { deviceId, field: 'integrationId', value: integrationId },
        }),
    })
  }

  private integrationReads(): Pick<DeviceOwnersDeps, 'listIntegrations' | 'instancesOf'> {
    return {
      listIntegrations: () => this.ctx.api.integrations.list.query(),
      instancesOf: (addonId) =>
        this.capabilityRegistry?.getProviderByAddon<IIntegrationInstancesProvider>(
          'integration-instances',
          addonId,
        ) ?? null,
    }
  }

  /** Repairs the devices that have no valid integration, on what can change the answer (D1259). */
  private makeOwnershipRepair(
    owners: DeviceOwners,
    metaStore: DeviceMetaStore,
    records: Pick<RecordsAccess, 'kind'>,
  ): OwnershipRepair {
    const logger = this.ctx.logger.child('device-ownership')
    const ownership = new OwnershipRepair({
      owners,
      metaStore,
      logger,
      instancesOf: this.integrationReads().instancesOf,
      listRegistered: () => this.ctx.api.integrations.listRegistered.query(),
      installed: async () =>
        (await this.ctx.api.addons.list.query({})).map(({ manifest }) => ({
          id: manifest.id,
          capabilities: manifest.capabilities,
        })),
      start: OwnershipRepairStart.of(records),
      alerts: new OwnershipAlerts({
        list: (limit) => this.ctx.api.alerts.list.query({ limit }),
        raise: (alert) => this.ctx.api.alerts.emit.mutate(alert),
        close: (alertId, at) =>
          this.ctx.api.alerts.update.mutate({
            alertId,
            patch: { status: 'completed', updatedAt: at },
          }),
        addonName: (addonId) => owners.nameOf(addonId),
        logger,
      }),
    })
    this.subscribe({ category: EventCategory.SystemBoot }, () => ownership.requestPass())
    this.subscribe({ category: EventCategory.IntegrationInstancesChanged }, () =>
      ownership.requestPass(),
    )
    this.subscribe({ category: EventCategory.SystemReadyState }, (event) => {
      if (event.data.capName === 'integration-instances' && event.data.state === 'ready') {
        ownership.requestPass()
      }
    })
    return ownership
  }

  /** Wait for a device-provider by addonId, returning null on timeout. */
  private async waitDeviceProvider(
    addonId: string,
    timeoutMs = 5_000,
  ): Promise<IDeviceProviderCap | null> {
    const provider = await this.capabilityRegistry?.waitForProvider(
      'device-provider',
      addonId,
      timeoutMs,
    )
    return provider ? (provider as IDeviceProviderCap) : null
  }

  /** Require a device-provider by addonId — throws if not found. */
  private async requireDeviceProvider(addonId: string): Promise<IDeviceProviderCap> {
    const dp = await this.waitDeviceProvider(addonId)
    if (!dp) {
      throw new Error(`Device provider "${addonId}" not found or not registered`)
    }
    return dp
  }

  /** Require a device-adoption provider by addonId — throws if not found. */
  private async requireDeviceAdoptionProvider(addonId: string): Promise<IDeviceAdoptionProvider> {
    const provider = await this.capabilityRegistry?.waitForProvider(
      'device-adoption',
      addonId,
      5_000,
    )
    if (!provider) {
      throw new Error(`Device-adoption provider "${addonId}" not found or not registered`)
    }
    return provider
  }

  // ── Aggregated network discovery coordinator ───────────────────────────────
  // Thin fan-out over the EXISTING `device-provider.discoverDevices` surface
  // (same one ONVIF + the wizard's per-provider DeviceDiscoveryStep use). No new
  // cap — the coordinator just enumerates discovery-capable providers and merges.

  /** Addon ids that currently register a `device-provider`. */
  private listDeviceProviderIds(): readonly string[] {
    const entry = this.capabilityRegistry
      ?.listCapabilities()
      .find((c) => c.name === 'device-provider')
    return entry?.providers ?? []
  }

  /** "provider-gree" → "Gree" — a human label for the discovery modal. */
  private discoveryProviderLabel(addonId: string): string {
    const base = addonId.replace(/^addon-(provider-)?/, '').replace(/^provider-/, '')
    return base.length > 0 ? base.charAt(0).toUpperCase() + base.slice(1) : addonId
  }

  /** What {@link discoverProviders} needs: provider lookup, the engine, a logger. */
  private discoveryDeps(): DiscoveryOrchestratorDeps {
    return {
      requireProvider: (addonId) => this.requireDeviceProvider(addonId),
      scanNetwork: async (input) => {
        const localNetwork = this.ctx.api?.localNetwork
        if (!localNetwork) throw new Error('local-network is not available on this hub')
        return localNetwork.scanNetwork.mutate({
          requests: [...input.requests],
          ...(input.subnets !== undefined ? { subnets: [...input.subnets] } : {}),
        })
      },
      originStableIds: async () => {
        const integrations = this.ctx.api?.integrations
        if (!integrations) return new Set<string>()
        const all = await integrations.list.query()
        const ids = new Set<string>()
        for (const i of all) if (i.originStableId !== undefined) ids.add(i.originStableId)
        return ids
      },
      logger: this.ctx.logger,
    }
  }

  /** Who looks for TVs on the network (planning#1541). */
  private makeTvProviders(owners: DeviceOwners, logger: IScopedLogger): TvProviders {
    return new TvProviders({
      registered: () => {
        const entry = this.capabilityRegistry
          ?.listCapabilities()
          .find((c) => c.name === 'device-provider')
        const disabled = new Set(entry?.disabledProviders)
        return (entry?.providers ?? []).map((addonId) => ({
          addonId,
          disabled: disabled.has(addonId),
        }))
      },
      installed: async () =>
        (await this.ctx.api.addons.list.query({}))
          .filter((item) => declaresDeviceProvider(item.manifest.capabilities ?? []))
          .map((item) => item.manifest.id),
      findsOf: async (addonId) =>
        (await (await this.requireDeviceProvider(addonId)).getStatus()).findsOnNetwork ?? [],
      planOwner: (addonId) => owners.plan({ addonId }),
      logger,
    })
  }

  /** Provider ids that report `supportsDiscovery() === true` (probed in parallel). */
  private async listDiscoveryCapableProviderIds(): Promise<readonly string[]> {
    const ids = this.listDeviceProviderIds()
    const flags = await Promise.all(
      ids.map(async (addonId) => {
        try {
          const provider = await this.requireDeviceProvider(addonId)
          return (await provider.supportsDiscovery({})) ? addonId : null
        } catch {
          return null
        }
      }),
    )
    return flags.filter((id): id is string => id !== null)
  }

  // ── Binding store (persisted wrapper activation) ───────────────────────────
  //
  // The implementation lives in `device-bindings-store.ts` as free functions
  // that take a `BindingsDeps` context (DI). The methods below are thin
  // delegators that assemble that context from this addon's state so the
  // device-manager capability router (and internal callers) keep an unchanged
  // call surface. `getBindings` / `getAllBindings` / `setWrapperActive` /
  // `listWrappersForCap` / `listBindableCapsForDeviceType` stay public so the
  // cap router can expose them as cap methods.

  /**
   * Row access for `device-manager:devices`. Built once in `onInitialize`
   * (which is also where the collection is declared) — every consumer reaches
   * it through {@link bindingsDeps} or the `ProviderContext`.
   */
  private deviceRows: DeviceRowStore | null = null
  /** Who called the cap, per window (`device-manager-call-census.ts`). */
  private readonly callCensus = createDeviceManagerCallCensus()
  /** The census's 60 s log timer; cleared in `onShutdown`. */
  private callCensusTimer: ReturnType<typeof setInterval> | null = null
  private stopFoldAutopilot: (() => void) | null = null

  /**
   * The ONE lock ordering every read-modify-write of this addon's
   * `addon-settings` key range (`deviceBindings`, `locations`, `nextDeviceId`,
   * `roleDisplayDefaults`).
   *
   * It lives on the addon rather than on `DeviceMetaStore` because the writers
   * do not all go through that class — `setWrapperActive` and `removeDevice`'s
   * bindings purge reach the store through `BindingsDeps` — and two locks over
   * one key range is the same defect one level up. Handed to both.
   */
  private readonly addonStoreWriteLock: WriteLock = createWriteLock()
  /** The owner's in-memory copy of the `deviceBindings` record (`bindings-store-memo.ts`). */
  private readonly bindingsMemo: BindingsStoreMemo = createBindingsStoreMemo()
  /** The owner's copy of its per-device config rows (`device-config-memo.ts`). */
  private readonly deviceConfigMemo: DeviceConfigMemo = createDeviceConfigMemo()

  /** Stored activations of RETIRED wrappers, said once per process (task 17 review M1). */
  private staleWrapperActivationsImpl: StaleWrapperActivations | null = null

  private get staleWrapperActivations(): StaleWrapperActivations {
    this.staleWrapperActivationsImpl ??= new StaleWrapperActivations(this.ctx.logger)
    return this.staleWrapperActivationsImpl
  }

  /** Build the dependency context the extracted binding resolvers consume. */
  private get bindingsDeps(): BindingsDeps {
    const rows = this.deviceRows
    if (rows === null) {
      // Reached only if a cap method runs before `onInitialize` finished. That
      // is a wiring fault, not a transient one, and answering with an empty
      // fleet would report every device as gone — which `getBindings` turns
      // into "unbind everything" (D49).
      throw new Error('[device-manager] device row store not initialized')
    }
    return {
      ctx: this.ctx,
      capabilityRegistry: this.capabilityRegistry,
      remoteNativeCaps: this.remoteNativeCaps,
      rows,
      withAddonStoreWriteLock: this.addonStoreWriteLock,
      staleWrapperActivations: this.staleWrapperActivations,
      bindingsMemo: this.bindingsMemo,
      composedCaps: async (deviceId) => {
        const index = this.fieldClaimsImpl
        if (index === null) return []
        const claimsSettings = this.claimsSettings
        if (claimsSettings !== null) await index.load(claimsSettings)

        return index.addClaimedCaps(deviceId)
      },
    }
  }

  async getBindings(input: {
    deviceId: number
  }): Promise<{ deviceId: number; entries: DeviceBindingEntry[] }> {
    return getBindings(this.bindingsDeps, input)
  }

  async getBindingsBatch(input: {
    deviceIds: readonly number[]
  }): Promise<Array<{ deviceId: number; entries: DeviceBindingEntry[] }>> {
    return getBindingsBatch(this.bindingsDeps, input)
  }

  async getAllBindings(): Promise<Array<{ deviceId: number; entries: DeviceBindingEntry[] }>> {
    return getAllBindings(this.bindingsDeps)
  }

  async listDeviceIdsByCaps(input: ListDeviceIdsByCapsInput): Promise<number[]> {
    return listDeviceIdsByCaps(this.bindingsDeps, input)
  }

  // ── Device-details aggregator + field-update routing ───────────────────────
  //
  // Walks the bindings for `deviceId` (native + wrapped), picks every
  // provider whose cap declares `exposesDeviceSettings: true`, and asks
  // each for its per-device contribution. Contributions are concatenated
  // into a single `ConfigUISchemaWithValues`; editable fields are tagged
  // with `writerCapName` + `writerAddonId` so `updateDeviceField` can
  // route the mutation back to the exact provider that produced them.
  //
  // `kind` selects settings vs live-info. The two aggregators share the
  // enumeration + tagging pipeline; only the method invoked on each
  // contributing provider differs.
  // ── Device-details aggregator + field-update routing ───────────────────────
  //
  // The implementations live in `device-aggregation.ts` as free functions
  // taking an `AggregationDeps` context (DI). The methods below are thin
  // delegators that assemble that context from this addon's state, so every
  // cap-router and internal call site keeps an unchanged surface. Sibling
  // aggregator helpers (collectSystemDeviceContributions, buildBaseDeviceSection,
  // resolveNativeDeviceOwner, resolveDriverConfigSchema, deriveDeviceConfig-
  // Contribution, resolveContributionProvider, applyGroupPatch) are
  // module-internal and have no delegator — they are only reached through the
  // exported entrypoints below.

  /** Build the dependency context the extracted aggregation functions consume. */
  private get aggregationDeps(): AggregationDeps {
    return {
      ctx: this.ctx,
      capabilityRegistry: this.capabilityRegistry,
      remoteNativeCaps: this.remoteNativeCaps,
      bindingsDeps: this.bindingsDeps,
      ...(this.deviceFormSecrets ? { deviceFormSecrets: this.deviceFormSecrets } : {}),
    }
  }

  /**
   * `deviceManager.search` — the picker query (see `device-search.ts`). The
   * fleet is `listAll`, the values are the `getWireableFields` derivation over
   * each device's own bindings, the readings are the status aggregate.
   */
  private searchDevices(
    pctx: ProviderContext,
    input: Parameters<IDeviceManagerProvider['search']>[0],
  ): ReturnType<IDeviceManagerProvider['search']> {
    const registry = this.capabilityRegistry
    const sources = makeSearchCapSources({
      capKind: registryCapKind(registry),
      bindingsBatch: (deviceIds) => getBindingsBatch(this.bindingsDeps, { deviceIds }),
      wireableEntry: (cap) => {
        const def = registry?.getDefinition(cap)
        return def ? searchFieldsOf(cap, def) : null
      },
      readStatus: (deviceIds, caps) =>
        getDeviceStatusAggregateBatch(this.aggregationDeps, { deviceIds, caps }),
    })
    return searchDevices(
      {
        listDevices: () => queries.listAll(pctx, { projection: 'slim' }),
        boundCaps: sources.boundCaps,
        fieldsOf: sources.fieldsOf,
        readStatus: sources.readStatus,
        // The slim rows carry no `sourceInfo`, so the named devices are listed in full.
        storedQuantities: async (deviceIds) => {
          const rows = await queries.listAll(pctx, {
            projection: 'full',
            deviceIds: [...deviceIds],
          })
          return new Map(
            rows.flatMap((row) => {
              const quantity = row.sourceInfo?.quantity
              return quantity === undefined ? [] : [[row.id, quantity] as const]
            }),
          )
        },
        listAreas: () => areaActions.listAreas(pctx),
        integrationLabels: async () => {
          const api = this.ctx.api
          if (api === undefined) return new Map<string, string>()
          try {
            const list = await api.integrations.list.query()
            return new Map(list.map((i) => [i.id, i.name]))
          } catch (err: unknown) {
            this.ctx.logger.warn('deviceManager.search: integration names unavailable', {
              meta: { error: errMsg(err) },
            })
            return new Map<string, string>()
          }
        },
        kindNames: this.kindNames,
        // A location filter value that is a room id is searched under that room's name (D1089).
        roomNameOf: (value) => pctx.rooms.nameOf(value),
        logger: this.ctx.logger,
      },
      input,
    )
  }

  async getDeviceAggregate(
    deviceId: number,
    kind: 'settings' | 'live',
  ): Promise<ContributionShape | null> {
    return getDeviceAggregate(this.aggregationDeps, deviceId, kind)
  }

  /** `getDeviceReport` (ops_device): the ports are the existing reads; the orchestrator is joined through `ctx.api`. */
  private async getDeviceReport(
    pctx: ProviderContext,
    input: DeviceReportInput,
  ): Promise<DeviceReportResult> {
    const api = this.ctx.api
    return deviceReport(
      {
        getDevice: (deviceId) => queries.getDevice(pctx, { deviceId }),
        getBindings: (deviceId) => this.getBindings({ deviceId }),
        getStatusAggregate: (deviceId) => this.getDeviceStatusAggregate({ deviceId }),
        getCameraStatus: async (deviceId) => {
          if (!api) throw new Error('the cluster API is not available in this process')
          return api.pipelineOrchestrator.getCameraStatus.query({ deviceId })
        },
        getObjectEvents: async (deviceId, limit) => {
          if (!api) throw new Error('the cluster API is not available in this process')
          return api.pipelineAnalytics.getObjectEvents.query({
            deviceId,
            limit,
            projection: 'slim',
          })
        },
      },
      input,
      Date.now(),
    )
  }

  private async getDeviceStatusAggregate(input: {
    readonly deviceId: number
    readonly caps?: readonly string[]
  }): Promise<Record<string, unknown | null>> {
    return getDeviceStatusAggregate(this.aggregationDeps, input)
  }

  async updateDeviceField(input: {
    deviceId: number
    writerCapName: string
    writerAddonId: string
    key: string
    value: unknown
  }): Promise<{ success: true }> {
    return updateDeviceField(this.aggregationDeps, input)
  }

  async updateDeviceFieldsBatch(input: {
    deviceId: number
    changes: ReadonlyArray<{
      writerCapName: string
      writerAddonId: string
      key: string
      value: unknown
    }>
  }): Promise<{
    success: true
    failures: { writerCapName: string; writerAddonId: string; error: string }[]
  }> {
    return updateDeviceFieldsBatch(this.aggregationDeps, input)
  }

  private async dispatchDeviceAction(
    deviceId: number,
    action: string,
    input: unknown,
  ): Promise<unknown> {
    return dispatchDeviceAction(this.aggregationDeps, deviceId, action, input)
  }

  async listWrappersForCap(input: { capName: string }): Promise<string[]> {
    return listWrappersForCap(this.aggregationDeps, input)
  }

  async listBindableCapsForDeviceType(input: {
    deviceType: string
  }): Promise<Array<{ capName: string; wrappers: string[] }>> {
    return listBindableCapsForDeviceType(this.aggregationDeps, input)
  }

  async setWrapperActive(input: {
    deviceId: number
    capName: string
    wrapperAddonId: string
    active: boolean
  }): Promise<void> {
    return setWrapperActive(this.wrapperActivationDeps, input)
  }

  /** The narrow dependency bag the activation verb needs (D556). */
  private get wrapperActivationDeps(): WrapperActivationDeps {
    return {
      ctx: this.ctx,
      capabilityRegistry: this.capabilityRegistry,
      withAddonStoreWriteLock: this.addonStoreWriteLock,
      bindingsMemo: this.bindingsMemo,
    }
  }

  protected async onInitialize(): Promise<ProviderRegistration[] | void> {
    const storedSettings = this.ctx.settings
    if (!storedSettings) {
      this.ctx.logger.warn('ctx.settings not available — device persistence unavailable')
      return
    }
    // Every per-device write of this addon goes through `settings`, and each
    // one tells the config copy which device it touched.
    const deviceConfigMemo = this.deviceConfigMemo
    const settings = touchingDeviceConfigWrites(storedSettings, deviceConfigMemo)

    const registry = this.ctx.kernel.deviceRegistry ?? null

    if (!registry) {
      this.ctx.logger.warn(
        'device-registry not available — live operations will use persisted data only',
      )
    }

    // Cross-process device-ops dispatch. Forked-worker addons (e.g.
    // provider-rtsp) register devices whose live IDevice instance lives in
    // the worker's own DeviceRegistry — invisible to this hub-side
    // `registry`. Instead of a bespoke Moleculer bridge, every worker
    // auto-registers a `device-ops` NATIVE capability provider per device
    // (see createBrokerDeviceManagerApi.register). Hub consumers reach it
    // via `capabilityRegistry.getNativeProvider('device-ops', deviceId)`:
    // the CapabilityRegistry's native-fallback builds a typed proxy that
    // routes the call to the owning worker through the standard native-cap
    // bridge — same plumbing every other per-device cap (snapshot, events,
    // ptz, …) already uses.

    // Cross-process native-cap discovery (push path) + node-disconnect cleanup.
    // Mirrors forked-worker `DeviceBindingsChanged` events into `remoteNativeCaps`
    // so `getBindings` returns the full cluster view. See device-bindings-store.ts.
    wireRemoteNativeCapSync(this.ctx, this.remoteNativeCaps)

    // Resolve the per-device `device-ops` native provider. Works hub-local
    // (direct CapabilityRegistry lookup) and cross-process (the native-cap
    // fallback builds a proxy that routes to the owning worker). Consumers
    // that previously spoke the `<addonId>.device-ops.device.<method>`
    // Moleculer action go through this path instead — no bridge, no
    // parallel transport, just the standard native-cap dispatch.
    const requireDeviceOps = (deviceId: number): IDeviceOpsProvider => {
      const ops = this.capabilityRegistry?.getNativeProvider<IDeviceOpsProvider>(
        'device-ops',
        deviceId,
      )
      if (!ops) {
        throw new Error(`[device-manager] device-ops native provider not found for '${deviceId}'`)
      }
      return ops
    }

    // ── Meta persistence layer ─────────────────────────────────────────────────
    //
    // The read/modify/write helpers (settings reads, the single-writer mutex,
    // id allocation, ownership/child/link-source resolution, link reverse-index
    // rebuild) live in `DeviceMetaStore`. Local `const` aliases below preserve
    // the prior closure call surface used throughout the provider literal so no
    // method body changes — only the helpers' home moved.
    // The device ledger. `settings-store` is a hub singleton served by the
    // `sqlite-settings` builtin, which boots before this one — the same door
    // `core-blocks` awaits in its own `onInitialize`. Refusing here rather
    // than degrading: a device-manager that cannot persist would report an
    // empty fleet, and an empty fleet unbinds every camera (D49).
    const settingsStoreApi = this.ctx.api?.settingsStore
    if (!settingsStoreApi) {
      throw new Error(
        '[device-manager] settings-store API not available — refusing to serve a fleet it cannot persist',
      )
    }
    // The identifier index (planning#593) observes every row write from here
    // on; it is seeded from the boot fleet listing below and answers `unknown`
    // until then.
    const identityIndex = new DeviceIdentityIndex()
    const deviceRows = new DeviceRowStore(
      deviceRowBackendOf(settingsStoreApi),
      this.ctx.logger.child('rows'),
      undefined,
      identityIndex,
    )
    await deviceRows.declare()
    this.deviceRows = deviceRows
    // Another owner's migration can re-key or tombstone a row in the engine,
    // inside the settings store's process, where nothing can call this store.
    // Its event drops the copy at once; the event may be lost (D8), and then
    // the stale row is listed for at most `FLEET_ROWS_REVALIDATE_MS`
    // (`fleet-row-memo.ts`, "It expires").
    this.subscribe({ category: EventCategory.MigrationApplied }, () => {
      deviceRows.invalidateFleet()
      deviceConfigMemo.invalidate()
    })
    const deviceConfigReader: DeviceConfigReader = {
      one: (deviceId) => storedSettings.readDeviceStore(deviceId),
      many: (deviceIds) => storedSettings.readDeviceStoreBatch(deviceIds),
    }
    const deviceConfigs: DeviceConfigReads = {
      one: (deviceId) => deviceConfigMemo.read(deviceId, deviceConfigReader),
      many: (deviceIds) => deviceConfigMemo.readMany(deviceIds, deviceConfigReader),
      touched: (deviceId) => deviceConfigMemo.touched(deviceId),
    }
    // The central delete of a device's settings removes this addon's own rows
    // too, behind the wrapped settings view: it names the device as well.
    const allScopes = settingsScopes(this.ctx.api?.settingsStore)
    const deletedDeviceScopes: SettingsScopeAccess | undefined =
      allScopes === undefined
        ? undefined
        : {
            list: () => allScopes.list(),
            keys: (deviceId, addonId) => allScopes.keys(deviceId, addonId),
            clear: async (deviceId) => {
              try {
                return await allScopes.clear(deviceId)
              } finally {
                deviceConfigMemo.touched(deviceId)
              }
            },
          }
    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('[device-manager] ctx.records is required on the hub')
    }
    await records.declare(deviceManagerRecordKinds)
    const rooms = RoomStore.of(records)
    await rooms.load()
    const areas = AreaStore.of(records)
    await areas.load()
    const tagApi = this.ctx.api?.tags
    const tagNames = new TagNames(
      tagApi === undefined
        ? null
        : {
            list: () => tagApi.listTags.query({}),
            ensure: (name) => tagApi.ensureTag.mutate({ name }),
          },
      this.ctx.logger.child('tag-names'),
    )
    deviceRows.setDerivedNames({
      room: (id) => rooms.nameOf(id),
      tag: (id) => tagNames.nameOf(id),
    })
    const tombstones = DeviceTombstoneStore.of(records, this.ctx.logger.child('tombstones'))
    this.adoptionAutopilotImpl = new AdoptionAutopilot({
      ledger: RecordsAdoptionLedger.of(records),
      jobs: this.adoptionJobsImpl,
      resolveProvider: (addonId) => this.requireDeviceAdoptionProvider(addonId),
      tombstones: async () =>
        new Map((await tombstones.listSince(0)).map((t) => [t.deviceId, t.deletedAt])),
      logger: this.ctx.logger.child('adoption'),
    })
    // Identity links (D1063): read once, then kept by the reconciler, which
    // runs after the seed below and on every identity change the index reports.
    const identityLinksStore = IdentityLinksStore.of(records)
    await identityLinksStore.load()
    const identityLinks = new IdentityLinkReconciler({
      candidates: () => identityIndex.linkCandidates(),
      store: identityLinksStore,
      emit: (category, payload) =>
        this.ctx.eventBus.emit({
          id: randomUUID(),
          timestamp: new Date(),
          source: { type: 'device', id: payload.bDeviceId },
          category,
          data: { ...payload },
        }),
      logger: this.ctx.logger.child('identity-links'),
    })
    const proposalStore = DiscoveryProposalStore.of(records)

    // Once per process, read-only: name every stored activation of a RETIRED
    // wrapper, even on a device nobody asks about (task 17 review M1). Not
    // awaited — a slow settings door must not hold the boot; a failed read is
    // said and the first answered bindings pass checks instead.
    void this.staleWrapperActivations.checkOnce(() => readBindingsStoreFresh(this.bindingsDeps))

    // No per-device SOURCE deactivations to replay any more: a collection
    // capability's providers are a DERIVED set (`device-bindings-store.ts`
    // step 0), persisted nowhere, so a hub restart cannot lose an operator
    // decision that no longer exists. The replay this replaced was the read
    // side of a store `getBindings` did not consult (D556 closed fourth).

    // Retire the three fleet blobs this collection replaced — but ONLY once it
    // holds rows. The migration that fills it (`scripts/migrate-device-manager-
    // blobs.mjs`) is an offline step an operator runs, so a hub that boots this
    // build before being migrated must find its blobs INTACT: the purge says so
    // and skips, and the next boot after the migration cleans up.
    try {
      await purgeRetiredSettingsRows(
        deviceRows.retiredRowStore(),
        this.ctx.logger.child('RetiredRows'),
      )
    } catch (err) {
      // Housekeeping never blocks the fleet coming up.
      this.ctx.logger.warn('retired-row purge failed', { meta: { error: errMsg(err) } })
    }

    const metaStore = new DeviceMetaStore(settings, registry, deviceRows, this.addonStoreWriteLock)
    // Runtime-state mirror + debounced disk writer.
    this.stateMirrorImpl = new DeviceStateMirror(this.ctx)
    const stateMirror = this.stateMirrorImpl
    // A command shows at once, before the device confirms it (D1061).
    this.stopCommandHolds = startCommandHolds({
      mirror: stateMirror,
      logger: this.ctx.logger.child('command-holds'),
    })
    // The core decides when a migrated provider re-reads a device (D1062).
    this.stopStateRefresh = startStateRefresh({
      mirror: stateMirror,
      logger: this.ctx.logger.child('state-refresh'),
      onOfflineApplied: (deviceIds) => {
        for (const id of deviceIds) {
          stateMirror.scheduleRuntimeStateDiskWrite(id, settings, 'device-status')
        }
      },
      refresh: async (deviceId, deviceIds, reason) => {
        const api = this.ctx.api
        if (api === undefined) throw new Error('ctx.api not ready')
        await api.deviceStateRefresh.refresh.mutate({ deviceId, deviceIds: [...deviceIds], reason })
      },
      resubscribe: async (deviceId) => {
        const api = this.ctx.api
        if (api === undefined) throw new Error('ctx.api not ready')
        await api.deviceStateRefresh.resubscribe.mutate({ deviceId })
      },
    })
    this.transitions = startDeviceTransitions({
      mirror: stateMirror,
      logger: this.ctx.logger.child('transitions'),
      record: async (transitions) => {
        const api = this.ctx.api
        if (api === undefined) throw new Error('ctx.api not ready')
        await api.deviceTransitions.record.mutate({ transitions: [...transitions] })
      },
      onCommandSettled: (event) =>
        this.ctx.eventBus.emit({
          id: randomUUID(),
          timestamp: new Date(),
          source: { type: 'device', id: event.deviceId },
          category: EventCategory.DeviceCommandSettled,
          data: { ...event },
        }),
    })
    // The claims index, BEFORE any provider method can seed a device (S6): a
    // loaded index lets an unclaimed device's status read and native write
    // skip the row read. It never lets a ROW WRITE skip it — the writer reads
    // first (D677). A failed load is logged by the index and answered
    // `not-loaded`, never [].
    this.fieldClaimsImpl = new FieldClaimsIndex({
      logger: this.ctx.logger.child('claims-index'),
      withAddonStoreWriteLock: this.addonStoreWriteLock,
    })
    const fieldClaims = this.fieldClaimsImpl
    this.claimsSettings = settings
    await fieldClaims.load(settings)
    // The D13 overlay (S3): from here on, `getStatus` of a CLAIMED cap resolved
    // through the registry — tRPC, the status aggregate, a wrapper's native
    // call, a forked child's cross-addon call — answers the mirror's merge, and
    // a device whose claims are not yet known has them resolved (index, then
    // row) before anything is answered (D315). Installed AFTER the index exists:
    // the overlay reads its live view.
    const registryForOverlay = this.capabilityRegistry
    this.uninstallStatusOverlay =
      registryForOverlay !== undefined
        ? installClaimedStatusOverlay(registryForOverlay, {
            mirror: stateMirror,
            claimsIndex: () => fieldClaims.view(),
            settings: () => settings,
            logger: this.ctx.logger.child('claimed-status'),
          })
        : null
    const resolvePersistedById = metaStore.resolvePersistedById
    const idToAddonId = metaStore.idToAddonId

    // ── Provider implementation ───────────────────────────────────────────────

    // Warm the synchronous ownership cache from persistence on boot.
    // `idToAddonId` is kept in sync with every registerDevice/removeDevice the
    // provider serves; the persisted meta store is authoritative but reads are
    // async, and hub-side callers (e.g. `CapabilityRegistry.getNativeProvider`
    // fallback) need ownership without awaiting.
    // `bootRows` is reused below by the location backfill's detection pass so
    // a clean boot pays exactly this one fleet listing, same as before.
    const bootRows = await deviceRows.listAll()
    for (const row of bootRows) idToAddonId.set(row.meta.id, row.meta.addonId)
    identityIndex.seed(bootRows)
    // A device deleted while a removal step failed leaves its links behind;
    // the tombstones name it (D865).
    for (const gone of await tombstones.listSince(0))
      await identityLinks.removeDevice(gone.deviceId)
    identityIndex.onIdentityChanged(() => identityLinks.requestPass())
    identityLinks.requestPass()

    // D3 note: The previous pull-based recovery triggers (`$node.connected` →
    // `syncWorkerNativeCaps` and `AddonRestarted` → `syncWorkerNativeCaps`)
    // have been removed in Task 13. Native caps lost in the Moleculer
    // transport handshake window are recovered lazily: when
    // `resolveNativeCapOwnerSync` / `getBindings` step 4 miss in
    // `remoteNativeCaps`, they fall through to `ctx.kernel.listClusterNativeCaps()`
    // which reads the handshake-fed `HubNodeRegistry` (populated by the D3
    // re-handshake that fires after each worker's device restore completes).

    // Which integration owns a device (D1256): every door that adds one asks this.
    const owners = this.makeDeviceOwners(metaStore)
    const offers = new DiscoveryOffers({
      store: proposalStore,
      owners,
      devices: async () =>
        (await deviceRows.listAll()).map(({ meta }) => ({
          deviceId: meta.id,
          addonId: meta.addonId,
          stableId: meta.stableId,
          name: meta.name,
          integrationId: meta.integrationId ?? null,
        })),
      identities: () => identityIndex.declared(),
      integrations: () => this.ctx.api.integrations.list.query(),
      originStableIds: () => this.discoveryDeps().originStableIds(),
      logger: this.ctx.logger.child('discovery-offers'),
    })
    const discoveryProposals = new DiscoveryProposalService({
      store: proposalStore,
      orchestrator: this.discoveryDeps(),
      providerIds: () => this.listDiscoveryCapableProviderIds(),
      requireProvider: (addonId) => this.requireDeviceProvider(addonId),
      offers,
      logger: this.ctx.logger.child('discovery-proposals'),
    })
    const ownership = this.makeOwnershipRepair(owners, metaStore, records)

    // Dependency context the extracted provider-method modules
    // (`device-meta-actions`, `device-queries`) consume. Bundles the meta store,
    // settings surface, hub registry, bindings deps, the owner rule and the shared
    // `requireDeviceOps` closure with the addon's `providerHost`.
    // `provider` is a lazy getter over the `provider` const declared just below
    // so the query methods that self-call sibling cap methods resolve the live
    // implementation (the getter runs only when a cap method is invoked, well
    // after `provider` is assigned — no TDZ hit).
    const templates = this.makeTemplateActions()
    const pctx: ProviderContext = {
      host: this.providerHost,
      rooms,
      areas,
      freshTagNames: () => tagNames.fresh(),
      tagNameOf: (id) => tagNames.nameOf(id),
      ensureTagIds: (names) => tagNames.ensureIds(names),
      metaStore,
      settings,
      deviceConfigs,
      registry,
      bindingsDeps: this.bindingsDeps,
      migrationGuard: createMigrationGuard(),
      removalFence: this.removalFence,
      removalCleanup: this.removalCleanup,
      tombstones,
      identityLinks,
      removalHooks: {
        api: this.ctx.api,
        logger: this.ctx.logger,
        cleanup: this.removalHooksCleanup,
      },
      secretConfigPaths: this.secretConfigPaths,
      requireDeviceOps,
      owners,
      ownership,
      offers,
      get provider(): IDeviceManagerProvider {
        return provider
      },
      get foldAutopilot(): FoldAutopilot {
        return foldAutopilot
      },
      get featureDeriver(): FeatureDeriver {
        return featureDeriver
      },
    }

    this.ownedCreation = queries.ownedCreationOf(pctx)

    const tvLogger = this.ctx.logger.child('tv-search')
    const tvSearch = new TvSearchService({
      store: proposalStore,
      orchestrator: this.discoveryDeps(),
      providers: this.makeTvProviders(owners, tvLogger),
      offered: () => discoveryProposals.list(),
      // The same devices `media-cast` lists as targets.
      knownTvs: async () =>
        (await deviceRows.listAll())
          .filter(
            ({ registered, meta }) =>
              registered && meta.features?.includes(DeviceFeature.MediaPlayerAcceptedFormats),
          )
          .map(({ meta }) => ({
            deviceId: meta.id,
            addonId: meta.addonId,
            stableId: meta.stableId,
            identifiers: meta.identifiers ?? null,
          })),
      addonName: (addonId) => owners.nameOf(addonId),
      adopt: ({ addonId, candidate }) => queries.adoptDevice(pctx, { addonId, candidate }),
      logger: tvLogger,
    })

    // A container fold the provider declared applies by itself (planning#1204): on the
    // declaration's register, on the child's, and in the boot pass below.
    const foldAutopilot = createFoldAutopilot(pctx, {
      repoint: (repointInput) =>
        repointDeviceReferences(
          pctx,
          { api: this.ctx.api, logger: this.ctx.logger, settings: deletedDeviceScopes },
          repointInput,
        ),
      installedAddons: async () => {
        const api = this.ctx.api
        if (api === undefined) throw new Error('container fold: no api on this context')
        const roster = await api.addons.list.query({})
        return new Set(roster.map((item) => item.manifest.id))
      },
      usedBy: async (deviceId) => {
        const use = await getDeviceUse({ api: this.ctx.api, logger: this.ctx.logger }, deviceId)
        return {
          ...use,
          references: [...use.references, ...(await describeOwnLinks(pctx, deviceId))],
        }
      },
      settingKeys: async (deviceId, addonId) => {
        if (deletedDeviceScopes === undefined) {
          throw new Error('the settings store is not available')
        }
        return await deletedDeviceScopes.keys(deviceId, addonId)
      },
    })
    this.stopFoldAutopilot = () => foldAutopilot.dispose()
    // A removal-hook owner that comes up after this addon is the retry for a fold that waited for it.
    this.subscribe({ category: EventCategory.SystemReadyState }, (event) => {
      if (event.data.capName === DEVICE_REMOVAL_HOOK_CAP && event.data.state === 'ready') {
        foldAutopilot.onOwnerReady()
      }
    })

    // A driver's device form shows the stored MARKER's view and clears at the
    // door (D789): the stored blob is read raw — never through loadConfig — and
    // a clear is the operator's write of `{ $secretClear: true }`.
    this.deviceFormSecrets = {
      readStored: (deviceId) => settings.readDeviceStore(deviceId),
      declaredPaths: (deviceId) => this.secretConfigPaths.get(deviceId) ?? [],
      clear: (deviceId, keys) =>
        metaActions.persistConfig(pctx, {
          deviceId,
          data: Object.fromEntries(keys.map((key) => [key, SECRET_CLEAR])),
          secretConfigPaths: [
            ...new Set([...(this.secretConfigPaths.get(deviceId) ?? []), ...keys]),
          ],
        }),
    }

    // Location alignment (D352): the ONE-SHOT backfill that repairs containers
    // whose location predates `setLocation`'s cascade (their descendants sit at
    // `location: null`, invisible to the picker's same-location suggestions), plus the every-boot detection
    // that WARNS about any residual misalignment. Housekeeping never blocks the
    // fleet coming up — same posture as the retired-row purge above.
    try {
      await runLocationBackfillAtBoot(pctx, bootRows)
    } catch (err) {
      this.ctx.logger.warn('location backfill failed — fleet boots without it', {
        meta: { error: errMsg(err) },
      })
    }
    try {
      await aliasActions.runDeviceAliasBackfillAtBoot(pctx)
    } catch (err) {
      this.ctx.logger.warn(
        'device alias backfill failed — rows without an alias wait for their next registration',
        {
          meta: { error: errMsg(err) },
        },
      )
    }
    try {
      await runLinkedDevicesManualBackfillAtBoot(pctx)
    } catch (err) {
      this.ctx.logger.warn(
        'linked-devices manual backfill failed — auto links are NOT materialised',
        {
          meta: { error: errMsg(err) },
        },
      )
    }

    const provider: IDeviceManagerProvider & {
      resolveDeviceOwnerSync: (deviceId: number) => string | null
      resolveNativeCapOwnerSync: (
        capName: string,
        deviceId: number,
      ) => { addonId: string; nodeId: string } | null
    } = {
      // ── Sync ownership + native-cap resolvers ───────────────────────────────
      // Thin delegators over device-sync-resolvers.ts (see there for the full
      // resolution-order docs). These back CapabilityRegistry's native fallback.
      resolveDeviceOwnerSync: (deviceId: number): string | null =>
        syncResolvers.resolveDeviceOwnerSync(pctx, deviceId),
      resolveNativeCapOwnerSync: (
        capName: string,
        deviceId: number,
      ): { addonId: string; nodeId: string } | null =>
        syncResolvers.resolveNativeCapOwnerSync(pctx, capName, deviceId),

      // ── Persistence + meta actions (see device-meta-actions.ts) ─────────────
      // Thin delegators over the extracted meta-action functions; `pctx` carries
      // the meta store + settings + host state they read/write.
      allocateDeviceId: (input) => metaActions.allocateDeviceId(pctx, input),
      migrateDevice: (input) => metaActions.migrateDevice(pctx, input),
      repairMigrationSecrets: (input) => metaActions.repairMigrationSecrets(pctx, input),
      registerDevice: (input) => metaActions.registerDevice(pctx, input),
      removeDevice: (input) => metaActions.removeDevice(pctx, input),
      listDeletedSince: ({ sinceMs }) => tombstones.listSince(sinceMs),
      getDeviceUse: ({ deviceId }) =>
        getDeviceUse({ api: this.ctx.api, logger: this.ctx.logger }, deviceId),
      repointDeviceReferences: (input) =>
        repointDeviceReferences(
          pctx,
          {
            api: this.ctx.api,
            logger: this.ctx.logger,
            settings: deletedDeviceScopes,
          },
          input,
        ),
      cleanupDeletedDevicesData: (input) =>
        cleanupDeletedDevicesData(
          {
            api: this.ctx.api,
            logger: this.ctx.logger,
            settings: deletedDeviceScopes,
            reads: {
              readFleet: async () => {
                const rows = await deviceRows.listAll()
                return { ids: rows.map((r) => r.meta.id), rowCount: await deviceRows.count() }
              },
            },
          },
          input,
        ),
      persistConfig: (input) => metaActions.persistConfig(pctx, input),
      loadConfig: (input) => metaActions.loadConfig(pctx, input),
      loadMeta: (input) => metaActions.loadMeta(pctx, input),
      setName: (input) => metaActions.setName(pctx, input),
      setAlias: (input) => aliasActions.setAlias(pctx, input),
      renderDeviceTemplates: (input) => templates.render(input),
      checkDeviceTemplates: (input) => templates.check(input),
      setLocation: (input) => metaActions.setLocation(pctx, input),
      setTags: (input) => metaActions.setTags(pctx, input),
      setType: (input) => metaActions.setType(pctx, input),
      setIntegrationId: (input) => metaActions.setIntegrationId(pctx, input),
      moveToIntegration: (input) => metaActions.moveToIntegration(pctx, input),
      previewDeviceOwner: (input) => queries.previewDeviceOwner(pctx, input),
      ownershipReport: () => ownership.report(),
      repairOwnership: (scope) => ownership.repair(scope),
      setLinkDeviceId: (input) => metaActions.setLinkDeviceId(pctx, input),
      setOwner: (input) => metaActions.setOwner(pctx, input),
      setPrimaryChildEntityId: (input) => metaActions.setPrimaryChildEntityId(pctx, input),
      setChildLayout: (input) => metaActions.setChildLayout(pctx, input),
      setPrimaryChildPreference: (input) => metaActions.setPrimaryChildPreference(pctx, input),
      setRole: (input) => metaActions.setRole(pctx, input),
      setDisplay: (input) => metaActions.setDisplay(pctx, input),
      setTileChoice: (input) => metaActions.setTileChoice(pctx, input),
      setIdentifiers: (input) => setIdentifiers(pctx, input),
      listIdentityCandidates: async () => identityIndex.candidates(),
      setAttachedIdentifiers: (input) => setAttachedIdentifiers(pctx, input),
      listIdentityLinks: async (input) => identityLinks.list(input?.deviceId),
      confirmIdentityLink: ({ linkId }) => identityLinks.confirm(linkId),
      dismissIdentityLink: ({ linkId }) => identityLinks.dismiss(linkId),
      unlinkIdentity: ({ linkId }) => identityLinks.unlink(linkId),
      relinkIdentity: ({ linkId }) => identityLinks.relink(linkId),
      getRoleDisplayDefaults: (input) => metaActions.getRoleDisplayDefaults(pctx, input),
      setRoleDisplayDefaults: (input) => metaActions.setRoleDisplayDefaults(pctx, input),
      applyInitialMeta: (input) => metaActions.applyInitialMeta(pctx, input),
      setMetadata: (input) => metaActions.setMetadata(pctx, input),
      setDisabled: (input) => metaActions.setDisabled(pctx, input),
      loadRuntimeState: (input) => metaActions.loadRuntimeState(pctx, input),
      listAreas: () => areaActions.listAreas(pctx),
      ensureArea: (input) => areaActions.ensureArea(pctx, input),
      updateArea: (input) => areaActions.updateArea(pctx, input),
      deleteArea: (input) => areaActions.deleteArea(pctx, input),
      setDeviceArea: (input) => areaActions.setDeviceArea(pctx, input),
      previewLinkDevices: (input) => linkedPicks.previewLinkDevices(pctx, input),
      linkDevices: (input) => linkedPicks.linkDevices(pctx, input),
      previewPlaceDevice: (input) => areaPlacement.previewPlaceDevice(pctx, input),
      placeDeviceInArea: (input) => areaPlacement.placeDeviceInArea(pctx, input),
      previewPlaceArea: (input) => areaPlacement.previewPlaceArea(pctx, input),
      placeAreaUnder: (input) => areaPlacement.placeAreaUnder(pctx, input),
      ensureRoom: (input) => roomActions.ensureRoom(pctx, input),
      listRooms: () => roomActions.listRooms(pctx),
      updateRoom: (input) => roomActions.updateRoom(pctx, input),
      deleteRoom: (input) => roomActions.deleteRoom(pctx, input),
      listLocations: () => roomActions.listLocations(pctx),
      addLocation: (input) => roomActions.addLocation(pctx, input),
      removeLocation: (input) => roomActions.removeLocation(pctx, input),
      renameLocation: (input) => roomActions.renameLocation(pctx, input),
      listLocationIcons: () => roomActions.listLocationIcons(pctx),
      setLocationIcon: (input) => roomActions.setLocationIcon(pctx, input),
      listLocationDescriptions: () => roomActions.listLocationDescriptions(pctx),
      setLocationDescription: (input) => roomActions.setLocationDescription(pctx, input),
      listSiteZones: () => roomActions.listSiteZones(pctx),
      setSiteZone: (input) => roomActions.setSiteZone(pctx, input),
      removeSiteZone: (input) => roomActions.removeSiteZone(pctx, input),
      renameSiteZone: (input) => roomActions.renameSiteZone(pctx, input),
      setLocationZone: (input) => roomActions.setLocationZone(pctx, input),

      // ── Queries + live runtime + provider/adoption ops (see device-queries.ts) ─
      // Thin delegators over the extracted query/live functions.
      listPersistedByAddon: (input) => queries.listPersistedByAddon(pctx, input),
      listAll: (input) => queries.listAll(pctx, input),
      getDevice: (input) => queries.getDevice(pctx, input),
      getDeviceReport: (input) => this.getDeviceReport(pctx, input),
      getChildren: (input) => queries.getChildren(pctx, input),
      getChildrenBatch: (input) => queries.getChildrenBatch(pctx, input),

      // ── Linked devices (see device-linked-devices.ts) ─────────────────────
      // Single read surface; configuration is the `linked-devices` extension
      // slot (device-extension-linked-slot.ts, D648/D655).
      getLinkedDevices: (input) => getLinkedDevices(pctx, input),
      getLinkedDevicesBatch: (input) => getLinkedDevicesBatch(pctx, input),
      getStreamSources: (input) => queries.getStreamSources(pctx, input),
      getConfigSchema: (input) => queries.getConfigSchema(pctx, input),
      getSettingsSchema: (input) => queries.getSettingsSchema(pctx, input),
      updateConfig: (input) => queries.updateConfig(pctx, input),
      enable: (input) => queries.enable(pctx, input),
      disable: (input) => queries.disable(pctx, input),
      remove: (input) => queries.remove(pctx, input),
      removeByIntegration: (input) => queries.removeByIntegration(pctx, input),
      getStreamProfileMap: (input) => queries.getStreamProfileMap(pctx, input),
      setStreamProfileMap: (input) => queries.setStreamProfileMap(pctx, input),
      probeStreams: (input) => queries.probeStreams(pctx, input),
      discoverDevices: (input) => queries.discoverDevices(pctx, input),
      adoptDevice: (input) => queries.adoptDevice(pctx, input),
      getCreationSchema: (input) => queries.getCreationSchema(pctx, input),
      createDevice: (input) => queries.createDevice(pctx, input),
      testCreationField: (input) => queries.testCreationField(pctx, input),
      adoptionListCandidateFilters: async (input) => {
        const provider = await this.requireDeviceAdoptionProvider(input.addonId)
        return provider.listCandidateFilters({ integrationId: input.integrationId })
      },
      adoptionListCandidates: (input) => queries.adoptionListCandidates(pctx, input),
      adoptionRefresh: (input) => queries.adoptionRefresh(pctx, input),
      adoptionRefreshCandidates: (input) => queries.adoptionRefreshCandidates(pctx, input),
      adoptionAdopt: (input) => queries.adoptionAdopt(pctx, input),
      adoptionPreviewPicked: (input) => adoptionPicked.adoptionPreviewPicked(pctx, input),
      adoptionAdoptPicked: (input) => adoptionPicked.adoptionAdoptPicked(pctx, input),
      adoptionRelease: (input) => queries.adoptionRelease(pctx, input),
      adoptionStartJob: (input) => queries.adoptionStartJob(pctx, input),
      adoptionListJobs: (input) => queries.adoptionListJobs(pctx, input),
      adoptionCancelJob: (input) => queries.adoptionCancelJob(pctx, input),
      adoptionResync: (input) => queries.adoptionResync(pctx, input),
      getDeviceForms: (input) => getDeviceForms(pctx, input),
      setDeviceForm: (input) => setDeviceForm(pctx, input),
      adoptionGetMode: (input) => queries.adoptionGetMode(pctx, input),
      adoptionSetMode: (input) => queries.adoptionSetMode(pctx, input),
      adoptionListRecords: (input) => queries.adoptionListRecords(pctx, input),

      // ── Aggregated network discovery coordinator ─────────────────────────
      discoveryProviders: async () => {
        const ids = await this.listDiscoveryCapableProviderIds()
        return {
          providers: ids.map((addonId) => ({
            addonId,
            label: this.discoveryProviderLabel(addonId),
          })),
        }
      },
      discoverAllProviders: async (input) => {
        const ids = await this.listDiscoveryCapableProviderIds()
        const outcomes = await discoverProviders(this.discoveryDeps(), {
          addonIds: ids,
          ...(input.subnets !== undefined ? { subnets: input.subnets } : {}),
        })
        return {
          groups: await Promise.all(
            outcomes.map(async (o) => ({
              addonId: o.addonId,
              label: this.discoveryProviderLabel(o.addonId),
              candidates: await offers.scanned(o.addonId, o.candidates),
              error: o.error,
            })),
          ),
        }
      },
      discoverProvider: async (input) => {
        const [outcome] = await discoverProviders(this.discoveryDeps(), {
          addonIds: [input.addonId],
          ...(input.params !== undefined ? { params: input.params } : {}),
          ...(input.subnets !== undefined ? { subnets: input.subnets } : {}),
        })
        if (outcome?.error) throw new Error(outcome.error)
        return {
          candidates: await offers.scanned(
            input.addonId,
            outcome?.candidates ?? [],
            input.integrationId,
          ),
        }
      },
      listDiscoveryProposals: async (input) => ({
        proposals: await discoveryProposals.list(input),
      }),
      dismissDiscoveryProposal: async (input) => ({
        dismissed: await discoveryProposals.dismiss(input.id),
      }),
      restoreDiscoveryProposal: async (input) => ({
        restored: await discoveryProposals.restore(input.id),
      }),
      reportDiscoveryObservations: (input) =>
        discoveryProposals.reportObservations(input.observations),
      runDiscoverySweep: () => discoveryProposals.runSweep(),
      startTvSearch: () => tvSearch.start(),
      getTvSearch: () => tvSearch.read(),
      addFoundTv: ({ id }) => tvSearch.add(id),
      providerCreationType: async (input) => {
        const provider = await this.requireDeviceProvider(input.addonId)
        return provider.getManualCreationType(
          input.integrationId !== undefined ? { integrationId: input.integrationId } : {},
        )
      },
      providerDiscoveryParamsSchema: async (input) => {
        const provider = await this.requireDeviceProvider(input.addonId)
        return provider.getDiscoveryParamsSchema({})
      },

      testField: (input) => queries.testField(pctx, input),
      getBindings: async (input) => {
        const result = await this.getBindings({ deviceId: input.deviceId })
        return { deviceId: input.deviceId, entries: result.entries }
      },
      getBindingsBatch: (input) => this.getBindingsBatch({ deviceIds: input.deviceIds }),
      getAllBindings: async () => {
        return this.getAllBindings()
      },
      listDeviceIdsByCaps: (input) => this.listDeviceIdsByCaps({ capNames: input.capNames }),
      setWrapperActive: async (input) => {
        return this.setWrapperActive({
          deviceId: input.deviceId,
          capName: input.capName,
          wrapperAddonId: input.wrapperAddonId,
          active: input.active,
        })
      },
      getWrapperActivation: (input) =>
        readWrapperActivation(this.wrapperActivationDeps, {
          deviceId: input.deviceId,
          capName: input.capName,
        }),
      listWrappersForCap: async (input) => this.listWrappersForCap(input),
      listBindableCapsForDeviceType: async (input) => this.listBindableCapsForDeviceType(input),

      // ── Device-details aggregators ──────────────────────────────────────

      getDeviceSettingsAggregate: async (input) => {
        return this.getDeviceAggregate(input.deviceId, 'settings')
      },
      getDeviceLiveInfoAggregate: async (input) => {
        return this.getDeviceAggregate(input.deviceId, 'live')
      },
      getDeviceAggregate: async (input) => {
        // Run both aggregations in parallel — the live + settings passes
        // enumerate the same provider set but call different methods, so
        // there's no overlap to serialize.
        const [settingsAggregate, live] = await Promise.all([
          this.getDeviceAggregate(input.deviceId, 'settings'),
          this.getDeviceAggregate(input.deviceId, 'live'),
        ])
        return { settings: settingsAggregate, live }
      },
      runDeviceAction: async (input: { deviceId: number; action: string; input: unknown }) => {
        return this.dispatchDeviceAction(input.deviceId, input.action, input.input)
      },
      updateDeviceField: async (input) => {
        return this.updateDeviceField({
          deviceId: input.deviceId,
          writerCapName: input.writerCapName,
          writerAddonId: input.writerAddonId,
          key: input.key,
          value: input.value,
        })
      },
      updateDeviceFieldsBatch: async (input) => {
        return this.updateDeviceFieldsBatch({ deviceId: input.deviceId, changes: input.changes })
      },
      getDeviceStatusAggregate: async (input) => this.getDeviceStatusAggregate(input),
      getDeviceStatusAggregateBatch: async (input) =>
        getDeviceStatusAggregateBatch(this.aggregationDeps, input),
      getWireableFields: (input) => getWireableFields(this.aggregationDeps, input),
      search: (input) => this.searchDevices(pctx, input),
    }

    this.ctx.logger.info('registered device-manager capability', {
      meta: { liveRegistry: registry !== null },
    })

    // Fan-out device events to ancestor scopes. Runs only when a live
    // registry is available on this node — forked workers that don't
    // own the registry rely on the hub's propagator (events cross the
    // Moleculer bridge already, propagation is idempotent with the
    // `via` guard so emitting on both sides is safe).
    if (registry) {
      this.propagator = new DeviceEventPropagator({
        eventBus: this.ctx.eventBus,
        getParentOf: (id) => registry.getById(id)?.parentDeviceId ?? null,
        logger: {
          warn: (msg, meta) => this.ctx.logger.warn(msg, meta ?? {}),
          debug: (msg, meta) => this.ctx.logger.debug(msg, meta ?? {}),
        },
      })
      this.propagator.start()
      this.ctx.logger.info('device-event-propagator started')
    }

    // `deviceState` cap — generic cross-process surface over the
    // hub mirror. Drivers don't implement this directly; we mount
    // the singleton here so any addon / UI can read any cap's
    // runtime-state slice without the cap having to define its own
    // getStatus / onChanged.
    const deviceStateProvider = {
      getSnapshot: async (input: {
        deviceId: number
      }): Promise<Record<string, Record<string, unknown>>> => {
        return stateMirror.snapshotForDevice(input.deviceId)
      },
      // The EFFECTIVE slice: the merge every consumer sees (D663), with a held
      // command over it (D1061) — unless the reader asks for the CONFIRMED one.
      getCapSlice: async (input: {
        deviceId: number
        capName: string
        confirmed?: boolean
      }): Promise<Record<string, unknown> | null> => {
        return stateMirror.capSlice(
          input.deviceId,
          input.capName,
          input.confirmed === true ? 'confirmed' : 'effective',
        )
      },
      // The NATIVE slice — the shadow under a `replace` claim, for the owner's
      // derived reads. Admin-only at the cap (D224): the public event channel
      // refuses the shadow to everyone but the composer, and so does this.
      getNativeCapSlice: async (input: {
        deviceId: number
        capName: string
      }): Promise<Record<string, unknown> | null> => {
        return stateMirror.nativeSlice(input.deviceId, input.capName)
      },
      // Whole-system warm-boot dump. Iterates the mirror once and
      // returns a deeply-cloned `{[deviceId]: {[capName]: slice}}`
      // payload so callers (SystemManager, dashboards) seed their
      // local mirror with one round-trip instead of N per-device
      // calls. Empty inner record for devices with no slices yet.
      getAllSnapshots: async (input?: {
        confirmed?: boolean
      }): Promise<Record<string, Record<string, Record<string, unknown>>>> => {
        return stateMirror.allSnapshots(input?.confirmed === true ? 'confirmed' : 'effective')
      },
      // Canonical cross-layer write — the single entrypoint every
      // caller funnels through. In-process providers reach it via
      // `BaseDevice.runtimeState.setCapState` (which delegates here);
      // system-scope addons (e.g. the orchestrator writing a camera's
      // effective motion slice, D696) call this cap method directly
      // through `ctx.api.deviceState.setCapSlice.mutate(...)`.
      setCapSlice: async (input: {
        deviceId: number
        capName: string
        slice: Record<string, unknown>
      }): Promise<void> => {
        const { deviceId, capName, slice } = input
        const persisted = await resolvePersistedById(deviceId)
        if (!persisted)
          throw new Error(`[device-manager] setCapSlice: unknown device id=${deviceId}`)
        // A native write is never applied without knowing whether a claim
        // governs it (D49, D663): index first, single-flight (ruling S6). A
        // loaded index that does not name the device answers with no read,
        // so a transient row-read failure never costs the live slice and its
        // event. That is ALL the index vouches for: the device's row is still
        // unread, and the WRITER reads it before the first byte reaches disk
        // (D677) — the boot-time `zones` write that once replaced a camera's
        // whole row with one slice now merges into it. A read the index cannot
        // spare that fails REFUSES the write: the throw propagates to the
        // worker, which logs it and re-sends (D391). A device already seeded
        // (every device `loadRuntimeState` booted) pays nothing here.
        if (capName === 'device-status' && !stateMirror.hasIntegrationNote(deviceId)) {
          // D1099: the integration a child device belongs to is on its row, or on its parent's.
          const integrationId =
            persisted.meta.integrationId ??
            (persisted.meta.parentDeviceId === null
              ? undefined
              : (await resolvePersistedById(persisted.meta.parentDeviceId))?.meta.integrationId)
          if (integrationId !== undefined) {
            stateMirror.noteIntegration(
              deviceId,
              integrationGroupKey(persisted.addonId, integrationId),
            )
          }
        }
        if (!stateMirror.isSeeded(deviceId)) {
          await stateMirror.ensureSeeded(deviceId, settings, fieldClaims.view())
        }
        // Mirror update + onChanged event are synchronous and ordered;
        // disk write is debounced so frequent writes (motion phase
        // transitions, battery pushes) collapse to one fsync per
        // RUNTIME_STATE_DEBOUNCE_MS window.
        //
        // Only a slice that actually CHANGED reaches the disk. Polled
        // providers re-push the value they last read on every tick, and the
        // blob written for an unchanged mirror is byte-identical to the one
        // already stored — so the write is pure cost, and the cost is a
        // synchronous better-sqlite3 transaction that blocks hub-main's event
        // loop for as long as the filesystem takes to answer (measured on the
        // live hub: 1.9-18.3 s stalls, main thread in state D). Nothing is
        // dropped by skipping it: the mirror is the authority, and the write
        // that persisted this exact content already happened.
        //
        // What reaches disk is narrower still: only a cap that declared
        // `durability: 'restored'` arms the writer, and only a blob that
        // differs from what is on disk in a NON-clock field is written. Both
        // gates live in `scheduleRuntimeStateDiskWrite`; the mirror and the
        // `DeviceStateChanged` event above are unaffected by either, because a
        // refresh is detected by a clock advancing and suppressing that would
        // make a successful poll look like a failed one.
        const changed = stateMirror.applySingleCapUpdate(deviceId, capName, slice)
        if (changed) stateMirror.scheduleRuntimeStateDiskWrite(deviceId, settings, capName)
      },
      // Per-field claims (D663), admin-only: index first on a claim, row first
      // on a release; a device under migration is refused by name.
      ...createDeviceStateClaimMethods({
        mirror: stateMirror,
        index: fieldClaims,
        settings,
        logger: this.ctx.logger.child('claims'),
        deviceExists: async (deviceId) => (await resolvePersistedById(deviceId)) !== null,
        migrationInFlight: (deviceId) => pctx.migrationGuard.isInFlight(deviceId),
      }),
    }

    // Device features follow the bindings (#459): every binding change settles
    // the device, and a boot pass settles the fleet for the events that were
    // dropped or fired before this subscription existed.
    const localNodeId = this.ctx.kernel.localNodeId ?? 'hub'
    const featureDeriver = new FeatureDeriver({
      bindingsOf: (deviceId) => getBindingsVerdict(this.bindingsDeps, { deviceId }),
      allBindings: () => getAllBindingsVerdicts(this.bindingsDeps),
      apply: (deviceId, entries, retractedCaps) =>
        metaActions.applyDerivedFeatures(pctx, deviceId, entries, retractedCaps),
      wouldChange: (deviceId, entries, retractedCaps) =>
        metaActions.derivedFeaturesWouldMove(pctx, deviceId, entries, retractedCaps),
      ownerAddonId: (deviceId) => syncResolvers.resolveDeviceOwnerSync(pctx, deviceId),
      nodeOnline: (nodeId) =>
        nodeId === localNodeId || (this.ctx.kernel.isNodeRegistered?.(nodeId) ?? false),
      connectionOf: (nodeId) =>
        nodeId === localNodeId
          ? IN_PROCESS_CONNECTION
          : (this.ctx.kernel.childConnectionOf?.(nodeId) ?? null),
      ownerListing: (deviceId) =>
        ownerCapListing(
          {
            local: this.bindingsDeps.capabilityRegistry ?? null,
            localNodeId,
            childDeviceCaps: this.ctx.kernel.childDeviceCaps,
          },
          deviceId,
          syncResolvers.resolveDeviceOwnerSync(pctx, deviceId),
        ),
      claimsKnown: () => fieldClaims.load(settings),
      logger: this.ctx.logger.child('features'),
    })
    const unsubscribeBindingEvents = subscribeFeatureDeriver(
      this.ctx.eventBus,
      featureDeriver,
      localNodeId,
    )
    // A hub child's register frame says what changed in its device caps over a
    // channel that does not drop (planning#1510): the push cache is brought in
    // line with it and every device it touched is settled, with or without the
    // event that announced the change. What the frame's connection stopped
    // listing is a retraction candidate of that connection.
    const childFrameLogger = this.ctx.logger.child('features')
    const unsubscribeChildFrames = this.ctx.kernel.onChildNativeCapsChanged?.((change) => {
      for (const { deviceId, served, retractions } of applyChildNativeCapsChange(
        this.remoteNativeCaps,
        change,
        childFrameLogger,
      )) {
        featureDeriver.capsServed(deviceId, served)
        void featureDeriver.onBindingsChanged(deviceId, retractions, 'child-frame')
      }
    })
    this.unsubscribeFeatureDeriver = () => {
      unsubscribeBindingEvents()
      unsubscribeChildFrames?.()
      featureDeriver.dispose()
    }
    // A claims index that could not load at boot loads later (on demand, or with the
    // next claim write): the settles it deferred run again then, from the same event.
    fieldClaims.onLoaded(() => void featureDeriver.reconcileAll())
    void featureDeriver.reconcileAll()

    this.callCensusTimer = setInterval(() => {
      const window = this.callCensus.drain(DEVICE_MANAGER_CALL_TOP_N)
      if (window.totalCalls === 0) return
      this.ctx.logger.info(formatDeviceManagerCallWindow(window), {
        meta: {
          totalCalls: window.totalCalls,
          keys: window.keys,
          overflowCalls: window.overflowCalls,
          top: window.top,
        },
      })
    }, DEVICE_MANAGER_CALL_CENSUS_WINDOW_MS)
    this.callCensusTimer.unref()

    // Parents whose declaration is not applied yet, or whose change of form was cut short, get their pass now; it runs behind the
    // boot (a slow owner must not hold it) and a blocked one waits for its next register.
    void foldAutopilot
      .reconcile(
        bootRows
          .filter((row) => row.meta.fold !== undefined || row.meta.formChange !== undefined)
          .map((row) => row.meta.id),
      )
      .catch((err: unknown) => {
        this.ctx.logger.warn('container fold boot pass failed', {
          meta: { error: errMsg(err) },
        })
      })
    return [
      {
        capability: deviceManagerCapability,
        provider: withDeviceManagerCallCensus(provider, this.callCensus),
      },
      { capability: deviceStateCapability, provider: deviceStateProvider },
      // The `linked-devices` extension slot (D648), over `_linkedDeviceIds`.
      {
        capability: deviceExtensionCapability,
        provider: createDeviceManagerExtensionProvider(pctx),
      },
    ]
  }

  private get removalCleanup(): RemovalCleanup {
    if (this.removalCleanupImpl === null) {
      this.removalCleanupImpl = createRemovalCleanup({ logger: this.ctx.logger })
    }
    return this.removalCleanupImpl
  }

  private get removalHooksCleanup(): RemovalCleanup {
    if (this.removalHooksCleanupImpl === null) {
      this.removalHooksCleanupImpl = createRemovalCleanup({
        logger: this.ctx.logger,
        label: 'device removal hooks',
        concurrent: true,
      })
    }
    return this.removalHooksCleanupImpl
  }

  /**
   * The template actions read device rows (alias), bindings (caps) and the
   * runtime-state slices (`device-state`) — all through what this addon already
   * owns. Built once per boot;
   */
  private makeTemplateActions(): DeviceTemplateActions {
    this.templateActions?.dispose()
    const actions = new DeviceTemplateActions(this.ctx.logger, {
      findByAlias: async (alias) => {
        const row = await this.deviceRows?.findByAlias(alias)
        if (row === undefined || row === null) return null
        return {
          deviceId: row.meta.id,
          addonId: row.meta.addonId,
          stableId: row.meta.stableId,
          alias,
        }
      },
      findById: async (deviceId) => {
        const row = await this.deviceRows?.get(deviceId)
        if (row === undefined || row === null) return null
        return {
          deviceId: row.meta.id,
          addonId: row.meta.addonId,
          stableId: row.meta.stableId,
          alias: row.meta.alias ?? '',
        }
      },
      capsOf: async (deviceId) =>
        (await this.getBindings({ deviceId })).entries.map((entry) => entry.capName),
      fetchSlice: async (deviceId, cap) => {
        const api = this.ctx.api
        if (api === undefined) throw new Error('ctx.api not ready')
        return api.deviceState.getCapSlice.query({ deviceId, capName: cap })
      },
    })
    this.templateActions = actions
    return actions
  }

  protected async onShutdown(): Promise<void> {
    if (this.callCensusTimer !== null) clearInterval(this.callCensusTimer)
    this.callCensusTimer = null
    this.templateActions?.dispose()
    this.templateActions = null
    await this.transitions?.stop()
    this.transitions = null
    this.stopStateRefresh?.()
    this.stopStateRefresh = null
    this.stopCommandHolds?.()
    this.stopCommandHolds = null
    this.stopFoldAutopilot?.()
    this.stopFoldAutopilot = null
    this.removalCleanupImpl?.dispose()
    this.removalCleanupImpl = null
    this.removalHooksCleanupImpl?.dispose()
    this.removalHooksCleanupImpl = null
    this.propagator?.stop()
    this.propagator = null
    this.unsubscribeFeatureDeriver?.()
    this.unsubscribeFeatureDeriver = null
    this.uninstallStatusOverlay?.()
    this.uninstallStatusOverlay = null
    // Flush any pending debounced runtime-state disk writes so a
    // graceful shutdown doesn't drop the latest mirror state.
    await this.stateMirrorImpl?.flushPendingWrites(this.ctx.settings)
  }
}

export default DeviceManagerAddon
