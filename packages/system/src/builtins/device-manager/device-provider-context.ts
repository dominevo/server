/**
 * Shared dependency context for the device-manager provider-method modules
 * (`device-meta-actions`, `device-queries`). The `IDeviceManagerProvider`
 * implementation was a single ~1800-line object literal closing over
 * `onInitialize` locals AND the addon `this`. Splitting it into focused modules
 * requires an explicit context (DI) instead of those captures.
 *
 * `ProviderHost` is the narrow slice of the addon instance the extracted
 * functions reach (mostly private fields exposed through a host object the
 * addon builds). `ProviderContext` bundles that host with the meta store, the
 * settings surface, the hub registry, and the shared closure
 * (`requireDeviceOps`) and the owner rule. Behavior is unchanged — the
 * functions read/write exactly the same state the closures did.
 */
import type {
  AddonContext,
  ICapabilityRegistry,
  IDeviceAdoptionProvider,
  IDeviceManagerProvider,
  IDeviceOpsProvider,
  IDeviceRegistry,
  InferProvider,
} from '@dominevo/types'
import { deviceProviderCapability } from '@dominevo/types'
import type { AdoptionAutopilot } from './adoption-autopilot.js'
import type { AdoptionJobEngine } from './adoption-job-engine.js'
import type { AreaStore } from './area-store.js'
import type { RoomStore } from './room-store.js'
import type { BindingsDeps } from './device-bindings-store.js'
import type { DeviceConfigReads } from './device-config-memo.js'
import type { DeviceManagerSettings, DeviceMetaStore } from './device-meta-store.js'
import type { DeviceOwners } from './device-owner.js'
import type { DiscoveryOffers } from './discovery-offers.js'
import type { DiscoveryOrchestratorDeps } from './discovery-orchestrator.js'
import type { FieldClaimsIndex } from './field-claims-index.js'
import type { OwnedCaps } from './field-ownership.js'
import type { MigrationGuard } from './migrate-guard.js'
import type { OwnershipRepair } from './ownership-repair.js'
import type { DeviceTombstoneStore } from './device-tombstone-store.js'
import type { RemovalHookDeps } from './device-removal-hooks.js'
import type { RemovalCleanup } from './removal-cleanup.js'
import type { RemovalFence } from './removal-fence.js'
import type { SecretConfigPathRegistry } from './secret-config-paths.js'
import type { SeedMode } from './device-state-mirror.js'
import type { MirrorWriteHold } from './mirror-row-writer.js'
import type { FoldAutopilot } from './container-fold.js'
import type { FeatureDeriver } from './feature-deriver.js'
import type { IdentityLinkReconciler } from './identity-link-reconciler.js'

type IDeviceProviderCap = InferProvider<typeof deviceProviderCapability>

/**
 * The addon-instance surface the extracted provider functions need. Exposed by
 * the addon as a host object so the functions never capture `this` directly and
 * the addon stays the sole owner of its private state.
 */
export interface ProviderHost {
  readonly ctx: AddonContext
  readonly capabilityRegistry: ICapabilityRegistry | undefined
  /** Push-fed remote native-cap cache (numeric deviceId → capName → owner). */
  readonly remoteNativeCaps: Map<number, Map<string, { addonId: string; nodeId: string }>>
  /**
   * Seed the runtime-state mirror for a device (no events). `fill` (the boot
   * path) only fills caps memory lacks; `replace` (the migration reseed) makes
   * the mirror answer exactly this blob — the row now belongs to different
   * hardware, so whatever memory held is the wrong device's state (D663).
   */
  seedMirror(deviceId: number, blob: Record<string, unknown>, mode?: SeedMode): void
  /**
   * Seed the mirror from a device's STORED row and return the row under the
   * current field names; a row carrying a renamed field is rewritten once.
   */
  seedMirrorFromRow(
    deviceId: number,
    row: Record<string, unknown>,
    settings: DeviceManagerSettings,
  ): Record<string, unknown>
  /**
   * Drain the mirror's debounced writer on these devices and hold it off their
   * rows until `release` — a migration swapping the rows must not race a write
   * that read the pre-swap hardware's blob (D663).
   */
  holdMirrorWrites(
    deviceIds: readonly number[],
    settings: DeviceManagerSettings,
  ): Promise<MirrorWriteHold>
  /**
   * The claims the mirror holds for a device — accepted ones included, whose
   * write-through may not have landed yet. A migration's second look (D663).
   */
  mirrorOwnedCaps(deviceId: number): OwnedCaps
  /**
   * Forget a REMOVED device in the mirror: cancel its armed row write, await
   * one in flight, drop its slices, claims and baseline (D677). Called before
   * the row is cleared, so no write lands an orphan row after it.
   */
  forgetMirrorDevice(deviceId: number): Promise<void>
  /** Reset a stale per-session `feature-probe` timestamp before mirror seeding. */
  withResetSessionProbe(blob: Record<string, unknown>): Record<string, unknown>
  /** The per-field claims index (D663) — `removeDevice` prunes a removed device from it. */
  readonly fieldClaims: FieldClaimsIndex
  /** Resolve a device's real `online` flag from the mirrored device-status slice. */
  resolveDeviceOnline(deviceId: number, fallbackOnline: boolean): boolean
  /** Resolve a device's `lastSeenAt` from the mirrored device-status slice; undefined = unknown. */
  resolveDeviceLastSeen(deviceId: number): number | undefined
  /** Resolve a device's `probed` flag from the mirrored feature-probe slice. */
  resolveDeviceProbed(deviceId: number): boolean
  /** Whether the device has a function native cap; `undefined` while none is registered (unknown). */
  resolveHasFunctionCap(deviceId: number): boolean | undefined
  /** Wait for a device-provider by addonId, returning null on timeout. */
  waitDeviceProvider(addonId: string, timeoutMs?: number): Promise<IDeviceProviderCap | null>
  /** Require a device-provider by addonId — throws if not found. */
  requireDeviceProvider(addonId: string): Promise<IDeviceProviderCap>
  /** What network discovery needs: provider lookup, the engine, the owned-origin read (`discoverProviders`). */
  discoveryDeps(): DiscoveryOrchestratorDeps
  /** Require a device-adoption provider by addonId — throws if not found. */
  requireDeviceAdoptionProvider(addonId: string): Promise<IDeviceAdoptionProvider>
  /** Background adoption jobs — the deadline-free form of `adoptionAdopt`. */
  readonly adoptionJobs: AdoptionJobEngine
  /** Adopt mode, who-adopted records and `withdrawn` marking (D1090). */
  readonly adoptionAutopilot: AdoptionAutopilot
}

