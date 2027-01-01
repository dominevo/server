/**
 * Lightweight addon-authoring + addon-runner entry point.
 *
 * Importing the root barrel (`@dominevo/types`) eagerly constructs the entire
 * schema graph (~1963 `z.object/enum/union(...)` builders across 378 files),
 * costing ~47MB of V8 heap PER process. Every forked addon-runner paid that
 * even though it only needs a handful of runtime helpers — 8 runners ≈ 1.4GB
 * on the agent. There is no runtime tree-shaking in Node, and the package is
 * externalized (loaded as the prebuilt barrel), so the bundler cannot drop the
 * unused schemas. This subpath is the manual fix: it pulls ONLY the light,
 * schema-free modules the runner + addons actually need at runtime.
 *
 * Each symbol below is imported from its DEEP source module (not the barrel and
 * not `generated/capability-router-map`, which re-exports all 266 capabilities)
 * so this entry's runtime graph stays small.
 *
 * See memory: dominevo_runner_ram_and_build_rootcause.
 */

// --- Addon-authoring surface (BaseAddon + the admin-ui capability) ---
export { BaseAddon, normalizeAddonInitResult } from './addon/base-addon.js'
export {
  AddonMigrationsBlockedError,
  findMigrationsBlocked,
} from './addon/migrations-blocked-error.js'
export { MIGRATION_API_VERSION } from './migrations/api/migration-api-version.js'
export {
  ErrorI18nPayloadSchema,
  readErrorI18n,
} from './i18n/dominevo-error.js'
export type { ErrorI18nPayload } from './i18n/dominevo-error.js'
export {
  commandOrigin,
  nodePin,
  readCommandOrigin,
  readNodePin,
} from './cap-call-context.js'
export type { CommandOriginRequestOptions, NodePinnedRequestOptions } from './cap-call-context.js'
export {
  CommandOriginClaimSchema,
  OnBehalfSchema,
  OnBehalfSourceSchema,
  RuleFireOriginSchema,
  ruleFireOfClaim,
} from './audit/command-origin-claim.js'
export type {
  CommandOriginClaim,
  OnBehalf,
  OnBehalfSource,
  RuleFireOrigin,
} from './audit/command-origin-claim.js'
// The command catalogue (D1022) — vocabulary-derived, zod-free; the kernel's
// command observation runs inside the runner closure.
export { isCommand } from './device/cap-vocabulary/command-catalog.js'
export {
  HOME_SETTINGS_SCOPES,
  isHomeSettingsScope,
  nodeIdOfScopedKey,
  requireHomeSettingsScope,
  resolveDeviceSettings,
  resolvedValues,
  SCOPED_SETTINGS_SCOPES,
} from './addon/scoped-settings.js'
export type {
  DeviceSettingsLayers,
  HomeSettingsScope,
  ResolvedSetting,
  ResolvedSettings,
  ScopedSettings,
  ScopedSettingsDeclaration,
  ScopedSettingsScope,
  SettingSource,
} from './addon/scoped-settings.js'
// --- Type-only re-exports (erased at runtime, zero cost) ---
export type { IAdminUiProvider } from './capabilities/admin-ui.cap.js'
export { adminUiCapability } from './capabilities/admin-ui.cap.js'
export { expandCapMethods } from './capabilities/capability-definition.js'
// The custom-action catalog describer. Runtime VALUE, and the kernel's
// `custom-action-registry` needs it inside the runner closure — importing it
// from the root barrel pulled the whole schema graph in with it (D28, ~146 MB
// RSS per forked runner). Safe here: `custom-actions.ts` imports zod
// TYPE-only, so it adds no schema construction to this entry's graph.
export {
  customAction,
  defineCustomActions,
  describeCustomActions,
} from './capabilities/custom-actions.js'
// Schema-light pipeline run shapes (own module, not `pipeline-executor.cap`).
export {
  PipelineRunResultBridge,
  PipelineStepInputSchema,
} from './capabilities/pipeline-step-input.js'
export type { PipelineStepInputOutput } from './capabilities/pipeline-step-input.js'
export { defineRecordKinds } from './records/record-kind.js'
export { addonPagesSourceCapability } from './capabilities/addon-pages-source.cap.js'
export { appSourceCapability } from './capabilities/app-source.cap.js'
// The capability definitions an addon registers providers for (planning#833 part B):
// an addon outside the repo must not reach for the root barrel to register one. Each
// from its own `.cap` module; none imports `generated/capability-router-map` (D28).
export { integrationInstancesCapability } from './capabilities/integration-instances.cap.js'
export { logDestinationCapability } from './capabilities/log-destination.cap.js'
export { deviceExportCapability } from './capabilities/device-export.cap.js'
export { deviceAdoptionCapability } from './capabilities/device-adoption.cap.js'
export { deviceRemovalHookCapability } from './capabilities/device-removal-hook.cap.js'
export { deviceProviderCapability } from './capabilities/device-provider.cap.js'
export { notifierCapability } from './capabilities/notifier.cap.js'
export { storageProviderCapability } from './capabilities/storage-provider.cap.js'
// The record-backed `integration-instances` provider; its imports are type-only or
// records/keychain modules this entry already carries.
export { RecordIntegrationInstances } from './addon/record-integration-instances.js'
export type { RecordIntegrationInstancesHooks } from './addon/record-integration-instances.js'
// Schema-free list the transport uses to strip spoofable caller stamps (D28).
export {
  CALLER_STAMPED_CAPABILITIES,
  withoutCallerStamp,
} from './capabilities/caller-stamp.js'
export { DOOR_ONLY_CAPABILITIES, doorOnlyRefusal } from './capabilities/door-only.js'
export {
  CAP_METHOD_NOT_IMPLEMENTED,
  isCapMethodAbsent,
} from './capabilities/cap-method-absent.js'
export { deviceOpsCapability } from './capabilities/device-ops.cap.js'
export type { IViewerUiProvider } from './capabilities/viewer-ui.cap.js'
export { viewerUiCapability } from './capabilities/viewer-ui.cap.js'
// The batch bound both ends of `getChildrenBatch` share. From its schema-free
// module, never from `device-manager.cap.js` — that path would re-drag the cap
// schema graph onto this entry and undo D28.
export { DEVICE_CHILDREN_BATCH_MAX } from './device/children-batch-max.js'
export { DEVICE_RESTORE_RETRY_DELAYS_MS } from './device/device-restore-retry.js'
export { COMPOSED_DEVICE_STABLE_ID_PREFIX } from './composition/composed-stable-id.js'
export { DeviceType } from './device/device-type.js'
// The container predicates (planning#1204). Schema-free (DeviceType + the primary-child rules).
export { containerIdOf } from './device/device-grouping.js'
export { CONTAINER_FORM_KEY } from './device/container-primary-child.js'
// D783 — the runner reports a device's declared secret config paths at
// `registerDevice`. Schema-free: reads `z.globalRegistry`, builds no schema.
export { collectZodSecretPaths, isZodSecret } from './device/zod-secret.js'
export { DisposerChain } from './disposer-chain.js'
// The Hugging Face model-hosting facts the model downloader needs. Each from its
// schema-free module — `constants.ts` and `utils/hf-url.ts` import nothing, and
// `types/model-formats.ts` is split out of `types/models.ts` (which builds Zod).
// Reached through the root barrel these dragged the whole schema graph into
// `@dominevo/server/system/addon-utils` (~105 MB per runner).
export { HF_REPO } from './constants.js'
export { MODEL_FORMATS } from './types/model-formats.js'
export { hfModelUrl } from './utils/hf-url.js'
// The addon→addon byte transport (D613). From its DEEP module, never the
// barrel: `addon-peer-bytes-facility.ts` reached for `@dominevo/types` and
// pulled the whole schema graph into every forked runner — the ~146MB per
// runner this subpath exists to prevent (D28).
export {
  PEER_BYTES_CHUNK_BYTES,
  PEER_BYTES_MAX_OUTSTANDING,
  PEER_BYTES_STALL_MS,
  PEER_BYTES_TICKET_TTL_MS,
} from './interfaces/addon-peer-bytes.js'
export type * from './interfaces/addon-peer-bytes.js'
// Node streams (planning#1168): deep, schema-free constants for the kernel.
export {
  NODE_STREAM_IDLE_MS,
  NODE_STREAM_MAX_FRAME_BYTES,
  NODE_STREAM_MAX_OUTSTANDING_OFFERS,
  NODE_STREAM_MAX_SESSIONS,
  NODE_STREAM_MAX_SESSIONS_PER_NODE,
  NODE_STREAM_OFFER_TTL_MS,
  NODE_STREAM_PING_INTERVAL_MS,
  NODE_STREAM_PONG_TIMEOUT_MS,
  NODE_STREAM_PROOF_MAX_SKEW_MS,
  NODE_STREAM_STALL_MS,
  NODE_STREAM_TICKET_TTL_MS,
  NODE_STREAM_WRITE_CHUNK_BYTES,
} from './interfaces/addon-node-streams.js'
export type * from './interfaces/addon-node-streams.js'
export { EventCategory } from './enums/event-category.js'
// The double-press gate and settings run inside the runner closure: the event
// emitter's constants + schemas and the event vocabulary helpers, by their deep
// modules (the schema barrel is refused there, D28).
export {
  DOUBLE_PRESS_DEFAULT_WINDOW_MS,
  DOUBLE_PRESS_EVENT_ID,
  DOUBLE_PRESS_MAX_WINDOW_MS,
  DOUBLE_PRESS_MIN_WINDOW_MS,
  DoublePressSettingsPatchSchema,
  EventEmitterStatusSchema,
  EventFireSchema,
} from './capabilities/event-emitter.cap.js'
export {
  conventionalEventVocabulary,
  eventTypesOfVocabulary,
  findVocabularyEntry,
  readEventVocabulary,
} from './capabilities/event-vocabulary.js'
// Plain-data cap input defaults — a `.default()` only runs where the schema is
// PARSED (the tRPC router), and an addon's `ctx.api` call never goes there.
export {
  CAP_INPUT_DEFAULTS,
  withCapInputDefaults,
} from './generated/cap-input-defaults.js'
export {
  COLLECTION_ARRAY_METHODS,
  COLLECTION_CAP_NAMES,
  PROVIDER_OPTIONAL_METHODS,
  isCallerRequiredMethodName,
  isCollectionArrayMethodName,
  isCollectionCapName,
  isProviderOptionalMethodName,
} from './generated/collection-array-methods.js'
// Schema-free capability facts for addon SERVER code (codegen'd): an addon that
// reached for `ALL_CAPABILITY_DEFINITIONS` inlined every cap's Zod schema and paid
// ~+100 MB of heap per runner for two lookups.
export {
  CAP_ADVANCE_FIELDS,
  CAP_METHOD_TIMEOUTS_MS,
  CAP_STATE_FIELD_PRESENCE,
  CAP_STATE_LEAVES,
} from './generated/addon-cap-facts.js'
export type { CapStateLeaf } from './generated/addon-cap-facts.js'
export { createDeviceProxy } from './generated/device-proxy.js'
export { createEventBusSliceSource } from './device/device-state-handle.js'
export type {
  SliceEventBus,
  SliceHandleApi,
} from './device/device-state-handle.js'
export { addonSliceHandleApi } from './helpers/addon-slice-handle.js'
// Plain data, for the same reason: a forked runner asks "may a rule actuate
// this cap?" without pulling the schema barrel in (D28).
export {
  DEVICE_SCOPED_CAPS,
  isDeviceScopedCap,
} from './generated/device-scoped-caps.js'
export type {
  AddonDeclaration,
  AddonInitResult,
  IDominevoAddon,
  ProviderRegistration,
} from './interfaces/addon.js'
export {
  CALLER_USERNAME_HEADER,
  DATAPLANE_SECRET_HEADER,
  isAnswerJudgedGate,
  mediaReachConflict,
} from './interfaces/addon-data-plane.js'
export {
  CONNECTION_ANSWER_TYPE,
  CONNECTION_END_HEADER,
  CONNECTION_OFFER_HEADER,
  CONNECTION_ID_HEADER,
  isHubConnectionEnd,
} from './interfaces/media-reach.js'
export { createEvent, emitReadiness } from './interfaces/event-bus.js'
export {
  ReadinessRegistry,
  ReadinessTimeoutError,
  scopeKey,
} from './readiness/readiness-registry.js'
// The ONE retry schedule for work that can fail simply because the node was
// still booting — see `util/boot-recovery-backoff.ts`. Exposed on the addon
// surface because addons arm boot-time retries too (Tailscale auto-rejoin).
export { BOOT_RECOVERY_BACKOFF_MS } from './util/boot-recovery-backoff.js'
// --- Runner runtime surface (the 8 files in the addon-runner closure) ---
export { errMsg } from './utils/err-msg.js'
export { EPISODE_RENOTIFY_MS, EpisodeTracker } from './utils/episode-tracker.js'
export type { EndedEpisode, EpisodeStep } from './utils/episode-tracker.js'
export { maskUrlCredentials } from './utils/mask-url.js'
export { addressWithoutSecrets } from './utils/address-without-secrets.js'
export { asJsonObject, asString, parseJsonUnknown } from './utils/json-safe.js'
export { sleep } from './utils/sleep.js'
// D1058 - whether a switch can be set: the kernel's `switch.toggle` default refuses a report-only switch.
export {
  SWITCH_SETTABLE_GATE,
  switchRefusesSetState,
} from './capabilities/switch-settable.js'
// --- Keychain (D787): the ref / marker contract, `ctx.secrets`, the log
// scrubber's known-value set. All schema-free (the cap schemas are imported
// type-only), so the runner closure stays small.
export * from './keychain/index.js'
// D881 - `ctx.records`: the facade, the kind declarations and the named failures. Light on
// purpose: zod schemas of a few fields, no capability schema graph (D28).
export * from './records/index.js'
// D995 - `ctx.debug`: the emitter and its interest, type-only imports, so the runner closure stays small.
export {
  createDebugEmitter,
  DEBUG_CHANNEL_PREFIX,
  DEBUG_WATCH_HARD_CAP_MS,
  DEBUG_WATCH_REARM_EVERY_MS,
  DEBUG_WATCH_WINDOW_MS,
  DebugInterest,
  DebugWatchTable,
  getDebugInterest,
  isDebugChannelName,
} from './logging/debug-watch.js'
export type { DebugEmitter, DebugLine } from './logging/debug-watch.js'
// The process-wide state modules a core block bundles: `compileBlock` redirects them here so a
// block shares ONE copy with the wrapper's BaseAddon instead of a private empty one. All three are
// already in the chunk BaseAddon lives in, so naming them costs no memory (planning#1413). The
// `__reset…ForTests` seams are deliberately not exported.
export {
  beginHydration,
  claimInstance,
  clearInstanceSwitches,
  clearServedInstanceKinds,
  forgetInstanceSwitch,
  hasRegistryRow,
  hydrateInstanceSwitches,
  isHydrationPending,
  isInstanceOn,
  pendingHydrationOwners,
  recordInstanceSwitch,
  recordRegistrySwitch,
  registerServedInstanceKind,
  servedInstanceKindsOf,
  settleHydration,
  statedInstanceSwitch,
} from './addon/instance-switches.js'
export type { ServedInstanceKind, UnrowedInstance } from './addon/instance-switches.js'
export { declareLogChannel, getLogChannelRegistry } from './logging/log-channel.singleton.js'
// The runner's inference resolver names the NVIDIA slot; plain functions, no schema graph (D28).
export { describeNvidia } from './inference/runtime-capabilities.js'
// D1066 - the hub-connect hook tells an unread registry apart by name; plain function, no schema graph (D28).
export { isInstanceSwitchesUnreadError } from './addon/instance-switches-unread-error.js'

// Addon-declared event kinds (planning#855): the runner gates and the hub
// registry parse them, so they live on the runner-safe surface (D28).
export * from './events/addon-event-kinds.js'

// Node-stream dial schemas (planning#1168): the kernel node-streams service and
// the forked-child signer run in the addon-runner closure, so the zod-only
// definitions are on the runner-safe surface (D28).
export {
  NodeStreamDialInstructionSchema,
  NodeStreamRefusalCodeSchema,
  NodeStreamRoleSchema,
} from './interfaces/addon-node-streams.js'

// --- Whom the shared automation host may act for (D1339) ---
export {
  AUTOMATION_HOST_ALERT_ID,
  AUTOMATION_HOST_RUNNER_ID,
  AUTOMATION_NOTICES,
  type AutomationNotice,
  automationNoticeOf,
  mayActForBlock,
  reservedRunnerRefusal,
} from './capabilities/automation-host-identity.js'
export { coreBlockIdFromAddonId } from './capabilities/core-block-addon-id.js'