/**
 * Full context the provider-method modules consume. `provider` is a lazy getter
 * for the assembled `IDeviceManagerProvider` so the few methods that self-call
 * sibling cap methods (e.g. `remove` → `removeDevice`, `removeByIntegration` →
 * `remove`, `enable`/`disable` → `setDisabled`) resolve the live implementation
 * without a capture cycle at construction time.
 */
export interface ProviderContext {
  readonly host: ProviderHost
  /** The rooms and site zones, as records with an id (D1089). */
  readonly rooms: RoomStore
  /** The areas (planning#961): one recursive record kind that replaces rooms and zones. */
  readonly areas: AreaStore
  /** The current name of tag `id`; `null` for an id with no record (D1089). */
  /** Revalidate the tag-name copy when older than its window (the reader's freshness, D224). */
  readonly freshTagNames: () => Promise<void>
  readonly tagNameOf: (id: string) => string | null
  /** Resolve tag names to ids through `ensureTag` (D1089). */
  readonly ensureTagIds: (names: readonly string[]) => Promise<string[]>
  readonly metaStore: DeviceMetaStore
  /** What discovery offers, and what the doors that add a found device refuse (planning#1593). */
  readonly offers: DiscoveryOffers
  readonly settings: DeviceManagerSettings
  /**
   * Device configs for the READ projections (`listAll`, `getDevice`,
   * `getChildren*`), from the owner's copy. A path that reads to write back
   * uses `settings`, which always asks the store.
   */
  readonly deviceConfigs: DeviceConfigReads
  /** Hub-process device registry (null when this node owns no registry). */
  readonly registry: IDeviceRegistry | null
  readonly bindingsDeps: BindingsDeps
  /** In-flight refusal + completed-swap replay for `migrateDevice` — the
   *  reason a retried migration can no longer undo the one that ran. */
  readonly migrationGuard: MigrationGuard
  /** Keeps a removed device removed: refuses the `registerDevice` /
   *  `allocateDeviceId` that a still-live device object issues as its runner
   *  tears down, which is how a deleted camera came back as a config-less
   *  shell (D376). */
  readonly removalFence: RemovalFence
  /** Cleans a removed device's data store by store, bounded retry on failure (D864). */
  readonly removalCleanup: RemovalCleanup
  /** The tombstone of every deleted device — the reliable record other addons reconcile from (D865). */
  readonly tombstones: DeviceTombstoneStore
  /** The identity links (D1063): a removed device's links go with it. Absent in specs that never link. */
  readonly identityLinks?: Pick<IdentityLinkReconciler, 'removeDevice'>
  /** Tells every `device-removal-hook` implementer a device was deleted (D865). */
  readonly removalHooks: RemovalHookDeps
  /** Applies a provider-declared container fold by itself (planning#1204). Absent in specs that never fold. */
  readonly foldAutopilot?: FoldAutopilot
  /** What the feature settle remembers per device, dropped with the device. Absent in specs that never settle. */
  readonly featureDeriver?: Pick<FeatureDeriver, 'forget'>
  /** The secret config paths each device declared at `registerDevice` (D783). */
  readonly secretConfigPaths: SecretConfigPathRegistry
  /** Resolve the per-device `device-ops` native provider (throws when absent). */
  requireDeviceOps(deviceId: number): IDeviceOpsProvider
  /** Which integration owns a device: the one place that decides and writes it (D1256). */
  readonly owners: DeviceOwners
  /** Repairs a device that ended up without an integration (D1259). */
  readonly ownership: Pick<OwnershipRepair, 'requestPass'>
  /** The assembled `IDeviceManagerProvider`, resolved lazily so the few methods
   *  that self-call sibling cap methods (`remove` → `removeDevice`,
   *  `removeByIntegration` → `remove`, `enable`/`disable` → `setDisabled`,
   *  `probeStreams`/`getStreamProfileMap` → `getStreamSources`) reach the live
   *  implementation without a construction-time capture cycle. */
  readonly provider: IDeviceManagerProvider
}
