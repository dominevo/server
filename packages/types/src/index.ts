// The audio chunk plane's byte format and its ONE expansion to f32le. On the
// bare entry because both `addon-pipeline` (the broker) and
// `addon-pipeline-orchestrator` (the window accumulator) bundle it into their
// own dist, so the lever ships with `dominevo deploy` (D455).

export {
  isAddonInstanceId,
  type OauthLinkInstance,
  oauthLinkInstanceId,
  oauthLinkServesInstance,
} from './addon/addon-instance.js'
export type { CapabilitiesAccess, MigrationSet } from './addon/base-addon.js'
export {
  BaseAddon,
  classifyStoreError,
  migrationSet,
  normalizeAddonInitResult,
} from './addon/base-addon.js'
export type {
  AddonRouteInvokeRequest,
  AddonRouteReplyEnvelope,
} from './addon/build-addon-route-provider.js'
export { buildAddonRouteProvider } from './addon/build-addon-route-provider.js'
export type { InstanceKindPart } from './addon/compose-instance-kinds.js'
export {
  composeInstanceKinds,
  UnknownInstanceError,
  UnknownInstanceKindError,
} from './addon/compose-instance-kinds.js'
export type { ConnectionTestOutcome, IConnectionProbe } from './addon/connection-probe.js'
export { CONNECTION_TEST_TIMEOUT_MS } from './addon/connection-probe.js'
export type { DurableState, DurableStateDeps } from './addon/durable-state.js'
export { createDurableState } from './addon/durable-state.js'
export {
  beginHydration,
  claimInstance,
  clearInstanceSwitches,
  forgetInstanceSwitch,
  hydrateInstanceSwitches,
  isHydrationPending,
  isInstanceOn,
  pendingHydrationOwners,
  recordInstanceSwitch,
  recordRegistrySwitch,
  settleHydration,
} from './addon/instance-switches.js'
export {
  InstanceSwitchesUnreadError,
  isInstanceSwitchesUnreadError,
} from './addon/instance-switches-unread-error.js'
export * from './addon/instances-of-cap.js'
export { INTEGRATION_INSTANCE_PARAM, integrationPageHref } from './addon/integration-page.js'
export {
  AddonMigrationsBlockedError,
  findMigrationsBlocked,
} from './addon/migrations-blocked-error.js'
export * from './addon/notification-targets.js'
export type {
  PackageRequires,
  RequiredAddonUpdate,
  RunningVersions,
  RunningWrapper,
  UnmetRequirement,
  WrapperRequirementKind,
} from './addon/package-requires.js'
export {
  compareVersions,
  describeUnmet,
  MinVersionSchema,
  minimumOf,
  PackageRequiresSchema,
  RequiredAddonUpdateSchema,
  UnmetRequirementSchema,
  unmetRequirements,
} from './addon/package-requires.js'
export { normalizeNodeId } from './addon/per-node-store.js'
export type {
  InstanceChange,
  RecordIntegrationInstancesHooks,
  ResolvedInstance,
  ResolvedSecretsState,
} from './addon/record-integration-instances.js'
export {
  defaultAddDeviceMode,
  RecordIntegrationInstances,
} from './addon/record-integration-instances.js'
export type {
  DeviceSettingsLayers,
  ResolvedSetting,
  ResolvedSettings,
  ScopedSettings,
  ScopedSettingsDeclaration,
  ScopedSettingsScope,
  SettingSource,
} from './addon/scoped-settings.js'
export {
  nodeIdOfScopedKey,
  resolveDeviceSettings,
  resolvedValues,
  SCOPED_SETTINGS_SCOPES,
} from './addon/scoped-settings.js'
export {
  mergeSecretStatePaths,
  parseSecretStatePath,
  type SecretNode,
  type SecretTree,
  secretTreeFromPaths,
  secretTreeFromSchema,
} from './addon/secret-paths.js'
export {
  collectSecretMarkerRefs,
  isSecretRefOwnedBy,
  KeychainWriteRefusedError,
  type ResolvedSecrets,
  resolveSecretMarkers,
  type SecretWriteInput,
  type SecretWriteResult,
  transformSecretWrite,
  type UnresolvedReason,
  type UnresolvedSecret,
} from './addon/secret-settings-view.js'
export type {
  BuildSessionLostAlertInput,
  IntegrationSessionBinding,
  IntegrationSessionReporterOptions,
  IntegrationSessionSink,
  SessionAlertAction,
  SessionHealthAlertsPort,
  SessionHealthTrackerOptions,
  SessionLossReason,
  SessionLostInfo,
} from './addon/session-health.js'
export {
  buildSessionLostAlert,
  DEFAULT_SESSION_LOST_DEBOUNCE_MS,
  IntegrationSessionReporter,
  SESSION_LOST_ALERT_CATEGORY,
  SessionHealthTracker,
  sessionLostAlertId,
} from './addon/session-health.js'
export * from './app-bridge.js'
export * from './artifacts/index.js'
export * from './audio/audio-chunk-format.js'
export * from './audit/device-lock-operation.js'
export * from './audit/device-principal.js'
export * from './audit/device-transition.js'
export * from './brokers/smtp-inbound.js'
export * from './brokers/unraid.js'
export * from './camera/stream-pick.js'
// Re-export `IAuthProvider` from the cap definition — single source of
// truth. The legacy `interfaces/auth-provider.ts` (synchronous
// `getLoginUrl(state): string` + AuthResult with `externalId`) was
// shadowed by the cap-inferred type and produced silent type drift
// in OIDC builds. Deleted 2026-05-12.
export type { IAuthProvider } from './capabilities/auth-provider.cap.js'
// The operator's override env var, by name — one spelling, not one per caller.
export { FFMPEG_PATH_ENV } from './deps/ffmpeg-binary-source.js'
export type { DisposerChainOptions, DisposerFn } from './disposer-chain.js'
export { DisposerChain } from './disposer-chain.js'
export * from './encode-profile.js'
export * from './ffmpeg/encode-defaults.js'
// The reader half of the fMP4 sink. Pure and dependency-free, so it sits in the
// bare entry beside the argv builder that produces the bytes it cuts; the plane
// and the child that own state and a process are under `@dominevo/types/node`.
export * from './ffmpeg/fmp4-box-splitter.js'
// The notification gif's filter chain — shared by the broker's ring derive and
// the notification centre's recorded derive (D682), which may not import each other.
export * from './ffmpeg/gif-derive.js'
export * from './ffmpeg/hwaccel.js'
// The ONE ffmpeg primitive — argv builder, encode defaults, hwaccel
// resolution and the egress sharing key. Lives here (not in an addon) because
// `addon-pipeline`, `addon-export-hap` and `addon-export-alexa` all need it and
// addons may never import each other. The node-only spawn/lifecycle wrapper is
// under `@dominevo/types/node` so browser bundles never traverse
// `node:child_process`.
export * from './ffmpeg/invocation.js'
// How a runtime site asks for the node's PINNED ffmpeg (D540) — never PATH.
export * from './ffmpeg/pinned-binary.js'
export * from './ffmpeg/sharing-key.js'
export * from './health/wiring-health.js'
// --- Core interfaces (used by addons and server) ---
export type * from './interfaces/addon.js'
export {
  DEFAULT_ADDON_PLACEMENT,
  isAgentOnlyPlacement,
  isDeployableToAgent,
  isIsolatedBuiltin,
  resolveAddonExecution,
  resolveAddonGroup,
  resolveAddonPlacement,
  resolveRunnerId,
} from './interfaces/addon.js'
export type {
  AddonDataFolder,
  AddonDataFolderDeclarer,
  AddonDataFolderPolicy,
} from './interfaces/addon-data-folder.js'
export {
  AddonDataFolderPolicySchema,
  AddonDataFolderSchema,
  backupFolderPrefix,
  validateAddonDataFolders,
} from './interfaces/addon-data-folder.js'
export type * from './interfaces/addon-data-plane.js'
export {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_USERNAME_HEADER,
  DATA_PLANE_DEVICE_GATES,
  DATAPLANE_SECRET_HEADER,
  SHARE_VIEW_KINDS,
} from './interfaces/addon-data-plane.js'
export type * from './interfaces/addon-node-streams.js'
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
  NodeStreamDialInstructionSchema,
  NodeStreamDialProofSchema,
  NodeStreamOfferSchema,
  NodeStreamRedeemRequestSchema,
  NodeStreamRefusalCodeSchema,
  NodeStreamRoleSchema,
  NodeStreamTicketSchema,
} from './interfaces/addon-node-streams.js'
export type * from './interfaces/addon-peer-bytes.js'
export {
  PEER_BYTES_CHUNK_BYTES,
  PEER_BYTES_MAX_OUTSTANDING,
  PEER_BYTES_STALL_MS,
  PEER_BYTES_TICKET_TTL_MS,
  PeerBytesTicketSchema,
} from './interfaces/addon-peer-bytes.js'
export type * from './interfaces/addon-routes.js'
export * from './interfaces/adoption-job.js'
export type * from './interfaces/agent.js'
export type * from './interfaces/agent-protocol.js'
export * from './interfaces/agent-protocol.js'
export type * from './interfaces/alerts.js'
export type * from './interfaces/analysis.js'
export * from './interfaces/analysis-persistence.js'
export type * from './interfaces/api-responses.js'
export type * from './interfaces/api-shared.js'
export type {
  AudioAttachDeviceInput,
  AudioAttachDeviceResult,
  AudioClassificationResult,
  AudioDetachDeviceResult,
  IAudioAnalyzer,
} from './interfaces/audio-analyzer.js'
export type * from './interfaces/audio-inference-engine.js'
export type * from './interfaces/auth.js'
export * from './interfaces/birth-decision-ledger.js'
export type * from './interfaces/camera-pipeline.js'
export * from './interfaces/camera-switches.js'
export type * from './interfaces/capability.js'
export type * from './interfaces/config-port.js'
export type * from './interfaces/config-ui.js'
export type { HydratedFieldEntry } from './interfaces/config-ui.js'
export {
  collectHydratedFieldEntries,
  collectHydratedFieldValues,
  dehydrateConfigField,
  dehydrateSchema,
  hydrateSchema,
  isConfigNodePathField,
  resolveHydratedFieldValue,
  WELL_KNOWN_TAB_MAP,
  WELL_KNOWN_TABS,
} from './interfaces/config-ui.js'
export {
  collectKeychainStoredKeys,
  collectSecretConfigKeys,
  isKeychainStoredField,
  isSecretConfigField,
  omitTransientConfig,
  REDACTED_SECRET,
  schemaDeclaresAnyField,
} from './interfaces/config-ui-secrets.js'
export type * from './interfaces/context.js'
export * from './interfaces/debug-note-archive.js'
export type * from './interfaces/detection-addon.js'
export type { DeviceEvent, DeviceMetadata, DeviceState } from './interfaces/device.js'
export type * from './interfaces/device-call-redirect.js'
export {
  autoAssignProfiles,
  classifyStream,
  classifyStreams,
  parseCameraStreamConfig,
  streamPixels,
  toStreamSourceEntry,
} from './interfaces/device-capabilities/camera.js'
export type * from './interfaces/device-capabilities/index.js'
export type { IDeviceProvider, LiveEvent, ProviderStatus } from './interfaces/device-provider.js'
export type * from './interfaces/embedding-encoder.js'
export type * from './interfaces/engine-slots.js'
export type * from './interfaces/event-bus.js'
export { createEvent, emitReadiness, isEvent } from './interfaces/event-bus.js'
export * from './interfaces/feature-flags.js'
export type * from './interfaces/ffmpeg.js'
export type * from './interfaces/frame-handle.js'
export type * from './interfaces/inference-capabilities.js'
export type * from './interfaces/inference-engine.js'
export type {
  CreateIntegrationInput,
  IIntegrationRegistry,
  Integration,
} from './interfaces/integration-registry.js'
export { SERVICE_INSTANCE_INFO_KEY } from './interfaces/integration-registry.js'
export type * from './interfaces/kernel-abstractions.js'
export type * from './interfaces/lifecycle.js'
export type * from './interfaces/logging.js'
// The line above is `export type *`, so these VALUE exports need their own line.
export { LOG_LEVEL_RANK, logLevelAtMost } from './interfaces/logging.js'
export type * from './interfaces/metrics-provider.js'
export type * from './interfaces/network.js'
export type * from './interfaces/network-quality.js'
export type * from './interfaces/notification.js'
export * from './interfaces/ops-log.js'
export type * from './interfaces/pipeline-executor-capability.js'
export type * from './interfaces/pipeline-orchestrator-capability.js'
export type * from './interfaces/pipeline-runner.js'
export type * from './interfaces/pipeline-runner-capability.js'
// Cleanup: `addon-settings-resolver.js` deleted. The helpers it
// exported (`iterateConfigFields`, `extractSchemaDefaults`,
// `getDeviceScopedFieldKeys`, `resolveAddonSettings`,
// `filterDeviceScoped`) only existed to back the legacy merging
// `getGlobal / getDevice / updateGlobal / updateDevice` quartet on
// `SettingsResolverService`, which was itself deleted after every
// addon migrated to the raw three-level store API.
export type * from './interfaces/pipeline-slot.js'
export type * from './interfaces/platform.js'
export type * from './interfaces/process.js'
export type * from './interfaces/python-env.js'
export type * from './interfaces/queryable.js'
export type * from './interfaces/raw-tensor-engine.js'
export type * from './interfaces/readiness.js'
export * from './interfaces/recording-config.js'
export * from './interfaces/relocate.js'
export type * from './interfaces/repl.js'
export type * from './interfaces/router.js'
export type * from './interfaces/rtp-egress.js'
export type * from './interfaces/scoped-token.js'
export type * from './interfaces/server-analysis.js'
export * from './interfaces/server-analysis.js'
export type * from './interfaces/server-network.js'
export type * from './interfaces/status-overlay.js'
// --- Server interfaces (consolidated from server/backend/src/interfaces/) ---
export type * from './interfaces/storage.js'
export type {
  StorageDrainProgress,
  StorageLocation,
  StorageLocationRef,
} from './interfaces/storage-location.js'
export {
  gbToBytes,
  isLocationEnabled,
  STORAGE_BYTES_PER_GB,
  StorageDrainProgressSchema,
  StorageLocationRefSchema,
  StorageLocationSchema,
  StorageLocationTypeSchema,
} from './interfaces/storage-location.js'
export type {
  StorageAccess,
  StorageLocationDeclaration,
  StorageLocationDeclarer,
} from './interfaces/storage-location-declaration.js'
export {
  STORAGE_ACCESS_FALLBACK,
  StorageAccessSchema,
  StorageLocationDeclarationSchema,
} from './interfaces/storage-location-declaration.js'
export type {
  StorageEvictionPolicy,
  StorageLocationMode,
  StorageLocationModePatch,
  StorageLocationStateSource,
  SwitchMove,
} from './interfaces/storage-location-mode.js'
// The ONE interpreter of a storage location's state (D385). Everything that
// asks "may I write / read / evict here" asks these; nothing else in the repo
// may read `config.readOnly` or compare `enabled` —
// `scripts/check-storage-location-mode-single-owner.ts` enforces it.
export {
  evictionPolicyForMode,
  evictionPolicyOfLocation,
  isStorageLocationMode,
  LEGACY_READ_ONLY_CONFIG_KEY,
  legacyModeOf,
  mayReadLocation,
  mayWriteToLocation,
  modeForSwitch,
  modeMayRead,
  modeMayWrite,
  resolveLocationMode,
  STORAGE_LOCATION_MODES,
  StorageEvictionPolicySchema,
  StorageLocationModeSchema,
  strippedOfLegacyReadOnly,
  switchStateOfMode,
  withLocationMode,
} from './interfaces/storage-location-mode.js'
export * from './interfaces/stream-broker.js'
export type * from './interfaces/task-handler.js'
export type { Timezone, TimezoneDstRule, Weekday } from './interfaces/timezones.js'
export { findTimezone, TIMEZONES } from './interfaces/timezones.js'
export * from './interfaces/track-relations.js'
export * from './keychain/index.js'
export type {
  DebugEmitter,
  DebugLine,
  DebugRearmOutcome,
  DebugWatchState,
} from './logging/debug-watch.js'
export {
  __resetDebugInterestForTests,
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
export type {
  LogChannelDescriptor,
  LogChannelDescriptorInput,
  LogChannelWindow,
} from './logging/log-channel.js'
export {
  LogChannelDescriptorSchema,
  LogChannelGate,
  LogChannelLevelSchema,
  LogChannelRegistry,
  LogChannelWindowSchema,
} from './logging/log-channel.js'
export {
  __resetLogChannelRegistryForTests,
  declareLogChannel,
  getLogChannelRegistry,
} from './logging/log-channel.singleton.js'
export type {
  LogChannelApplyInput,
  LogChannelApplyOut,
  LogChannelsProviderHandle,
  LogChannelsProviderOptions,
} from './logging/log-channel-provider.js'
export { createLogChannelsProvider, LOG_CHANNEL_TICK_MS } from './logging/log-channel-provider.js'
export type {
  EventOwnerType,
  MediaOwnerKey,
  MediaOwnerKeyInput,
  MediaOwnerType,
  MediaPresenceOwnerKind,
} from './media/media-owner-key.js'
export {
  EVENT_OWNER_TYPES,
  EventOwnerTypeSchema,
  formatMediaOwnerKey,
  isEventOwnerType,
  isMediaOwnerType,
  MEDIA_OWNER_TYPES,
  MEDIA_PRESENCE_OWNER_KINDS,
  MediaPresenceOwnerKindSchema,
  parseMediaOwnerKey,
} from './media/media-owner-key.js'
export type {
  FailureCounterSample,
  FailureObservation,
  FailureReasonCount,
} from './metrics/failure-counters.js'
// The per-camera failure counter every "how often does this camera lose work,
// and why" question is answered from. Pure and shared so the addons that
// report through `failure-contribution` all count the same way — a second
// implementation is a second set of denominators (D277).
export {
  FailureCounters,
  failureRate,
  MAX_KEYS,
  MAX_REASONS_PER_KEY,
  OVERFLOW_REASON,
} from './metrics/failure-counters.js'
export type {
  LoadBucket,
  LoadBucketKind,
  LoadPoint,
  LoadProcessRow,
} from './metrics/load-series-fold.js'
// Per-function load folding + the peak-preserving reduction. Browser-safe
// (no imports), because the hub folds the retained series and the admin UI
// folds the live events, and two copies of that arithmetic is two charts
// that disagree about the same node.
export {
  foldSnapshotByFunction,
  ROOT_BUCKET_KEY,
  reducePoints,
  resolveBucketMs,
  UNATTRIBUTED_BUCKET_KEY,
} from './metrics/load-series-fold.js'
export * from './migrations/addon-migration.js'
export * from './migrations/body-switch-to-registry.js'
export * from './migrations/claim-devices-to-default-integration.js'
export * from './migrations/default-integration-migrations.js'
export * from './migrations/integration-rows-api-ports.js'
export * from './migrations/integration-rows-migration.js'
export * from './migrations/integration-rows-to-record.js'
export * from './migrations/migration.js'
export * from './migrations/migration-record-edits.js'
export * from './migrations/registry-switch-to-body.js'
export type { NodeColorId } from './node-color.js'
export {
  assignNodeColorId,
  NODE_COLOR_IDS,
  NodeColorIdSchema,
} from './node-color.js'
export type {
  AwaitReadyOptions,
  ReadinessHandler,
  ReadinessRegistryOptions,
  ReadinessTransition,
} from './readiness/index.js'
// Readiness protocol — cross-process capability lifecycle tracker.
// Spec: docs/superpowers/specs/2026-04-19-system-readiness-design.md
export {
  emitDownForOwnedCaps,
  ReadinessRegistry,
  ReadinessTimeoutError,
  readinessKey,
  scopeKey,
} from './readiness/index.js'
export * from './records/index.js'
export * from './retrain-review.js'
export * from './stream-selection.js'
export type { TagColorId, TagName, TagStyle } from './tags/tag.js'
export {
  DEFAULT_TAG_ICON,
  defaultTagColorId,
  normalizeTags,
  removeFromTags,
  renameInTags,
  sameTag,
  TAG_COLOR_IDS,
  TAG_NAME_MAX_LENGTH,
  TAGS_PER_RECORD_MAX,
  TagColorIdSchema,
  TagIdsFieldSchema,
  TagNameSchema,
  TagStyleSchema,
  TagsFieldSchema,
  tagKey,
} from './tags/tag.js'
export * from './training/index.js'
export type {
  AgentPipelineSettings,
  CameraPipelineSettings,
  DeviceStepConfig,
} from './types/agent-pipeline-settings.js'
export {
  cameraScopedStepSettings,
  isModelScopedStepSettingKey,
  modelScopedStepSettingKeys,
} from './types/agent-pipeline-settings.js'
export * from './types/analytics.js'
export * from './types/appearance.js'
export type { CameraPipelineConfig } from './types/camera-pipeline.js'
export * from './types/clip-model.js'
export * from './types/config.js'
export * from './types/detection.js'
export type { EngineOutput } from './types/engine-output.js'
export * from './types/entities.js'
export * from './types/events.js'
export type * from './types/frame-view.js'
export * from './types/io.js'
export * from './types/labels.js'
export * from './types/live-state.js'
export * from './types/model-variant-groups.js'
export * from './types/models.js'
export * from './types/overlay-layer.js'
export * from './types/pipeline.js'
export type {
  AvailableEngine,
  PipelineAddonSchema,
  PipelineDefaultStep,
  PipelineModelOption,
  PipelineSchema,
  PipelineSlotSchema,
} from './types/pipeline-schema.js'
export * from './types/pipeline-step.js'
export * from './types/tracked.js'

// Phase 11 (settings redesign): `schemas/system-settings-schemas.ts`
// deleted. Hub yml sections migrated to the `system-config` built-in
// addon's scoped settings (`addonSettings.getScopedSettings`).

// ── The audio amplitude scale, and the instant it changed (D459) ────────────
export {
  AUDIO_SCALE_EPOCH_ISO,
  AUDIO_SCALE_EPOCH_MS,
  type AudioScaleEra,
  audioScaleEraOf,
  G711_SCALE_CORRECTION_DB,
  type G711Law,
  ituDbfsFromPreEpoch,
} from './audio/audio-scale-epoch.js'
export {
  APP_AUTH_CALLBACK_MAX_LENGTH,
  APP_AUTH_CALLBACK_URLS,
  APP_WEB_CALLBACK_PATH,
  canonicalizeAppCallback,
  hasUrlScheme,
  parseAppAuthCallback,
  parseAppRedirect,
  parseAppWebCallback,
} from './auth/app-callback.js'
export {
  APP_FLOW_DEFAULT_REDIRECT,
  APP_FLOW_REFUSAL_MESSAGES,
  APP_FLOW_STATE_PREFIX,
  APP_REFUSED_PATH,
  APP_START_REFUSAL_MESSAGES,
  type AppFlowParse,
  type AppFlowParseOptions,
  type AppFlowPurpose,
  AppFlowPurposeSchema,
  type AppFlowRefusal,
  type AppFlowRequest,
  type AppLoginPath,
  AppLoginPathSchema,
  type AppPageLang,
  AppPageLangSchema,
  type AppStartRefusal,
  appFlowLocation,
  isAppStartRefusal,
  parseAppFlowRequest,
  parseAppPageLang,
} from './auth/app-flow.js'
export {
  ADMIN_SCOPE,
  type AddonRoutesScope,
  AddonRoutesScopeSchema,
  ALL_METHOD_ACCESS,
  CREDENTIAL_TOKEN_AUDIENCE,
  CREDENTIAL_TOKEN_KIND,
  type CredentialRefusalReason,
  CredentialRefusalReasonSchema,
  type CredentialScope,
  CredentialScopeSchema,
  type CredentialTokenClaims,
  CredentialTokenClaimsSchema,
  capabilityScopesOf,
  DEVICE_EXTENSION_SCOPE,
  type DeviceExtensionScope,
  DeviceExtensionScopeSchema,
  isCredentialTokenPayload,
  PREFERENCES_SELF_SCOPE,
  type PreferencesSelfScope,
  PreferencesSelfScopeSchema,
  parseCredentialScopes,
  SHARE_VIEW_MAX_DEVICES,
  type ShareViewGrant,
  ShareViewGrantSchema,
  type ShareViewScope,
  ShareViewScopeSchema,
  scopesAllowAddonRoutes,
  scopesAllowDeviceExtension,
  scopesAllowOwnPreferences,
  shareViewGrantOf,
} from './auth/credential-scope.js'
export {
  buildDeviceEnrollmentLink,
  buildDeviceSignatureMessage,
  type CompleteEnrollmentInput,
  CompleteEnrollmentInputSchema,
  type CompleteEnrollmentOutput,
  CompleteEnrollmentOutputSchema,
  type CompleteEnrollmentResult,
  CompleteEnrollmentResultSchema,
  DEFINITIVE_DEVICE_REFUSALS,
  DEVICE_CERT_RENEW_WINDOW_DAYS,
  DEVICE_CERT_SIGNATURE,
  DEVICE_CERT_VALIDITY_DAYS,
  DEVICE_DEFINITIVE_REFUSALS_BEFORE_DELETE,
  DEVICE_ENROLLMENT_TTL_MS,
  DEVICE_NONCE_TTL_MS,
  DEVICE_REFRESH_REFUSAL_PREFIX,
  DEVICE_SAN_CREDENTIAL_PREFIX,
  DEVICE_SAN_USER_PREFIX,
  DEVICE_SIGNATURE_MESSAGE_VERSION,
  type DeviceCertificateLoginMethod,
  DeviceCertificateLoginMethodSchema,
  type DeviceChallenge,
  type DeviceChallengeResult,
  DeviceChallengeResultSchema,
  DeviceChallengeSchema,
  type DeviceCredential,
  DeviceCredentialSchema,
  type DeviceCredentialStatus,
  DeviceCredentialStatusSchema,
  DeviceEnrollProofSchema,
  type DevicePlatform,
  DevicePlatformSchema,
  type DeviceProofInput,
  DeviceProofInputSchema,
  type DeviceRefusal,
  type DeviceRefusalReason,
  DeviceRefusalReasonSchema,
  DeviceRefusalSchema,
  type DeviceRevoker,
  type DeviceSignaturePurpose,
  DeviceSignaturePurposeSchema,
  deviceRefusalFromMessage,
  type EnrollSelfInput,
  EnrollSelfInputSchema,
  formatDeviceRevoker,
  isDefinitiveDeviceRefusal,
  parseDeviceEnrollmentLink,
  type RenewDeviceCertificateOutput,
  RenewDeviceCertificateOutputSchema,
  type RenewDeviceCertificateResult,
  RenewDeviceCertificateResultSchema,
  type RevokeOwnDeviceCertificateResult,
  RevokeOwnDeviceCertificateResultSchema,
  type StartEnrollmentOutput,
  StartEnrollmentOutputSchema,
} from './auth/device-certificate.js'
export {
  appRootId,
  type FeatureCatalog,
  type FeatureCatalogEntry,
  FeatureCatalogEntrySchema,
  type FeatureDeclaration,
  FeatureDeclarationSchema,
  type FeatureOverrideEffect,
  FeatureOverrideEffectSchema,
  type FeatureRole,
  FeatureRoleSchema,
  holdsFeature,
  type ResolveEffectiveFeaturesInput,
  type RoleOverrides,
  RoleOverridesSchema,
  resolveEffectiveFeatures,
} from './auth/features.js'
export { LOGIN_NEXT_MAX_LENGTH, parseSameOriginNext } from './auth/login-next.js'
// The one bearer-principal / scope derivation, shared by the kernel,
// server/backend AND addons (which may not import @dominevo/server/system).
export {
  type BearerPayloadShape,
  type BearerPrincipal,
  classifyBearerPrincipal,
  methodAccessForHttpMethod,
  type PrincipalAddonReachInput,
  type PrincipalAddonReachVerdict,
  principalMayReachAddon,
  scopesAllowAddon,
  scopesAllowDeviceCap,
} from './auth/principal-scope.js'
export {
  advertisedHubOrigins,
  claimedRequestOrigins,
  normalizeOrigin,
  pickRequestOrigin,
  type RequestHeaders,
  requestMountPrefix,
} from './auth/request-origin.js'
export { SSO_STATE_COOKIE, SSO_STATE_COOKIE_MAX_AGE_SEC } from './auth/sso-state.js'
export {
  accessOfUser,
  type GrantAncestorLookup,
  type GrantItem,
  GrantItemSchema,
  type GrantsScope,
  GrantsScopeSchema,
  grantsAllDevices,
  grantsCoverDevice,
  grantsHoldRole,
  METHOD_ROLES,
  type MethodRole,
  type MethodRoleDecl,
  type MethodRoleSource,
  NO_GRANTS_ACCESS,
  type ResolvedMethodRole,
  resolveMethodRole,
  scopesOfAccess,
  type UserAccess,
  UserAccessSchema,
} from './auth/user-access.js'
export * from './automation/action.js'
export * from './automation/action-graph.js'
export * from './automation/action-steps.js'
export * from './automation/action-target.js'
export * from './automation/draft/index.js'
export * from './automation/export-entities.js'
// ── Automation recipes — the declarative shape a visual automation is
// authored as, and the generator that compiles one to a core block ──
export type {
  ActionStep,
  AudioDecision,
  AudioHeardInput,
  AudioLeaf,
  AudioTriggerSpec,
  AudioVars,
  AutomationAction,
  AutomationAll,
  AutomationAny,
  AutomationBodyStep,
  AutomationBranchStep,
  AutomationChooseStep,
  AutomationCommandStep,
  AutomationConditionOperator,
  AutomationConditionTraceNode,
  AutomationEventLeaf,
  AutomationHttpExpect,
  AutomationHttpRequestStep,
  AutomationLeaf,
  AutomationNot,
  AutomationNotifyButton,
  AutomationNotifyStep,
  AutomationParallelStep,
  AutomationProbeStep,
  AutomationRecipe,
  AutomationRecipeInput,
  AutomationRepeatLoop,
  AutomationRepeatStep,
  AutomationRunMode,
  AutomationRunOutcome,
  AutomationRunTrace,
  AutomationRunVerdict,
  AutomationSetStep,
  AutomationStateDoc,
  AutomationStateLeaf,
  AutomationStepTrace,
  AutomationStopStep,
  AutomationTriggerTrace,
  AutomationWaitUntilStep,
  AutomationWhen,
  BecomesDeps,
  BecomesEffect,
  BecomesOperator,
  BecomesSpec,
  ConditionEvaluation,
  ConditionReader,
  DetectionDecision,
  DetectionLabelSource,
  DetectionLeaf,
  DetectionSubject,
  DetectionTrigger,
  DetectionVars,
  DeviceBecomesLeaf,
  DeviceFaultIsLeaf,
  DeviceFaultRaisedLeaf,
  DeviceFiredDecision,
  DeviceFiredLeaf,
  DeviceFiredMatch,
  DeviceFiredVars,
  DeviceIsLeaf,
  ExpressionLeaf,
  FiredDataScalar,
  FiredDataVars,
  GenerateAutomationBlockInput,
  HoldMode,
  HoldReading,
  HoldSpec,
  HoldTrace,
  IdentifiedEventLeaf,
  IdentityLabel,
  LegacyAutomationRecipe,
  LegacyCondition,
  LegacyTrigger,
  MirrorRefreshFetchers,
  MirrorRefreshReport,
  MirrorSource,
  NarrowActionStep,
  NestedStepTrace,
  PlateLabel,
  PreparedRecipe,
  RunTrigger,
  StationaryChangedInput,
  StationaryDecision,
  StationaryLeaf,
  StationaryPresentLeaf,
  StationaryTrigger,
  StationaryVars,
  StepConditionRef,
  StepDeviceTrace,
  SubClassLabel,
  SubjectObservation,
  SubjectVerdict,
  TimeIsLeaf,
  TraceNodeOutcome,
  TraceValue,
  TrackLifecycleInput,
  TriggeredByLeaf,
  TriggerVariable,
  UnitResolver,
  UnitsNormalized,
  UnitWarning,
  WhenSiteIssue,
} from './automation/index.js'
export {
  ACTION_STEP_KINDS,
  ActionStepSchema,
  AUDIO_TRIGGER_LABELS,
  AUDIO_TRIGGER_LOUD_DBFS_MAX,
  AUDIO_TRIGGER_LOUD_DBFS_MIN,
  AudioTriggerSpecSchema,
  AutomationActionSchema,
  AutomationChooseStepSchema,
  AutomationCommandStepBaseSchema,
  AutomationCommandStepSchema,
  AutomationConditionOperatorSchema,
  AutomationConditionTraceNodeSchema,
  AutomationHttpExpectSchema,
  AutomationHttpRequestStepSchema,
  AutomationNotifyButtonSchema,
  AutomationNotifyStepSchema,
  AutomationParallelStepSchema,
  AutomationProbeStepSchema,
  AutomationRecipeSchema,
  AutomationRepeatLoopSchema,
  AutomationRepeatStepSchema,
  AutomationRunModeSchema,
  AutomationRunOutcomeSchema,
  AutomationRunTraceSchema,
  AutomationRunVerdictSchema,
  AutomationSetStepSchema,
  AutomationStateDocSchema,
  AutomationStepTraceSchema,
  AutomationStopStepSchema,
  AutomationTriggerTraceSchema,
  AutomationWaitStepSchema,
  AutomationWaitUntilStepSchema,
  AutomationWhenSchema,
  anySubjectMatches,
  appendTrace,
  assertStepsOffered,
  BecomesOperatorSchema,
  BecomesWatch,
  type BoundCapsReader,
  buildStepArgsTrace,
  buildTriggerTrace,
  CHOOSE_BRANCHES_MAX,
  CODE_NOT_IN_ACTION,
  ConditionMirror,
  CurrentAutomationRecipeSchema,
  capUnitResolver,
  collectMirrorSources,
  collectWhenMirrorSources,
  convertLegacyCondition,
  convertLegacyRecipe,
  convertLegacyWhen,
  countWhenLeaves,
  DEFAULT_TRACE_KEEP,
  DETECTION_LABEL_SOURCES,
  DetectionSubjectSchema,
  DetectionTriggerFilter,
  DeviceFiredMatchSchema,
  DeviceFiredWatch,
  describeHold,
  describeHoldMs,
  describeSubject,
  describeWantedFaults,
  detectionClassMatches,
  EMPTY_AUTOMATION_STATE,
  EVENT_LEAF_ID_RE,
  evaluateAudioTrigger,
  evaluateConditionTree,
  evaluateStationaryTrigger,
  evaluateWhenTree,
  eventLeafIdAt,
  FaultCodesSchema,
  FaultRaisedWatch,
  FIRED_RECOVERED_NOTE,
  faultMatches,
  firedDataVars,
  foldHoldEpisodes,
  forEachLeaf,
  generateAutomationBlock,
  HoldCore,
  HoldSpecSchema,
  HoldTraceSchema,
  HoldTracker,
  HTTP_BODY_MAX,
  HTTP_HEADER_VALUE_MAX,
  HTTP_HEADERS_MAX,
  HTTP_METHODS,
  HTTP_TEXT_CAP,
  HTTP_TIMEOUT_MAX_S,
  HTTP_URL_MAX,
  hasEventLeaves,
  hasHoldLeaves,
  hasTimeLeaves,
  hasTriggeredByLeaves,
  holdOf,
  identifiedEventLeaves,
  isAudioTriggerLabel,
  isEventLeaf,
  isLeaf,
  isSkippedTrace,
  LegacyAutomationRecipeSchema,
  LegacyConditionSchema,
  LegacyTriggerSchema,
  MANUAL_RUN_TTL_MS,
  MAX_CONDITION_DEPTH,
  MAX_CONDITION_LEAVES,
  MAX_PENDING_MANUAL_RUNS,
  MAX_STEP_DEVICE_OUTCOMES,
  MAX_TRACE_ARG_LENGTH,
  MAX_TRACE_ARGS,
  MAX_TRACE_KEEP,
  MAX_WHEN_DEPTH,
  MAX_WHEN_LEAVES,
  matchedFaultCodes,
  mergeSkipTraces,
  NarrowActionStepSchema,
  nestedStepsOf,
  nextTimeBoundaryInMs,
  normalizeActionUnits,
  normalizeConditionUnits,
  normalizeRecipeUnits,
  observeHoldLeaves,
  PARALLEL_STEPS_MAX,
  PARALLEL_STEPS_MIN,
  type PendingManualRun,
  PendingManualRunSchema,
  PROBE_HOST_MAX,
  PROBE_TIMEOUT_MAX_S,
  prepareRecipeUnits,
  REACH_RETRY_INTERVAL_S,
  REACH_RETRY_MAX_S,
  REDACTED_ARG,
  REPEAT_COUNT_MAX,
  REPEAT_DEVICES_MAX,
  REPEAT_ITEM_VAR,
  REPEAT_ITERATIONS_MAX,
  REPEAT_STEPS_MAX,
  RESERVED_RUN_VARS,
  RunGate,
  readFault,
  recipeSiteIssues,
  SET_VAR_NAME_RE,
  SET_VAR_VALUE_MAX,
  SET_VARS_MAX,
  STABLE_ID_INVALIDATION_EVENTS,
  STABLE_ID_SAFETY_NET_MS,
  STEP_NEST_MAX,
  STOP_REASON_MAX,
  StableIdDirectory,
  StationarySubjectSchema,
  StepDeviceTraceSchema,
  skipSignature,
  stableIdKey,
  stableIdMapOf,
  stepConditionsOf,
  stepGuardOf,
  stepGuardSiteIssues,
  subClassesOf,
  subjectFromClassName,
  subjectMatches,
  TRIGGERED_BY_MAX_IDS,
  TraceNodeOutcomeSchema,
  TraceValueSchema,
  triggeredByIssue,
  triggerLeafVariables,
  triggerVariablesOf,
  UnitWarningSchema,
  validateRecipeBounds,
  validateWhenTree,
  WAIT_MAX_SECONDS,
  WAIT_UNTIL_TIMEOUT_MAX_S,
  whenDepth,
  whenSiteIssues,
} from './automation/index.js'
export * from './automation/leaf-catalog.js'
export {
  AWAIT_LOCK_PRINCIPAL_BOUND_MS,
  AWAIT_LOCK_PRINCIPAL_POLL_MS,
  type AwaitLockPrincipalPorts,
  awaitLockPrincipal,
  type LockPrincipalVars,
  lockPrincipalPasses,
  lockPrincipalVarsOf,
} from './automation/lock-principal.js'
export * from './automation/numeric-input.js'
export * from './automation/reach-steps.js'
export * from './automation/recipe-literal.js'
export * from './automation/scheduler.js'
export * from './automation/step-bodies.js'
export * from './automation/step-condition.js'
export * from './automation/step-runner.js'
export * from './automation/template-link.js'
export * from './automation/wait-until.js'
// Per-call node pinning for ctx.api capability calls
export * from './cap-call-context.js'
export type {
  CustomizeCatalog,
  CustomizeCatalogField,
  CustomizeCatalogSource,
  CustomizeCatalogTarget,
  CustomizeCatalogTransform,
} from './capabilities/customize-catalog.js'
export type {
  CapabilityCustomizeSpec,
  CapabilityCustomizeTarget,
  CustomizeApplyAuthorityKind,
  CustomizeCapLink,
  CustomizeCardinality,
  CustomizeEventEdge,
  CustomizeEventShape,
  CustomizeLinkMode,
  CustomizeTargetSection,
  EventCustomizeTarget,
  PulseEventCustomizeTarget,
  SpanEventCustomizeTarget,
} from './capabilities/customize-spec.js'
export {
  CUSTOMIZE_APPLY_AUTHORITY_KINDS,
  CUSTOMIZE_CARDINALITIES,
  CUSTOMIZE_EVENT_SHAPES,
  CUSTOMIZE_TARGET_SECTIONS,
} from './capabilities/customize-spec.js'
// ── Capability definitions (Zod-schema-first) ──────────────────
export * from './capabilities/index.js'
export { runtimeFieldUnit } from './capabilities/runtime-field-unit.js'
export {
  APPLE_SA_TO_MACRO,
  AUDIO_MACRO_LABELS,
  getAudioMacroClassIds,
  mapAudioLabelToMacro,
  YAMNET_TO_MACRO,
} from './catalogs/audio-classmap.js'
// Catalogs (coco-classmap stays in types — used by object-detection addon and other consumers)
export {
  COCO_80_LABELS,
  COCO_TO_MACRO,
  DETECTION_MACRO_CLASSES,
  isDetectionMacroClass,
  MACRO_LABELS,
} from './catalogs/coco-classmap.js'
export {
  DEVICE_STATE_READERS,
  readDeviceStateFrom,
  stateVocabularyFor,
} from './catalogs/device-state-vocabulary.js'
export {
  AUDIO_GRADIENT_ALPHAS,
  bundledDominevo,
  DISPLAY_PRESETS,
  type DisplayPreset,
  formatPaletteViolations,
  mergeOverrides,
  PALETTE_BACKGROUNDS,
  PALETTE_ENTRY_IDS,
  PALETTE_MIN_CONTRAST,
  PALETTE_MIN_DELTA_E,
  PALETTE_MIN_DELTA_E_MARK,
  PALETTE_PRESET_IDS,
  type PaletteBackground,
  type PaletteEntryId,
  type PalettePresetId,
  type PaletteReady,
  PaletteRejectedError,
  type PaletteResult,
  type PaletteSwatch,
  type PaletteSwatchMap,
  type PaletteVerdict,
  type PaletteViolation,
  paintHex,
  paletteFromInput,
  paletteFromStored,
  paletteResultSchema,
  paletteSwatchSchema,
  presetById,
  type SetPaletteInput,
  type StoredPalette,
  setPaletteInputSchema,
  storedFromReady,
  storedPaletteSchema,
  swatchHex,
  validatePalette,
} from './catalogs/display-palette.js'
export {
  colorForKind,
  DEFAULT_EVENT_COLOR,
  EVENT_TAXONOMY,
  type EventTaxonomyCategory,
  type EventTaxonomyEntry,
  type EventTaxonomyLevel,
  getTaxonomyEntry,
  subKindsOf,
} from './catalogs/event-taxonomy.js'
export {
  buildNcTaxonomy,
  NC_TAXONOMY,
  type NcTaxonomy,
  type NcTaxonomyEntry,
  NcTaxonomyEntrySchema,
  NcTaxonomySchema,
} from './catalogs/nc-taxonomy.js'
export {
  type PaletteLegendGroup,
  type PaletteLegendItem,
  paletteEntryLabel,
  paletteLegend,
} from './catalogs/palette-legend.js'
export {
  buildPlusCatalogClassMap,
  type ClassMapMacroTarget,
  PLUS_CATALOG_CLASS_FLOORS,
  PLUS_CATALOG_STOCK_CLASS_FLOORS,
  PLUS_CATALOG_TO_MACRO,
  PLUS_CATALOG_UNMAPPED_LABELS,
  type PlusCatalogLabelFields,
  plusCatalogDefaultClassFloors,
  plusCatalogLabelFields,
} from './catalogs/plus-catalog-classmap.js'
export {
  allowedSuppliedEffect,
  CROP_SUPPLY_SOURCES,
  CROP_SUPPLY_STEP_IDS,
  type CropSupplySource,
  type CropSupplyStepId,
  containingParentIndex,
  deriveMaskSupplies,
  deriveRootSupplies,
  describeRootSupplies,
  describeRootSupply,
  isLabelSupplyStepId,
  isRootSuppliableStepId,
  LABEL_SUPPLY_MACRO,
  LABEL_SUPPLY_STEP_IDS,
  LABEL_SUPPLY_VOCABULARIES,
  type LabelSupplyStepId,
  LINKED_LABEL_STEP_PREFIX,
  linkedLabelStepId,
  linkedStepOf,
  MASK_EMITTING_POSTPROCESSORS,
  MASK_SUPPLY_STEP_IDS,
  type MaskSupplyStepId,
  ROOT_CHILD_CONTAINMENT_MIN,
  ROOT_SUPPLIABLE_STEP_IDS,
  type RootSuppliableStepId,
  type RootSupplyInactiveReason,
  type RootSupplyState,
  type RootSupplyStepDefaults,
  readUseRootModel,
  resolveRootSupply,
  rootSuppliesOf,
  rootSupplyServes,
  type SupplyBox,
  type SupplyClassMap,
  supplyFor,
  USE_ROOT_MODEL_DEFAULTS,
  USE_ROOT_MODEL_SETTING_KEY,
} from './catalogs/root-model-supply.js'
// THE cap→"active boolean" table and its pure edge evaluator. Shared by the
// recorder's sensor recording trigger, the post-analysis sensor markers, the
// orchestrator's camera-sensors bridge and the composed doorbell's sources —
// one table, never two (D62).
export {
  DEFAULT_FIRST_SIGHTING_FRESHNESS_MS,
  evaluateSensorEdge,
  evaluateSensorLevelEdge,
  isSourceCap,
  type SensorEdgeIgnoreReason,
  type SensorEdgeInput,
  type SensorEdgeVerdict,
  type SensorLevelEdgeInput,
  type SensorLevelEdgeVerdict,
  SOURCE_CAP_ACTIVE_FIELD,
  SOURCE_CAP_CHANGED_AT_FIELD,
  SOURCE_CAPS,
  SOURCE_DEVICE_TYPES,
  sliceActiveValue,
  sliceChangedAt,
} from './catalogs/sensor-active-state.js'
// Our detections joined onto any clip source's listing — one overlap rule (D923).
export * from './clips/clip-event-labels.js'
export type { CompositionFillStatus } from './composition/cards/index.js'
export {
  compositionFillStatus,
  decodeCompositionToCards,
  formulaProblem,
  primaryCapForRole,
  problemsBlockSave,
} from './composition/cards/index.js'
export {
  compilePulseOverride,
  compileSpanOverride,
  type PulseCompileInput,
  type SpanCompiled,
  type SpanCompileInput,
} from './composition/customize/event-compile.js'
export {
  decodePulseOverride,
  type PulseDecoded,
  type PulseDecodeInput,
} from './composition/customize/event-decode.js'
export {
  INITIAL_PULSE,
  INITIAL_SPAN,
  type LevelSample,
  type PulseState,
  type SpanState,
  type SpanTiming,
  stepPulse,
  stepSpan,
} from './composition/customize/event-eval.js'
export {
  type PulseAssignmentProjection,
  type PulseStatusInput,
  projectPulseAssignment,
  projectSpanAssignment,
  type SpanAssignmentProjection,
  type SpanRead,
  type SpanSensorRow,
} from './composition/customize/event-status.js'
export {
  compileKeyedArrayOverride,
  type KeyedArrayCompileInput,
  type KeyedArrayItemCompile,
  type KeyedArrayLiteral,
  type KeyedSourceValueKind,
  mergeKeyedArrayItem,
  withoutKeyedArrayItem,
} from './composition/customize/keyed-array-compile.js'
export {
  decodeKeyedArrayOverride,
  type KeyedArrayItemView,
  type KeyedArrayRead,
  readKeyedArrayItems,
} from './composition/customize/keyed-array-decode.js'
export {
  type KeyedArrayAssignmentProjection,
  type KeyedArrayStatusInput,
  projectKeyedArrayAssignment,
} from './composition/customize/keyed-array-status.js'
export {
  type CustomizeAssignmentStatus,
  CustomizeAssignmentStatusSchema,
  type OverrideDraft,
  OverrideDraftSchema,
} from './composition/customize/override-draft.js'
export {
  compileScalarOverride,
  defaultThresholdSamples,
  type ScalarCompileInput,
  type ScalarValueKind,
  scalarTargetCustomizeKind,
} from './composition/customize/scalar-compile.js'
export {
  decodeScalarOverride,
  type ScalarDecoded,
  type ScalarDecodeInput,
} from './composition/customize/scalar-decode.js'
export {
  mergeScalarTarget,
  ownedSlice,
  removeScalarTarget,
  scalarTargetCount,
  targetFeature,
} from './composition/customize/scalar-merge.js'
export {
  projectScalarAssignment,
  type ScalarAssignmentProjection,
  type ScalarRead,
  type ScalarSourcePresence,
  type ScalarStatusInput,
} from './composition/customize/scalar-status.js'
// ── Compositions: composed devices (D659) ────────────────────────────
export * from './composition/index.js'
// Constants
export * from './constants.js'
export type { AccessoryKindValue } from './device/accessory.js'
// Accessory child helpers (kind alias + label map + stableId).
export {
  ACCESSORY_LABEL,
  AccessoryKind,
  accessoryStableId,
} from './device/accessory.js'
export {
  type AmbientRoleInput,
  type AmbientRoleVerdict,
  ambientRoleVerdict,
  persistedRoleOf,
} from './device/ambient-role-migration.js'
export {
  APPLIANCE_EXPORT,
  type ApplianceExportDecision,
  type ApplianceExportEcosystem,
  type ApplianceExported,
  type ApplianceNotExported,
  applianceExport,
  isPlugApplianceType,
  PLUG_APPLIANCE_TYPES,
  type PlugApplianceType,
} from './device/appliance-export.js'
export type {
  AccessoryChildrenAnswer,
  AccessoryChildrenComplete,
  AccessoryChildrenRead,
  AccessoryChildrenUnknown,
  AccessoryChildSpec,
  DeviceStatusOwnership,
} from './device/base-device.js'
export {
  accessoryChildrenComplete,
  accessoryChildrenUnknown,
  BaseDevice,
} from './device/base-device.js'
export type {
  CreateDeviceOrigin,
  CreationSchemaContext,
  DeviceClassRow,
  DeviceRestoreReport,
  DeviceSummary,
  DiscoveryCandidate,
  FieldProbeResult,
} from './device/base-device-provider.js'
export { BaseDeviceProvider, toDeviceSummary } from './device/base-device-provider.js'
// The ONE derivation of "asleep vs gone" for a battery device (D173).
export type { BatteryPresence, BatteryPresenceInput } from './device/battery-presence.js'
export {
  BATTERY_UNREACHABLE_AFTER_MS,
  deriveBatteryPresence,
  isBatteryPresenceFault,
} from './device/battery-presence.js'
export type {
  ExposeBlockDevicesInput,
  ReconcileBlockDevicesInput,
} from './device/block-declared-devices.js'
export { exposeBlockDevices, reconcileBlockDevices } from './device/block-declared-devices.js'
// Camera device interface + stream sources
export type { ICameraDevice, StreamSourceEntry } from './device/camera-device.js'
// The cap vocabulary (D920): every cap's actions and triggers, phrased. The
// resolver is re-exported under `vocabulary…` names.
export type {
  ActionEffect,
  ActionGateAnswer,
  ActionGateAnswerOf,
  CapVocabularyDecl,
  CapVocabularyEntry,
  CapVocabularyMap,
  CommandEffect,
  CommandSlice,
  DeviceCapVocabularyDecl,
  DynamicOfferAnswer,
  DynamicOfferAnswerOf,
  EventVocabularyDecl,
  IndexedVocabAction,
  LooseCapVocabularyEntry,
  LooseMethodActionDecl,
  LooseVocabActionGate,
  LooseVocabActionHold,
  LooseVocabEffect,
  LooseVocabOffer,
  LooseVocabOpenArg,
  LooseVocabSideEffect,
  MethodActionArgs,
  MethodActionDecl,
  MethodActionEffect,
  MethodActionGate,
  MethodActionOpenArg,
  ResolvedBooleanTrigger,
  ResolvedEnumTrigger,
  ResolvedEnumValue,
  ResolvedEventTrigger,
  ResolvedNumericTrigger,
  ResolvedValueTrigger,
  ResolvedVocabAction,
  ResolvedVocabTrigger,
  SystemCapVocabularyDecl,
  TapRunnableVocabAction,
  VocabActionRefusal,
  VocabBindingsInput,
  VocabCall,
  VocabCapName,
  VocabEffectCondition,
  VocabEffectValue,
  VocabEntryText,
  VocabLocale,
  VocabText,
} from './device/cap-vocabulary/index.js'
export {
  actionEffect,
  actionGateAnswerFrom,
  actionOfferedWith,
  actionsForDevice as vocabularyActionsForDevice,
  allVocabActions,
  assertDeviceOffers,
  auditedFields,
  CAP_VOCABULARY,
  CAP_VOCABULARY_BY_NAME,
  commandEffect,
  commandEffects,
  commandHoldMs,
  deviceOffersActions,
  effectConditionHolds,
  englishVocabText,
  findVocabAction,
  isCommand,
  NOT_A_DEVICE,
  offeredActionsWith,
  renderVocabPhrase,
  resolveSideEffect,
  tapRunnableVocabAction,
  triggersForDevice as vocabularyTriggersForDevice,
  VOCAB_TEMPLATES,
  VocabActionError,
  vocabActionIdFor,
  vocabCall,
  vocabTextFor,
} from './device/cap-vocabulary/index.js'
export {
  type AppliedPrimaryChildRule,
  applyPrimaryChildPreference,
  applyPrimaryChildRule,
  CONTAINER_CHILD_PRIORITY,
  CONTAINER_PRIMARY_CHILD_RULES,
  type ContainerChildRef,
  type ContainerPreferenceSource,
  type ContainerPrimaryChildPreference,
  type ContainerPrimaryChildRule,
  type ContainerPrimaryDeclaration,
  primaryChildPreferenceOf,
  resolveContainerPrimaryChild,
} from './device/container-primary-child.js'
export type {
  DeclareIdentifiersDeps,
  DeclareIdentifiersOptions,
  DeclareIdentifiersOutcome,
  DeclareIdentifiersResult,
  IdentifiersWriter,
  SetIdentifiersInput,
} from './device/declare-identifiers.js'
export { declareDeviceIdentifiers } from './device/declare-identifiers.js'
export type {
  DeclarationPlacement,
  DeclaredDeviceOutcome,
  DeclaredDevicePorts,
  DeclaredDeviceRow,
  DeclaredDevicesResult,
  DeclaredDevicesSpec,
  DeclaredInstanceSeed,
  DeclaredIntegrationRef,
  DeclaredIntegrationRow,
  DeviceDeclaration,
  SeedableInstances,
} from './device/declared-device.js'
// Declared devices — the ownership primitive for a device an addon declares
export {
  DECLARED_DEVICE_SWEEP_LIMIT,
  DECLARED_INTEGRATION_FIXED_KEY,
  DeclaredDevices,
  declarationOwnerNodeId,
  seedInstanceOnce,
} from './device/declared-device.js'
// Device interface (canonical — new architecture)
export type { IDevice } from './device/device.js'
export type { DeviceAliasCheck, DeviceAliasRefusal } from './device/device-alias.js'
export {
  checkDeviceAlias,
  DEVICE_ALIAS_MAX_LENGTH,
  DEVICE_ALIAS_PATTERN,
  DeviceAliasSchema,
  generateDeviceAlias,
  isReservedDeviceAlias,
  slugifyDeviceAlias,
} from './device/device-alias.js'
export type {
  BindingProviderFacts,
  DeviceBinding,
  DeviceBindingEntry,
} from './device/device-binding.js'
export { isWrapperBinding } from './device/device-binding.js'
// Device config + base class
export { DeviceConfig } from './device/device-config.js'
// Device context
export type {
  DeviceConstructor,
  DeviceContext,
  DeviceManagerApi,
  DeviceNameWrite,
  DevicePersistConfigOptions,
  FetchDeviceOptions,
  IDeviceRegistry,
  IDeviceRegistryReader,
} from './device/device-context.js'
export { widenDeviceConstructor } from './device/device-context.js'
export type {
  AccessoryControlInput,
  AccessoryControlKind,
  AccessoryControlPick,
  DeviceControlKind,
  SensorMapping,
} from './device/device-control-resolution.js'
// Device-control RESOLUTION LOGIC — presentation-free single source for
// "device type (+ features) → which control". Consumed by admin-ui's
// ui-library web registry and (post-publish) the RN viewer accessory registry.
export {
  DEVICE_TYPE_CONTROL_KIND,
  hasMotionTrigger,
  isNode,
  MOTION_TRIGGER_FEATURE,
  pickAccessoryControl,
  resolveDeviceControlKind,
  resolveMutate,
  SENSOR_FEATURES,
  SENSOR_MAP,
} from './device/device-control-resolution.js'
export { isDoPickerDeviceType } from './device/device-do-actions.js'
export {
  buildDeviceErrorAlert,
  DEVICE_ERROR_ALERT_IDLE,
  DEVICE_ERROR_ALERT_MAX_ATTEMPTS,
  type DeviceErrorAlertDelivery,
  type DeviceErrorAlertPlan,
  type DeviceErrorAlertWrite,
  type DeviceErrorEdge,
  deviceErrorAlertId,
  deviceErrorAlertSeverity,
  deviceErrorEdge,
  planDeviceErrorAlert,
} from './device/device-error-episode.js'
export type {
  CapBackedFeature,
  FeatureAuthority,
  FeatureDerivation,
  FeatureMissing,
  FeatureRequirement,
  FeatureSupplier,
  ReportedFeature,
} from './device/device-feature-requirements.js'
export {
  DEVICE_FEATURE_REQUIREMENTS,
  deriveFeatureProvenance,
  isKernelDerivedFeature,
  reconcileReportedFeatures,
  settleDeviceFeatures,
} from './device/device-feature-requirements.js'
export {
  containerIdOf,
  DIAGNOSTIC_CAPS,
  declaresPrimaryChildType,
  type HasDeviceType,
  hasFunctionCap,
  hasOwnStateType,
  isGroupingDevice,
  isGroupingDeviceType,
  isPickable,
  isStructuralContainer,
  isStructuralContainerType,
  type PickableSource,
  settledHasFunctionCap,
} from './device/device-grouping.js'
export type { DeviceIconKey } from './device/device-icon.js'
// Immutable dot-path get/set utilities
// The ONE icon catalog (D854): every lucide icon both surfaces can draw. Icons
// are picked and stored by catalog key everywhere — a device's display override,
// a location, a site zone, a viewer accessory, an `icon` settings field.
// THE icon of a device, from its type refined by its role — one table for admin and viewer.
export {
  DEVICE_ROLE_ICON,
  DEVICE_TYPE_ICON,
  deviceIconKey,
  deviceRoleIconKey,
  deviceTypeIconKey,
  resolveDeviceIconKey,
} from './device/device-icon.js'
export type {
  AcceptedValue,
  DeviceIdentifierEntry,
  DeviceIdentifierKey,
  DeviceIdentifierOrigin,
  DeviceIdentifierStrength,
  DeviceIdentifiers,
  NormalisedIdentifiers,
  NormaliseIdentifiersOptions,
  NormaliseResult,
  RawDeviceIdentifiers,
  RawSerialIdentifier,
  RawVendorUidIdentifier,
  RejectedIdentifier,
  RejectedReason,
} from './device/device-identifiers.js'
// Device-link value transform
// Provider-declared device identifiers (D1059)
export {
  DEVICE_IDENTIFIER_KEYS,
  DeviceIdentifierEntrySchema,
  DeviceIdentifierKeySchema,
  DeviceIdentifierOriginSchema,
  DeviceIdentifiersSchema,
  identifierStrength,
  isEmptyIdentifiers,
  mergeIdentifiers,
  normaliseIdentifiers,
  normaliseMac,
  sameIdentifiers,
} from './device/device-identifiers.js'
export type {
  IdentityCandidateDevice,
  IdentityCandidatePair,
  IdentityCandidates,
  IdentityConfidence,
  IdentityMatchedKey,
} from './device/device-identity-candidates.js'
// Cross-integration identity candidates (planning#593)
export {
  IdentityCandidateDeviceSchema,
  IdentityCandidatePairSchema,
  IdentityCandidatesSchema,
  IdentityConfidenceSchema,
  IdentityMatchedKeySchema,
} from './device/device-identity-candidates.js'
export {
  CLIMATE_ROLES,
  type ClimateRole,
  canonicalStoredDeviceType,
  capAdmitsDevice,
  capAppliesToDeviceKind,
  climateRoleOf,
  type DeviceKindGate,
  isAirConditioner,
  isOutlet,
  isSwitchFan,
  isSwitchHeater,
  isSwitchLight,
  StoredDeviceTypeSchema,
} from './device/device-kind.js'
// Device management
export type {
  ChildLayout,
  ChildLayoutEntry,
  CreateDeviceSpec,
  DeviceCapDisplayOverride,
  DeviceDiscovery,
  DeviceDisplayOverride,
  DeviceManualCreation,
  DeviceMeta,
  DiscoveredDevice,
  InitialDeviceMeta,
  RoleDisplayDefault,
  SavedDevice,
} from './device/device-management.js'
export {
  customizeDevicePath,
  DEVICE_CUSTOMIZE_TAB_ID,
  DEVICE_PAGE_TAB_PARAM,
  type DevicePathOptions,
  devicePath,
} from './device/device-path.js'
export type {
  DeviceProfile,
  DeviceProfileDefaults,
  DeviceProfileMatch,
  PipelinePhaseMode,
} from './device/device-profile.js'
// Device profiles — declarative defaults applied to feature-matched devices.
export {
  BATTERY_DEVICE_PROFILE,
  DEVICE_PROFILES,
  deviceMatchesProfile,
  resolveDeviceProfile,
} from './device/device-profile.js'
export type {
  DeviceRestoreRetrySchedulerOptions,
  InitialRestoreFailure,
  PermanentRestoreFailure,
  PermanentRestoreFailureHandler,
  RestoreAttemptFn,
} from './device/device-restore-retry.js'
export {
  DEVICE_RESTORE_RETRY_CONCURRENCY,
  DEVICE_RESTORE_RETRY_DELAYS_MS,
  DeviceRestoreRetryScheduler,
} from './device/device-restore-retry.js'
export type {
  IDeviceRuntimeState,
  RuntimeStateWriteFailed,
  RuntimeStateWriter,
  RuntimeWriteFilter,
} from './device/device-runtime-state.js'
export { DeviceRuntimeState } from './device/device-runtime-state.js'
export type {
  SliceEventBus,
  SliceHandle,
  SliceHandleApi,
  SliceHandleSource,
} from './device/device-state-handle.js'
export {
  createEventBusSliceSource,
  createLazyTrpcSource,
  createMirrorSource,
  createSliceHandle,
} from './device/device-state-handle.js'
// ── Device architecture ──────────────────────────────────────────────
// DeviceType (enum), DeviceFeature, ChargingStatus, DeviceRole
export {
  ChargingStatus,
  DeviceFeature,
  DeviceRole,
  DeviceType,
  featuresOfBoundCaps,
} from './device/device-type.js'
export * from './device/export-name.js'
export * from './device/export-removal-hook.js'
// Device feature interfaces
export type {
  IBatteryOperated,
  IDoorbellButton,
  INativeSnapshot,
  IPanTiltZoom,
  IRebootable,
  ITwoWayAudio,
} from './device/features.js'
// The device hero model (D1023): one pure builder for every hero, on every client.
export * from './device/hero/index.js'
// A camera's `motion` slice read from the HUB, for a provider's `isDetected` and `getStatus` (D696).
export {
  hubMotionNativeProvider,
  readHubMotionDetected,
  readHubMotionStatus,
} from './device/hub-motion-read.js'
export type {
  IconCategoryId,
  IconEntry,
  IconHit,
  IconKey,
} from './device/icon-catalog.js'
export {
  canonicalIconKey,
  ICON_CATALOG_SOURCE,
  ICON_CATEGORIES,
  ICON_ENTRIES,
  ICON_KEYS,
  ICON_VIEWER_MODULES,
  IconKeySchema,
  iconCategoryLabel,
  iconEntry,
  iconsInCategory,
  isIconKey,
  resolveIconKey,
  searchIcons,
} from './device/icon-catalog.js'
export type {
  IdentityLink,
  IdentityLinkBody,
  IdentityLinkContribution,
  IdentityLinkDecision,
  IdentityLinkDecisionRefusal,
  IdentityLinkEventPayload,
  IdentityLinkKind,
  IdentityLinkKindSpec,
  IdentityLinkLostReason,
  IdentityLinkOrigin,
  IdentityLinkRef,
  IdentityLinkSide,
  IdentityLinkSidesRefusal,
  IdentityLinkState,
  IdentityLinksRead,
} from './device/identity-links.js'
// Identity links (planning#594, D1063)
export {
  IDENTITY_LINK_KIND_NAMES,
  IDENTITY_LINK_KINDS,
  IdentityLinkBodySchema,
  IdentityLinkDecisionRefusalSchema,
  IdentityLinkDecisionSchema,
  IdentityLinkEventPayloadSchema,
  IdentityLinkKindSchema,
  IdentityLinkLostReasonSchema,
  IdentityLinkOriginSchema,
  IdentityLinkSchema,
  IdentityLinkSideSchema,
  IdentityLinkStateSchema,
  IdentityLinksReadSchema,
  identityLinkId,
  identityLinkSidesRefusal,
} from './device/identity-links.js'
export { implementedMethodsOf } from './device/implemented-methods.js'
export {
  expandContainer,
  type LinkCandidate,
  legacyAutoLinkIds,
} from './device/linked-device-resolve.js'
// The join key (`locationIconKey`) every surface must derive a location icon through.
export type {
  LocationDescriptionAssignment,
  LocationIconAssignment,
} from './device/location-icon.js'
export {
  LOCATION_DESCRIPTION_MAX,
  LOCATION_ICON_FALLBACK,
  LocationDescriptionAssignmentSchema,
  LocationIconAssignmentSchema,
  locationIconKey,
} from './device/location-icon.js'
// "Sleeps and must be woken" — the `low-power-sleep` cap (#459, Q2).
export { deviceSleeps, sleepSliceOfBattery } from './device/low-power-sleep.js'
export { getByPath, setByPath } from './device/path-util.js'
export type {
  BuiltPowerSwitch,
  PowerSwitchDevice,
  PowerSwitchHost,
  PowerSwitchHubApi,
  PowerSwitchOwner,
  PowerSwitchRefusal,
} from './device/power-switch.js'
export {
  buildPowerSwitch,
  PowerSwitchRefusedError,
  powerOnFromSlice,
  powerServedBy,
  registerPowerSwitch,
} from './device/power-switch.js'
export type {
  ReachabilityPollHandle,
  ReachabilityPollLogger,
  ReachabilityPollOptions,
} from './device/reachability-poll.js'
export {
  REACHABILITY_FAILURES_TO_OFFLINE,
  REACHABILITY_POLL_INTERVAL_MS,
  REACHABILITY_PROBE_TIMEOUT_MS,
  startReachabilityPoll,
} from './device/reachability-poll.js'
export type {
  ReachabilityRefreshContext,
  ReachabilityRefreshHandle,
  ReachabilityRefreshOptions,
} from './device/reachability-refresh.js'
export {
  REACHABILITY_REFRESH_INTERVAL_MS,
  reachabilityRefreshPolicy,
  registerReachabilityRefresh,
} from './device/reachability-refresh.js'
export {
  type AdoptionResyncClient,
  resyncThroughAdoption,
} from './device/resync-through-adoption.js'
export type {
  RuntimeStateBridge,
  RuntimeStateStaleReadPolicy,
} from './device/runtime-state-helpers.js'
export {
  createRuntimeStateBridge,
  OPERATOR_WRITTEN_STALE_MS,
  RUNTIME_STATE_REFRESH_MISS_COOLDOWN_MS,
} from './device/runtime-state-helpers.js'
export type { WireableField, WireableScalarKind } from './device/schema-fields.js'
// Cap status schema → wireable leaf field enumerator (wiring UI field pickers)
export {
  enumerateItemArrayFields,
  enumerateSchemaFields,
  unwrapSchema,
} from './device/schema-fields.js'
export type { SourceInfo } from './device/source-info.js'
// SourceInfo (upstream-system identity + rendering hints)
export {
  extractSourceInfoFromMetadata,
  mergeSourceInfo,
  normalizeUnit,
  SOURCE_INFO_METADATA_KEY,
  SourceInfoSchema,
  synthesizeSourceInfo,
} from './device/source-info.js'
export type {
  DeviceCapListener,
  DeviceLifecycleListener,
  DeviceQueryFilters,
  StringMatch,
  SystemMirrorApi,
  SystemMirrorListener,
} from './device/system-mirror.js'
export { SystemMirror } from './device/system-mirror.js'
// The device tile (planning#1282): the closed vocabulary, the look table, the projection.
export * from './device/tile/index.js'
export {
  collectZodSecretPaths,
  isZodSecret,
  redactZodSecrets,
  SECRET_META,
} from './device/zod-secret.js'
export type { DeviceConfigEntry } from './device/zod-to-config-ui.js'
// Zod → ConfigUISchema converter
export { zodEntriesToConfigUI } from './device/zod-to-config-ui.js'
export * from './device-extension/index.js'
export type {
  DeviceTemplateCallableBounds,
  DeviceTemplateCatalogueCategory,
  DeviceTemplateCatalogueEntry,
  DeviceTemplateCatalogueKind,
  DeviceTemplateCatalogueText,
  DeviceTemplateParam,
  DeviceTemplateParamChoice,
  DeviceTemplateParamChoiceGroup,
  DeviceTemplateParamType,
  DeviceTemplateParamValues,
} from './device-template-catalogue.js'
export {
  DEVICE_TEMPLATE_CATALOGUE,
  DEVICE_TEMPLATE_CATALOGUE_CATEGORIES,
  DEVICE_TEMPLATE_CATALOGUE_KINDS,
  DEVICE_TEMPLATE_CATALOGUE_TEXT,
  DEVICE_TEMPLATE_PARAM_TYPES,
  deviceTemplateCallableBounds,
  deviceTemplateCameraValues,
  deviceTemplateCatalogueEntrySchema,
  deviceTemplateCatalogueMarkdown,
  deviceTemplateCatalogueSentence,
  deviceTemplateFilterMaxParams,
  deviceTemplateFilterNames,
  deviceTemplateParamChoices,
  deviceTemplateParamSchema,
  deviceTemplateParamValuesSchema,
  deviceTemplateRootVariables,
  deviceTemplateSignature,
} from './device-template-catalogue.js'
// Enums
export {
  EventCategory,
  isOwnerOnlyEventCategory,
  OWNER_ONLY_EVENT_CATEGORIES,
  publicEventCategories,
} from './enums/event-category.js'
export type {
  EventCategoryEntry,
  EventCategoryGroup,
  EventCategoryLabel,
} from './enums/event-category-catalog.js'
export {
  catalogedEventCategories,
  EVENT_CATEGORY_CATALOG,
  EVENT_CATEGORY_GROUPS,
  noiseEventCategories,
  offerableEventCategories,
} from './enums/event-category-catalog.js'
// Enums
export * from './enums/index.js'
export type {
  AddonEventData,
  AddonEventKind,
  AddonEventSpec,
  DefinedAddonEvent,
  ListedAddonEventKind,
} from './events/addon-event-kinds.js'
// Addon-declared event kinds (planning#855)
export {
  ADDON_EVENT_KIND_PATTERN,
  ADDON_EVENT_SECRET_SEGMENT_PATTERN,
  AddonEventDeclarationError,
  AddonEventKindSchema,
  addonEventDeclarations,
  defineAddonEvents,
  emitAddonEvent,
  isSecretPayloadKey,
  MAX_ADDON_EVENT_KINDS,
  MAX_ADDON_EVENT_SCHEMA_BYTES,
  parseAddonEventKinds,
  payloadKeySegments,
  qualifyAddonEventKind,
  splitAddonEventKindId,
} from './events/addon-event-kinds.js'
export type {
  DeviceTemplateFilter,
  DeviceTemplateRef,
  DeviceTemplateRefusal,
  DeviceTemplateRefusalReason,
  DeviceTemplateRender,
  DeviceTemplateThisDevice,
  DeviceTemplateTraceEntry,
  DeviceTemplateTraceReason,
  DeviceTemplateView,
  ResolvedTemplateRef,
} from './expression/device-template.js'
export {
  DEVICE_TEMPLATE_BUDGET_MS,
  DEVICE_TEMPLATE_FILTERS,
  DEVICE_TEMPLATE_MAX_LENGTH,
  DEVICE_TEMPLATE_MAX_OUTPUT,
  DEVICE_TEMPLATE_NOW_ALIAS,
  DEVICE_TEMPLATE_REFUSAL_REASONS,
  DEVICE_TEMPLATE_THIS_ALIAS,
  DEVICE_TEMPLATE_TRACE_REASONS,
  DEVICE_TEMPLATE_UNAVAILABLE,
  DEVICE_TEMPLATE_VALUES_CAP,
  DeviceTemplateRefusalSchema,
  DeviceTemplateRenderSchema,
  DeviceTemplateSchema,
  DeviceTemplateThisDeviceSchema,
  DeviceTemplateTraceEntrySchema,
  DeviceTemplateValueSchema,
  resolveTemplateRef,
  templateCapKey,
} from './expression/device-template.js'
export type {
  CompileResult,
  CountCallState,
  EvaluateExpressionSourceResult,
  ExpressionBinaryOperator,
  ExpressionBindingSource,
  ExpressionBuiltin,
  ExpressionEvalHooks,
  ExpressionEvalOptions,
  ExpressionFieldBinding,
  ExpressionGlobalBinding,
  ExpressionLiteralBinding,
  ExpressionLogicalOperator,
  ExpressionNode,
  ExpressionNodePath,
  ExpressionSource,
  ExpressionSourceInput,
  ExpressionUnaryOperator,
  ExpressionValue,
  Keyword,
  ParsedExpression,
  Punctuator,
  RoseCallState,
  StatefulCallInvocation,
  StatefulCallState,
  StatefulExpressionBuiltin,
  StatefulExpressionEnvironment,
  StatefulExpressionMemory,
  Token,
} from './expression/index.js'
// ── Safe expression engine — the derivation language of a composed device
// and the escape-hatch leaf of an automation's condition tree ───────
export {
  cloneStatefulExpressionMemory,
  compileExpression,
  compileExpressionSafe,
  createExpressionScope,
  createStatefulExpressionMemory,
  disarmRoseMemory,
  EXPRESSION_BUILTIN_NAMES,
  EXPRESSION_BUILTINS,
  EXPRESSION_COMPILE_CACHE_CAPACITY,
  EXPRESSION_IDENTIFIER_RE,
  EXPRESSION_INJECTED_NOW,
  ExpressionBindingSourceSchema,
  ExpressionEvalError,
  ExpressionFieldBindingSchema,
  ExpressionGlobalBindingSchema,
  ExpressionLiteralBindingSchema,
  ExpressionParseError,
  ExpressionSourceSchema,
  evaluateAst,
  evaluateCount,
  evaluateExpressionSource,
  evaluateRose,
  evaluateStatefulExpressionCall,
  isStatefulBuiltin,
  MAX_EXPRESSION_AST_NODES,
  MAX_EXPRESSION_BINDINGS,
  MAX_EXPRESSION_CALL_ARGS,
  MAX_EXPRESSION_EVAL_STEPS,
  MAX_EXPRESSION_SOURCE_LENGTH,
  parseExpression,
  RESERVED_BINDING_NAMES,
  toExpressionValue,
  tokenize,
  validateExpressionSource,
} from './expression/index.js'
export type { AddonApi, AppRouter } from './generated/addon-api.js'
export type { CapNameWithStatus, CapStatusTypeMap } from './generated/cap-status-types.js'
// ── Generated capability status map (codegen) ────────────────────────
export { CAP_NAMES_WITH_STATUS } from './generated/cap-status-types.js'
export type { CapabilityName, CapabilityRouterMap } from './generated/capability-router-map.js'
// ── Generated capability router map (codegen) ────────────────────────
export {
  ALL_CAPABILITY_DEFINITIONS,
  CAPABILITY_NAMES,
  CAPABILITY_ROUTER_KEYS,
} from './generated/capability-router-map.js'
export { CAP_CUSTOMIZE_CATALOG, CAP_RUNTIME_FIELD_UNITS } from './generated/customize-catalog.js'
export type { DeviceProxy } from './generated/device-proxy.js'
export { createDeviceProxy } from './generated/device-proxy.js'
export { DEVICE_SCOPED_CAPS, isDeviceScopedCap } from './generated/device-scoped-caps.js'
export type { FeatureCatalogDeclaration } from './generated/feature-catalog.js'
export { FEATURE_CATALOG } from './generated/feature-catalog.js'
// ── Generated history catalog (codegen, D850) ────────────────────────
export {
  HISTORY_CATALOG,
  HISTORY_ITEM_CATALOG,
  HISTORY_NONE_CAPS,
  HISTORY_PRIMARY,
  historyFieldsFor,
} from './generated/history-catalog.js'
export type { MethodAccessRecord } from './generated/method-access-map.js'
// ── Generated method access map (codegen) ────────────────────────────
export {
  DEVICE_CAP_NAMES,
  KNOWN_CAP_NAMES,
  METHOD_ACCESS_MAP,
  SYSTEM_CAP_NAMES,
} from './generated/method-access-map.js'
// ── Generated method descriptions (codegen) ──────────────────────────
export { METHOD_DESCRIPTIONS } from './generated/method-descriptions.js'
// ── Generated method device selectors (codegen) ──────────────────────
export type { DeviceRefField, DeviceRefForm } from './generated/method-device-selectors.js'
export {
  METHOD_DEVICE_SELECTORS,
  SYSTEM_SCOPE_DEVICE_METHODS,
} from './generated/method-device-selectors.js'
// ── Generated provider-kind map (codegen) ────────────────────────────
export {
  CAP_PROVIDER_KIND_MAP,
  getCapsByProviderKind,
  PROVIDER_KIND_CAP_NAMES,
} from './generated/provider-kind-map.js'
// ── Generated runtime-state durability policy (codegen) ──────────────
export type { RuntimeStatePolicy } from './generated/runtime-state-durability.js'
export {
  isRestoredCap,
  RESTORED_CAP_NAMES,
  RUNTIME_STATE_POLICY,
  runtimeStatePolicyFor,
} from './generated/runtime-state-durability.js'
export type { ScopePresetId, ScopePresetSpec } from './generated/scope-presets.js'
export { SCOPE_PRESETS } from './generated/scope-presets.js'
export type { SystemProxy } from './generated/system-proxy.js'
export { createSystemProxy } from './generated/system-proxy.js'
// ── Subject path: the one geometry of a track's path over a frame ────
export {
  buildSubjectPath,
  isDrawableSubjectPath,
  projectSubjectPath,
  SUBJECT_PATH_DWELL_EPS,
  SUBJECT_PATH_FULL_FRAME_COVERAGE,
  SUBJECT_PATH_MAX_POINTS,
  type SubjectPath,
  type SubjectPathNode,
  type SubjectPathOptions,
  type SubjectPathPoint,
  type SubjectPathRect,
  type SubjectPathSample,
  subjectPathSampleFromBox,
  subjectPathSvgPoints,
} from './geometry/subject-path.js'
// ── Producer-side bucket accumulator for device-history (D850) ───────
export {
  BucketAccumulator,
  bucketStartOf,
  type ClosedHistoryBucket,
  HISTORY_BUCKET_MS,
  MAX_REQUEUED_BUCKETS_PER_SERIES,
} from './history/bucket-accumulator.js'
export type {
  EnergyBalance,
  EnergyBalanceInput,
  EnergySourceSplit,
} from './history/energy-balance.js'
export {
  balanceConsumptionKwh,
  counterDayTotal,
  energyBalance,
  netGridKwh,
  selfConsumptionPct,
  selfSufficiencyPct,
  settleKwh,
} from './history/energy-balance.js'
export type { PickPrimarySeriesInput } from './history/primary-series.js'
export { pickPrimarySeriesKey, primarySeriesKey } from './history/primary-series.js'
export type {
  DroppedReason,
  DroppedTranslation,
  FreshTranslations,
} from './i18n/catalog-freshness.js'
export { freshTranslations } from './i18n/catalog-freshness.js'
export type { ContentLanguage } from './i18n/content-languages.js'
export {
  CONTENT_LANGUAGES,
  ContentLanguageSchema,
  contentLanguageName,
  isContentLanguage,
  uiLocaleFor,
} from './i18n/content-languages.js'
export type { ErrorI18nPayload } from './i18n/dominevo-error.js'
export {
  DominevoError,
  ErrorCodeSchema,
  ErrorI18nPayloadSchema,
  FORBIDDEN_MESSAGE_PREFIX,
  forbiddenError,
  readErrorI18n,
  userError,
} from './i18n/dominevo-error.js'
// Event-kind labels (detection / sensor / audio) — viewer filters + NC (R7).
export type {
  EventKindLabel,
  EventKindLabelKey,
  EventKindLabelLocale,
} from './i18n/event-kind-labels.js'
export {
  EVENT_KIND_LABEL_KEYS,
  EVENT_KIND_LABELS,
  eventKindLabel,
  isEventKindLabelKey,
} from './i18n/event-kind-labels.js'
export {
  clearFrameworkStore,
  frameworkStoreLookup,
  installFrameworkCatalog,
} from './i18n/framework-store.js'
export {
  type KeyedLabel,
  KeyedLabelShape,
  keyedLabel,
  keyedLabelText,
} from './i18n/keyed-label.js'
export type { Locale, LocaleDescriptor, TextDirection } from './i18n/locales.js'
export {
  DEFAULT_LOCALE,
  isLocale,
  LOCALE_DESCRIPTORS,
  LocaleSchema,
  localeDirection,
  SUPPORTED_LOCALES,
} from './i18n/locales.js'
// Vocabulary phrases (D1112): a catalog key beside its English text.
export type { FrameworkCatalogNamespace, Phrase } from './i18n/phrase.js'
export { englishLookup, FRAMEWORK_CATALOG_NAMESPACES, phraseText } from './i18n/phrase.js'
export {
  DREAME_VACUUM_FAULT_PHRASES,
  MOWER_CONSUMABLE_PHRASES,
  PROVIDER_LABELS,
} from './i18n/provider-labels.js'
export { sourceHash } from './i18n/source-hash.js'
// The ONE dictionary of state-word labels both rule editors render (R7, D690).
export type { StateLabel, StateLabelKey, StateLabelLocale } from './i18n/state-labels.js'
export {
  isStateLabelKey,
  STATE_LABEL_KEYS,
  STATE_LABELS,
  stateLabel,
} from './i18n/state-labels.js'
// Server-side translation (D863): catalog primitives + the coded user error.
export type {
  CatalogFile,
  CatalogLang,
  CatalogLookup,
  TranslationParams,
} from './i18n/translation.js'
export {
  CATALOG_LANGS,
  CatalogFileSchema,
  CatalogLangSchema,
  DEFAULT_CATALOG_LANG,
  interpolate,
  localizeConfigTree,
  splitTranslationRef,
} from './i18n/translation.js'
// Audio codec session types
export type {
  AudioCodecInfo,
  AudioDecodeSessionConfig,
  AudioEncodedChunk,
  AudioEncodeSessionConfig,
  AudioPcmChunk,
  PcmSampleFormat,
} from './interfaces/audio-codec.js'
export type { StreamQuality } from './interfaces/device-capabilities/camera.js'
export {
  STREAM_QUALITY_LABELS,
  streamQualityLabel,
} from './interfaces/device-capabilities/camera.js'
// Lifecycle management (job engine data model)
export * from './lifecycle/index.js'
export {
  type AlarmDeviceBlocksInput,
  type AlarmDeviceSecureOnArmInput,
  alarmDeviceBlocksArming,
  alarmDeviceSecureOnArm,
  type NcAlarmSecureActuation,
  secureActuationFor,
} from './notification/alarm-controllable.js'
// ── Sensor edge of a device-event rule (D640) ────────────────────────
export {
  isAlarmControllableCap,
  NC_ALARM_CONTROLLABLE_CAPS,
  NC_ALARM_OPENING_EVENT_KINDS,
  NC_SENSOR_TRANSITION_NEVER_FIRES_WARNING,
  type NcAlarmControllableCap,
  type NcAlarmMembershipSubject,
  type NcAlarmOpeningEventKind,
  ruleAutoTriggersAlarm,
  ruleBelongsToAlarm,
  ruleGatedOnArmedState,
  sensorTransitionNeverFires,
} from './notification/alarm-membership.js'
// ── Alarm configuration profiles (named NcAlarmSettings blobs) ──────────
export {
  activateAlarmProfile,
  alarmProfileById,
  cloneAlarmSettings,
  createAlarmProfile,
  deleteAlarmProfile,
  ensureAlarmProfiles,
  isDefaultAlarmProfileId,
  NC_ALARM_DEFAULT_PROFILE_ID,
  NC_ALARM_DEFAULT_PROFILE_NAME,
  NC_ALARM_SYSTEM_DEFAULT_DELAYS,
  type NcAlarmProfileCreateSource,
  type NcAlarmProfileRecord,
  type NcAlarmProfilesMutationResult,
  type NcAlarmProfilesRefuseReason,
  type NcAlarmProfilesState,
  ncAlarmSystemDefaultSettings,
  renameAlarmProfile,
  syncActiveAlarmProfileSettings,
} from './notification/alarm-profiles.js'
// ── Alarm settings: inheritance, patch application, landed check (D697) ──
export {
  alarmPatchLanded,
  applyBlockingEdit,
  applyModeDelaysEdits,
  applyModeDeviceListEdit,
  applyNonBlockingEdit,
  applySecureOnArmEdit,
  derivePostTriggeredAction,
  NC_ALARM_DEFAULT_TRIGGERED_DURATION_SEC,
  NC_ALARM_DELAY_FIELDS,
  NC_ALARM_NOTIFY_FIELDS,
  type NcAlarmDelayField,
  type NcAlarmDelaySettings,
  type NcAlarmDelaySource,
  type NcAlarmModeDeviceListEditResult,
  type NcAlarmModeNotifyPolicy,
  type NcAlarmNonBlockingEditResult,
  type NcAlarmNotifyField,
  type NcAlarmResolvedDelays,
  resolveModeDelays,
  resolveModeNotifyPolicy,
} from './notification/alarm-settings.js'
export {
  NC_ALARM_PANEL_ACTION_IDS,
  NC_ALARM_TRIGGER_ACTION_ID,
  stepActuatesAlarmPanel,
  stepPullsAlarmTrigger,
} from './notification/alarm-steps.js'
export {
  type AlertEpisodeAction,
  type AlertEpisodePayload,
  AlertEpisodePayloadSchema,
  type AlertEpisodePhase,
  type AlertLevel,
  type AlertLevelFacts,
  type AnnouncedAlertFacts,
  alertEpisodeEdgeKind,
  alertEpisodeId,
  alertEpisodeKind,
  alertEpisodePayload,
  alertEpisodeRank,
  alertLevel,
  alertNodeId,
  DEVICE_ERROR_ALERT_CATEGORY,
  deviceAttentionKind,
  deviceAttentionSeverity,
  isAlertEpisodeOpen,
  isAlertEpisodeSeverity,
  isAnnouncedAlertEpisode,
  parseAlertEpisodePayload,
} from './notification/alert-episode.js'
export {
  isRootRelativeUrl,
  type PublicEndpointReader,
  type PublicEndpointReading,
  type PublicEndpointSource,
  publicEndpointReaderFrom,
  type ResolveAttachmentUrlsDeps,
  resolveAttachmentUrls,
} from './notification/attachment-url.js'
// ── Sustained-sound condition authoring (pure; shared by every editor) ──────
export {
  audioIsFailClosed,
  audioKindId,
  audioLabelChoices,
  audioModeOf,
  audioOrDefaults,
  isAudioLabelSelected,
  NC_AUDIO_CONFIRM_HITS_DEFAULT,
  NC_AUDIO_CONFIRM_HITS_MAX,
  NC_AUDIO_CONFIRM_HITS_MIN,
  NC_AUDIO_CONFIRM_WINDOW_MAX_SEC,
  NC_AUDIO_CONFIRM_WINDOW_MIN_SEC,
  NC_AUDIO_CONFIRM_WINDOW_SEC_DEFAULT,
  NC_AUDIO_DB_MAX,
  NC_AUDIO_DB_MIN,
  NC_AUDIO_DB_OFFERED,
  NC_AUDIO_DB_STEP,
  NC_AUDIO_DEFAULTS,
  NC_AUDIO_HIT_PERCENT_MAX,
  NC_AUDIO_HIT_PERCENT_MIN,
  NC_AUDIO_SAMPLING_MAX_SEC,
  NC_AUDIO_SAMPLING_MIN_SEC,
  type NcAudioLabelChoice,
  type NcAudioMode,
  type NcAudioPatch,
  normalizeAudioLabel,
  patchAudio,
  toggleAudioLabel,
} from './notification/audio-condition.js'
// ── Notification-rule condition pickers (pure; shared by admin UI + viewer) ──
export {
  isAudioClassName,
  isBaseConditionKey,
  knownValues,
  NC_BASE_CONDITION_KEYS,
  type NcBaseConditionKey,
  pickerForCondition,
  pickerForRuleClasses,
  type TaxonomyGroup,
  type TaxonomyOption,
  type TaxonomyPicker,
} from './notification/condition-taxonomy.js'
// ── Notification degrade engine (pure, capability-gated) ────────────
export {
  type PreparedAction,
  type PreparedAttachment,
  type PreparedNotification,
  prepareNotification,
  type ResolvedLevel,
} from './notification/degrade-engine.js'
export { deliveryParamsDeclaredBy, resolveDeliveryParams } from './notification/delivery-params.js'
export {
  NC_READING_STALE_MS,
  type NcReadingSlices,
  readingGateOf,
  readingValueOf,
} from './notification/device-reading-gate.js'
export {
  assembleEmailMime,
  type EmailImageDropped,
  materializeEmailImages,
  type OpenEmailImage,
  type OutboundEmail,
} from './notification/email-image-bytes.js'
export {
  buildRawMime,
  EMAIL_IMAGE_MAX_COUNT,
  EMAIL_IMAGE_MAX_TOTAL_BYTES,
  EMAIL_IMAGE_SLOT,
  type EmailImagePart,
  EmailImagePartSchema,
  type EmailMimeImage,
  type RawMimeInput,
} from './notification/email-mime.js'
export {
  htmlToText,
  markdownToHtmlLite,
  markdownToText,
  type NotificationFormat as NotificationBodyFormat,
  resolveFormat,
  textToHtml,
  transcodeBody,
} from './notification/format-transcode.js'
export { groupWithinSecOf } from './notification/group-within.js'
export {
  LOCK_OPERATION_WINDOW_MS,
  type LockOperationFreshness,
  type LockOperationReading,
  readLockOperation,
} from './notification/lock-operation-read.js'
export {
  type LockPrincipalFilter,
  LockPrincipalFilterSchema,
  type LockUserMatch,
  LockUserMatchSchema,
  lockMethodMatches,
  lockOperationAgreesWithState,
  lockPrincipalOffered,
  lockUserMatches,
} from './notification/lock-principal-match.js'
export {
  imageModesForKind,
  legacyImageMode,
  NC_MEDIA_IMAGE_MODES,
  type NcMediaRuleSubject,
  ncMediaPolicyError,
  normalizeNcMediaPolicy,
  resolveNcMediaImage,
  ruleTriggerZoneIds,
  subjectHasPath,
} from './notification/media-image.js'
export {
  attachmentKindsOf,
  deliverableFields,
  fieldSupportForTargets,
  NOTIFICATION_FIELDS,
  type NotificationFieldSupport,
  type NotificationFieldTarget,
  priorityLevelsOf,
  sanitizeTargetOverride,
  targetAttachmentAllows,
} from './notification/notification-fields.js'
export {
  type NcPackageDeliverySubject,
  ncPackageDeliveryProblem,
} from './notification/package-delivery.js'
// ── Schedule windows (shared by notification rules and OSD bindings) ──
// ── Rule KIND + SECTION model (pure; shared by admin UI + viewer) ────
// Which kind of rule this is, which fields that kind actually has (each
// exclusion carrying the engine reason shown to the operator), which list
// section it lives in, and what a seeded "New <kind> rule" opens on. The admin
// UI still holds a pinned local copy — MF-singleton lag, see the module
// docblock and `docs/design/2026-08-19-viewer-notification-rule-parity.md`.
export {
  conditionExclusionReason,
  conditionVisibleForKind,
  defaultDeliveryForSection,
  droppedConditionsForKind,
  isAudioRule,
  isOccupancyRule,
  isSystemDelivery,
  isSystemRuleKind,
  kindsForDiscriminator,
  NC_AUDIO_SEED,
  NC_CAMERA_SCOPE_CAP_NAME,
  NC_OCCUPANCY_DEFAULTS,
  NC_RULE_EDITOR_COMMON_FIELD_SECTION,
  NC_RULE_EDITOR_SECTION_ORDER,
  NC_RULE_KIND_SPECS,
  NC_RULE_SECTIONS,
  NC_SYSTEM_DELIVERY,
  NC_SYSTEM_RULE_KINDS,
  type NcDroppedCondition,
  type NcKindVisibilitySubject,
  type NcRuleConditionsSubject,
  type NcRuleEditorCommonField,
  type NcRuleEditorSection,
  type NcRuleEditorSectionKey,
  type NcRuleKind,
  type NcRuleKindSpec,
  type NcRuleOwningSectionKey,
  type NcRuleSection,
  type NcRuleSectionKey,
  type NcRuleSectionSubject,
  type NcRuleSeed,
  parseRuleSection,
  ruleDeviceCompatCapNames,
  ruleDeviceCompatCapQueries,
  ruleEditorSectionsForKind,
  ruleGroupingApplies,
  ruleKindOf,
  ruleKindSpec,
  ruleMatchesSection,
  ruleSection,
  ruleSectionOf,
  ruleSeedForSection,
  systemFamilyOfKind,
  systemRuleKindOf,
} from './notification/rule-kinds.js'
export { isScheduleActive, scheduleNamesUnreadModes } from './notification/schedule.js'
export {
  NC_SERVER_PACKAGE_NAME,
  NC_UPDATE_EVENT_PACKAGE_NAMES,
  type NcInstalledPackageLike,
  type NcScopePickerItem,
  nodePickerItems,
  packagePickerItems,
} from './notification/scope-picker-items.js'
export {
  NC_SENSOR_LEVEL_KINDS,
  sensorChangedAtOf,
  sensorDwellOffered,
  sensorLevelCapOf,
  sensorLevelOf,
} from './notification/sensor-level.js'
export {
  NC_SENSOR_RAISED_FIELD_BY_KIND,
  NC_SENSOR_TRANSITION_KINDS,
  NC_SENSOR_TRANSITION_UNSUPPORTED_REASON,
  sensorRaisedOf,
  sensorTransitionOffered,
} from './notification/sensor-raised.js'
export {
  NC_SENSOR_DWELL_MEANINGS,
  NC_SENSOR_TRANSITION_MEANINGS,
  type NcSensorDwellMeaning,
  type NcSensorTransitionLocale,
  type NcSensorTransitionMeaning,
  type NcSensorTransitionPhrase,
  sensorDwellMeaning,
  sensorTransitionMeaning,
} from './notification/sensor-transition-meanings.js'
// ── Paired system events as ONE class (D906) ──
export {
  expandSystemEventClasses,
  instantKindsOf,
  isSystemEventRecoveryKind,
  NC_SYSTEM_EVENT_CLASS_SPECS,
  type NcSystemEventClassSpec,
  type NcSystemEventClassSubject,
  systemEventClassesFor,
  systemEventClassKinds,
  systemEventClassOf,
  systemEventDeliveryAsModes,
  withStoredSystemEventForm,
  withSystemEventClasses,
  withSystemEventModes,
} from './notification/system-event-classes.js'
// ── The delivery modes of a system rule (D1019) ──
export {
  type NcSystemEventDeliveryModes,
  type NcSystemEventScheduledSummary,
  systemEventDeliveryModesOf,
} from './notification/system-event-delivery-modes.js'
// ── System-event families (ONE table; hub validator + both editors, D637) ──
export {
  describeSystemEventFamilyProblem,
  isSystemEventFamily,
  NC_SYSTEM_EVENT_CONDITION_FILTER_KEYS,
  NC_SYSTEM_EVENT_FAMILIES,
  NC_SYSTEM_EVENT_FAMILY,
  NC_SYSTEM_EVENT_FAMILY_FILTERS,
  NC_SYSTEM_EVENT_KIND_GROUP_SPECS,
  type NcSystemEventConditionFilterKey,
  type NcSystemEventFamily,
  type NcSystemEventFamilyProblem,
  type NcSystemEventFamilyVerdict,
  type NcSystemEventKindGroupSpec,
  systemEventFamilyOf,
  systemEventFamilyProblems,
  systemEventKindNamesOf,
  systemEventKindsOfFamily,
} from './notification/system-event-families.js'
// ── System-event filter scoping (ONE rule; engine + every rule editor) ──
export {
  NC_SYSTEM_EVENT_FILTER_KEYS,
  type NcSystemEventFilterKey,
  systemEventFilterApplies,
  systemEventFilterAppliesToAnyKind,
} from './notification/system-event-filters.js'
// ── The scheduled STATE SUMMARY of a system rule (D647) ──
export {
  describeSystemEventDeliveryProblem,
  isScheduleOnlySystemRule,
  isSystemEventSummaryRule,
  NC_SYSTEM_EVENT_SUMMARY_FAMILIES,
  type NcSummarySendTime,
  type NcSystemEventDeliveryProblem,
  type NcSystemEventDeliverySubject,
  scheduleForSendTimes,
  sendTimesForEditor,
  sendTimesOfSchedule,
  systemEventDeliveryProblems,
  systemEventSummaryScheduleOf,
  systemEventSummarySplitOf,
  templateCarriesSummary,
} from './notification/system-event-summary.js'
// ── Notification template-variable catalog ───────────────────────────
// `NcRuleKindSchema` / `NcTemplateFamilySchema` / `NcTemplateFieldSchema` /
// `NcTemplateVarGroupSchema` / `NcTemplateVarDescriptorSchema` /
// `NcTemplateVarContextSchema` (and their inferred types) are cap-native —
// already reached through `export * from './capabilities/index.js'` above.
// Re-exporting them here too would be a duplicate export tsc refuses.
export {
  isHeldBackTemplateVar,
  isKnownTemplateVar,
  NC_TEMPLATE_HELD_BACK_SYSTEM_EVENT_KINDS,
  NC_TEMPLATE_VARS,
  servedTemplateVars,
  templateVarDeliveryApplies,
  templateVarKindApplies,
  templateVarSystemEventApplies,
  templateVarsFor,
} from './notification/template-vars.js'
export type {
  TimelapseCadencePair,
  TimelapsePreviewMode,
  TimelapseRule,
  TimelapseRuleInput,
  TimelapseRulePatch,
  TimelapseTemplate,
} from './notification/timelapse-rule.js'
// ── Timelapse rules (standalone scheduled producer — NOT a cap) ──────
export {
  assertTimelapseCadences,
  DEFAULT_TIMELAPSE_PREVIEW_TEXT,
  readTimelapseGeneratedAt,
  TIMELAPSE_DENSE_FLOOR_SEC,
  TimelapseRuleInputSchema,
  TimelapseRulePatchSchema,
  TimelapseRuleSchema,
  TimelapseTemplateSchema,
} from './notification/timelapse-rule.js'
// Auto tune (D745): one detector family for the cluster, picked from static
// hardware facts x the measured latency table x demand — see
// `pipeline/auto-tune/recommend.ts`.
export * from './pipeline/auto-tune/index.js'
// Camera sensors (D672) — see `pipeline/camera-sensors.ts`.
export {
  CAMERA_SENSORS_NOT_LOADED,
  CAMERA_SENSORS_SETTINGS_KEY,
  CAMERA_TRIGGER,
  type CameraOwnMotion,
  CameraOwnMotionSchema,
  type CameraRawLevel,
  CameraRawLevelSchema,
  type CameraSensorAttachment,
  CameraSensorAttachmentSchema,
  type CameraSensorEntry,
  CameraSensorEntrySchema,
  type CameraSensorMode,
  CameraSensorModeSchema,
  type CameraSensorRef,
  CameraSensorRefSchema,
  type CameraSensorsConfig,
  CameraSensorsConfigSchema,
  type CameraSensorsNotEnforced,
  CameraSensorsNotEnforcedSchema,
  type CameraSensorsNotForwarded,
  CameraSensorsNotForwardedSchema,
  type CameraSensorsStatus,
  CameraSensorsStatusSchema,
  cameraSensorRefKey,
  DEFAULT_CAMERA_SENSOR_MODE,
  MAX_CAMERA_SENSORS,
  type MotionTriggeredBy,
  type MotionTriggeredByReading,
  MotionTriggeredBySchema,
  readMotionTriggeredBy,
} from './pipeline/camera-sensors.js'
// A model choice has a SCOPE — see `pipeline/cluster-model-scope.ts`, and
// `scripts/check-cluster-model-scope.ts` for the guard that keeps this registry
// equal to the catalog's `modelScope: 'cluster'` declarations.
export {
  CLUSTER_MODEL_SCOPED_STEPS,
  CLUSTER_MODEL_SECTION_ID,
  CLUSTER_STEP_SETTING_FIELDS,
  type ClusterModelScopedStep,
  type ClusterStepModels,
  type ClusterStepSettingField,
  type ClusterStepSettings,
  clusterModelSettingKey,
  clusterStepSettingFieldsFor,
  clusterStepSettingKey,
  DEFAULT_CLUSTER_STEP_MODELS,
  DEFAULT_CLUSTER_STEP_SETTINGS,
  DEFAULT_MIN_LANDMARK_FACE_SIZE_PX,
  type HydratedClusterSection,
  type HydratedClusterView,
  type InvalidClusterStepModelEntry,
  interpretStoredClusterModel,
  invalidClusterStepModelEntries,
  isClusterScopedStep,
  overlayClusterStepSettings,
  pickClusterStepModels,
  pickClusterStepSettings,
  pickInvalidClusterStepModels,
  readClusterStepModels,
  readClusterStepSettings,
  resolveClusterStepModelId,
  type StepModelScope,
  type StoredClusterModelInterpretation,
} from './pipeline/cluster-model-scope.js'
// The ONE detail/CLIP crop-rectangle derivation — see `pipeline/detail-crop.ts`
// for why a second one is a defect, and `scripts/check-clip-crop-single-owner.ts`
// for the guard that keeps it single.
export {
  DEFAULT_DETAIL_CROP_CONVENTION,
  DETAIL_CROP_PADDING_FIELD,
  DETAIL_CROP_PADDING_KEY,
  DETAIL_CROP_SECTION_ID,
  DETAIL_CROP_SQUARE_KEY,
  type DetailCropConvention,
  DetailCropConventionSchema,
  type DetailCropRect,
  deriveDetailCropRect,
  FULL_IMAGE_BBOX,
  type HydratedSettingsSection,
  type HydratedSettingsView,
  pickDetailCropConvention,
  readDetailCropConvention,
} from './pipeline/detail-crop.js'
// Cluster detection defaults (D1104): the rule v1 recommender + the stored default.
export * from './pipeline/detection-defaults/index.js'
// The cadence of the automatic whole-archive face rescore (D866): written by
// `pipeline-orchestrator`, read by `pipeline-analytics` — `pipeline/face-rescore-schedule.ts`.
export {
  FACE_RESCORE_INTERVAL_FIELD,
  FACE_RESCORE_INTERVAL_KEY,
  FACE_RESCORE_INTERVAL_MIN_RUNNING,
  FACE_RESCORE_SECTION_ID,
  type FaceRescoreSettingsView,
  pickFaceRescoreIntervalMinutes,
  readFaceRescoreIntervalMinutes,
} from './pipeline/face-rescore-schedule.js'
export * from './pipeline/health-digest/schemas.js'
// Load balancing (D748): share placement of detection sessions.
export * from './pipeline/load-balancing/index.js'
// A setting stored with the model it was made for, applied only while that
// model runs (D738) — see `pipeline/model-bound-settings.ts`.
export {
  applyModelBoundSettings,
  clearModelBoundOverrides,
  clearModelBoundSetting,
  collectModelBoundKeys,
  hasModelBoundOverrides,
  type InapplicableModelBoundOverride,
  type ModelBoundSettingSource,
  type ModelBoundSettingState,
  type ModelBoundSettingsBag,
  modelBindingKey,
  resolveModelBoundSetting,
  writeModelBoundSetting,
} from './pipeline/model-bound-settings.js'
// D475's sensor-owned-motion rule, one copy for the runner and the orchestrator (D696).
export { cameraOwnsMotionViaSensor } from './pipeline/motion-ownership.js'
// The cluster-wide native-frame LEASE knobs (TTL / RAM budget / demand window).
// Written by `pipeline-orchestrator`, read by the pipeline-runner's decode
// worker — see `pipeline/native-lease.ts` for why they are defined here.
export {
  DEFAULT_NATIVE_LEASE_SETTINGS,
  NATIVE_LEASE_ACTIVITY_FIELD,
  NATIVE_LEASE_ACTIVITY_KEY,
  NATIVE_LEASE_ADMISSION_FIELD,
  NATIVE_LEASE_ADMISSION_KEY,
  NATIVE_LEASE_BUDGET_FIELD,
  NATIVE_LEASE_BUDGET_KEY,
  NATIVE_LEASE_HOLD_FIELD,
  NATIVE_LEASE_HOLD_KEY,
  NATIVE_LEASE_SCENE_BUDGET_FIELD,
  NATIVE_LEASE_SCENE_BUDGET_KEY,
  NATIVE_LEASE_SECTION_ID,
  NATIVE_LEASE_TILE_BUDGET_FIELD,
  NATIVE_LEASE_TILE_BUDGET_KEY,
  type NativeLeaseAdmission,
  NativeLeaseAdmissionSchema,
  type NativeLeaseKnob,
  type NativeLeaseNumberKnob,
  type NativeLeaseSettings,
  type NativeLeaseSettingsOverride,
  NativeLeaseSettingsSchema,
  pickNativeLeaseOverride,
  readNativeLeaseOverride,
} from './pipeline/native-lease.js'
// Node benchmark (D791): one node at a time, owned by the orchestrator.
export * from './pipeline/node-benchmark/index.js'
// A camera's RAW onboard motion push (D673) — see `pipeline/provider-motion.ts`.
export {
  type ProviderMotionData,
  ProviderMotionDataSchema,
  providerMotionEvent,
} from './pipeline/provider-motion.js'
// Model ids deleted from a step's catalog, and the stored-pin reset's one
// question about them (D725) — see `pipeline/removed-model-ids.ts`.
export { isRemovedModelId, REMOVED_MODEL_IDS } from './pipeline/removed-model-ids.js'
// The ONE face-scoped crop of a root-supplied face (D731).
export {
  deriveRootFaceRefineRect,
  ROOT_FACE_REFINE_INPUT_PX,
  ROOT_FACE_REFINE_SCALE,
} from './pipeline/root-face-crop.js'
export * from './pipeline/second-pass/index.js'
// The ONE "can this format run this step" rule (D657) — see
// `pipeline/step-format-runnable.ts`.
export {
  type FormatRunnableModel,
  stepModelBuildIsLastResort,
  stepModelRunsOnFormat,
} from './pipeline/step-format-runnable.js'
// A step's settings layers (node ⊕ camera ⊕ accelerator) and the field-level
// edits on them (D754) — see `pipeline/step-settings-layers.ts`.
export {
  diffStepSettings,
  effectiveStepSettings,
  fieldsPinnedAtValueBelow,
  fieldUnitKeys,
  mergeSettingsBags,
  type StepSettingSource,
  type StepSettingsBag,
  type StepSettingsLayers,
  settingsBelow,
  settingValuesEqual,
  stepSettingSource,
  withFieldFrom,
  withoutField,
} from './pipeline/step-settings-layers.js'
export * from './remote/flipper-ir-draft.js'
export * from './remote/ir-library-coverage.js'
export * from './remote/remote-builtin-components.js'
export * from './remote/remote-components.js'
export * from './remote/remote-config.js'
export * from './remote/remote-layout-ops.js'
export * from './remote/remote-media-features.js'
export * from './remote/remote-role-vocabulary.js'
export * from './remote/remote-roles.js'
export * from './remote/remote-sources.js'
export * from './remote/smartir-draft.js'
export * from './running-state/defaults.js'
export * from './running-state/from-operation.js'
export * from './running-state/proposal-schema.js'
export * from './running-state/propose-threshold.js'
export {
  ACCESS_ROLES,
  type AccessRoleAssignment,
  type AccessRoleId,
  type AccessRoleSpec,
  buildRoleScopes,
  detectAccessRole,
  roleSpec,
} from './schemas/access-roles.js'
export {
  type ApiCallable,
  ApiCallableSchema,
  type ApiCatalogEntry,
  ApiCatalogEntrySchema,
  type ApiCatalogInputSchemaOutput,
  ApiCatalogInputSchemaOutputSchema,
  type ApiCatalogListOutput,
  ApiCatalogListOutputSchema,
  type ApiCatalogMethod,
  ApiCatalogMethodSchema,
  type ApiCatalogScope,
  ApiCatalogScopeSchema,
  type ApiProcedureKind,
  ApiProcedureKindSchema,
  type ApiProcedureTier,
  ApiProcedureTierSchema,
  type JsonSchemaDocument,
  JsonSchemaDocumentSchema,
} from './schemas/api-catalog.js'
// Persisted record schemas (Zod-first — source of truth for persisted types)
export {
  type CapScope,
  CapScopeSchema,
  type DeviceSelector,
  DeviceSelectorSchema,
  type DeviceTokenScope,
  type MethodAccess,
  MethodAccessSchema,
  type ScopedToken,
  ScopedTokenSchema,
  type TokenScope,
  TokenScopeSchema,
  type UserRecord,
  UserRecordSchema,
  type UserScope,
  UserScopeSchema,
} from './schemas/auth-records.js'
export {
  type DeviceMetaLike,
  type DeviceReachSummary,
  deviceSelectorMatches,
  type EffectiveScope,
  grantItemsOf,
  grantRowsOf,
  normalizeTokenScopes,
  resolveViewableDeviceIds,
  type ScopeGrantSummary,
  scopeInherits,
  summarizeEffectiveScope,
} from './schemas/device-selector.js'
export {
  PREFERENCES_MAX_DEVICE_ID_LENGTH,
  PREFERENCES_MAX_NAMESPACES,
  PREFERENCES_MAX_VALUE_BYTES,
  PREFERENCES_NAMESPACE_PATTERN,
  PreferenceDeviceIdSchema,
  type PreferenceNamespace,
  PreferenceNamespaceSchema,
  type PreferenceRow,
  PreferenceRowSchema,
  type PreferencesChangedSinceInput,
  PreferencesChangedSinceInputSchema,
  type PreferencesChangedSinceOutput,
  PreferencesChangedSinceOutputSchema,
  type PreferencesDeleteInput,
  PreferencesDeleteInputSchema,
  type PreferencesDeleteOutput,
  PreferencesDeleteOutputSchema,
  type PreferencesGetInput,
  PreferencesGetInputSchema,
  type PreferencesGetOutput,
  PreferencesGetOutputSchema,
  type PreferencesPutInput,
  PreferencesPutInputSchema,
  type PreferencesPutOutput,
  PreferencesPutOutputSchema,
  type PreferenceValue,
  PreferenceValueSchema,
} from './schemas/user-preferences.js'
export * from './template/automation-template.js'
export * from './template/builtin-automation-templates.js'
export * from './template/linked-trigger.js'
export * from './template/template-kinds.js'
export type {
  CameraDetectionCapabilities,
  CameraMotionConfig,
  CameraNativeDetectionConfig,
} from './types/camera-detection.js'
export { DEVICE_TYPE_INFO, type DeviceTypeInfo } from './types/device-type.js'
// Unit conversion table (pure) — shared by the render path + expression engine.
export * from './units/index.js'
export { BOOT_RECOVERY_BACKOFF_MS } from './util/boot-recovery-backoff.js'
export { bestLocationMatch, locationSimilarity } from './util/location-match.js'
export { bareAddonId, isSameAddonId } from './utils/addon-id.js'
export {
  type BackgroundRunContext,
  BackgroundRunRegistry,
  type BackgroundRunRegistryOptions,
  type BackgroundRunState,
  type BackgroundRunStatus,
} from './utils/background-run-registry.js'
export { cosineSimilarity } from './utils/cosine-similarity.js'
export { ElementConfigStore } from './utils/element-config-store.js'
export { errMsg } from './utils/err-msg.js'
export { hfModelUrl } from './utils/hf-url.js'
export type { PrefilledIntegrationNameInput } from './utils/integration-names.js'
export {
  defaultIntegrationName,
  gatewayDeviceName,
  mqttBrokerIntegrationName,
  prefilledIntegrationName,
} from './utils/integration-names.js'
// Utils
export {
  asBoolean,
  asJsonArray,
  asJsonObject,
  asNumber,
  asString,
  parseJsonArray,
  parseJsonObject,
  parseJsonUnknown,
} from './utils/json-safe.js'
export { maskUrlCredentials } from './utils/mask-url.js'
export {
  isOauthLandingReason,
  OAUTH_LANDING_PATH,
  OAUTH_LANDING_REASONS,
  type OauthLandingOutcome,
  type OauthLandingReason,
  oauthLandingUrl,
  parseOauthLandingFragment,
} from './utils/oauth-landing.js'
export {
  collectOwnerIntegrationIds,
  ORPHAN_SWEEP_MIN_INTERVAL_MS,
  OrphanIntegrationSweep,
  type OrphanIntegrationSweepOptions,
  type OrphanSweepInput,
  type OrphanSweepResult,
  type OwnerIdsInput,
} from './utils/orphan-integration-sweep.js'
export {
  commitWatchdogRestart,
  DEFAULT_POOL_MEMORY_POLICY,
  evaluatePoolMemory,
  initialPoolMemoryState,
  type PoolMemoryAction,
  type PoolMemoryPolicy,
  type PoolMemoryState,
  type PoolMemoryTelemetry,
  type PoolMemoryVerdict,
  PoolMemoryWatchdog,
  type PoolMemoryWatchdogOptions,
  type ProcMemory,
  parseProcStatus,
  pickRestartCandidate,
  poolMemoryThreshold,
  type RestartCandidate,
  resetPoolBaseline,
  resolvePoolMemoryPolicy,
} from './utils/pool-memory-watchdog.js'
export { cellsToRects, type NormRect, rectsToCells } from './utils/privacy-grid-raster.js'
export { RingBuffer } from './utils/ring-buffer.js'
export type { InferenceStepResult } from './utils/run-inference-step.js'
export { runInferenceStep } from './utils/run-inference-step.js'
export type { PipelineRuntime } from './utils/runtime-mapping.js'
export {
  DEVICE_BACKEND_TO_FORMAT,
  deviceBackendToFormat,
  formatForRuntime,
  PYTHON_SCRIPT,
  pythonScriptForBackend,
  RUNTIME_TO_FORMAT,
  requiresPython,
} from './utils/runtime-mapping.js'
export { sleep, sleepCancellable } from './utils/sleep.js'
export {
  decodeVectorBase64,
  encodeVectorBase64,
  vectorDimFromBase64,
} from './utils/vector-codec.js'
export { evaluateZoneRules, type ZoneRuleEvalResult } from './utils/zone-rule-eval.js'
export {
  type LoginProxyAttemptSpec,
  type LoginProxyResponseView,
  type LoginProxyRoute,
  type LoginProxyScheme,
  type LoginProxyUpstream,
  type LoginProxyVerdict,
  rewriteBody as rewriteLoginProxyBody,
  rewriteLocation as rewriteLoginProxyLocation,
  rewriteReferer as rewriteLoginProxyReferer,
  rewriteSetCookie as rewriteLoginProxySetCookie,
  VENDOR_LOGIN_PROXY_PREFIX,
  VendorLoginProxy,
  type VendorLoginProxyOptions,
} from './vendor-login-proxy/index.js'
export * from './watch-live/watch-live-protocol.js'
export * from './watch-live/watch-talk-protocol.js'
// `canonicalHash` is intentionally NOT exported here — it imports
// `node:crypto`, which Vite externalises in browser bundles and crashes
// at runtime when an admin-UI module transitively pulls it in. Server-
// side consumers (Alexa/HAP export adapters) import it from
// `@dominevo/types/node` instead.

// Client-side helpers
export { bindAddonActions } from './helpers/bind-addon-actions.js'
export {
  isUsableTimeZone,
  type ProcessTimeZoneProbe,
  processTimeZoneOr,
  usableProcessTimeZone,
} from './helpers/process-time-zone.js'
export type {
  ComputeInventory,
  ComputeUnit,
  ComputeUnitBus,
  ComputeUnitKind,
  ComputeVendor,
  HostMemory,
} from './inference/compute-inventory.js'
export {
  computeInventorySchema,
  computeUnitSchema,
  coralInfoFromUnits,
  hardwareInfoFromInventory,
  integratedGpuOfUnits,
  npuOfUnits,
} from './inference/compute-inventory.js'
export type { CoralUnitAddress } from './inference/coral-units.js'
export { coralUsableUnits, edgetpuDelegateDevice } from './inference/coral-units.js'
export type {
  DeviceOption,
  InferenceDeviceDescriptor,
  NvidiaProbe,
  RuntimeId,
} from './inference/runtime-capabilities.js'
// Inference — hardware-driven runtime capability rules (SSOT)
export {
  defaultDeviceFor,
  describeNvidia,
  enumerateInferenceDevices,
  enumerateInferenceDevicesWithPins,
  modelFormatForRuntime,
  runtimeDevices,
  scoreRuntimes,
  supportedRuntimes,
} from './inference/runtime-capabilities.js'

// Node-only infrastructure utilities are exposed on the
// `@dominevo/types/node` sub-entry, NOT here. Keeping `node:fs` / `node:path`
// imports out of the root entry is what lets the browser-side widget
// bundlers (Vite + rollup) consume `@dominevo/types` without choking on
// `__vite-browser-external` placeholders.

export type { InstanceUser, InstanceUserFinder, ListedFieldRow } from './addon/instance-in-use.js'
export {
  assertInstanceUnused,
  fieldUserFinder,
  guardInstanceDelete,
  InstanceInUseError,
} from './addon/instance-in-use.js'
export type {
  KindLink,
  LinkedInstancesSpec,
  LinkKindSpec,
  LinkLabels,
  LinkTarget,
} from './addon/instance-link.js'
export {
  buildLinkedInstances,
  declareLinkKind,
  linkedId,
  linkedIdOf,
  linkField,
  linkFieldDescriptor,
  linksOfKind,
  linkUserFinder,
  optionalLinkField,
} from './addon/instance-link.js'
export type { ListedFieldRow } from './addon/instance-in-use.js'
export * from './migrations/api/migration-api.v1.js'
export * from './migrations/api/migration-api.v1.schema.js'
export * from './migrations/api/migration-api-ports.js'
export { normalizeSearchText, searchRank, type SearchRankFields } from './search/search-match.js'
// The command hold (D1061): commanded values shown at once, provider overrides.
export {
  DEFAULT_COMMAND_HOLD_MS,
  MAX_COMMAND_HOLD_MS,
  resolveCommandHold,
} from './device/command-hold.js'
export { ONE_SHOT_HOLD_MS } from './device/cap-vocabulary/hold-limits.js'
// Server-driven state refresh (D1062): the core owns WHEN, the provider HOW.
export {
  COMMAND_BURST_OFFSETS_MS,
  COMMAND_BURST_STEP_MS,
  COMMAND_BURST_TAIL_MS,
  commandBurstOffsets,
  effectiveRefreshIntervalMs,
  MIN_STATE_REFRESH_INTERVAL_MS,
  PUSH_CONFIRM_WINDOW_MS,
  type StateRefreshPolicy,
  StateRefreshPolicySchema,
  type StateRefreshPush,
  StateRefreshPushSchema,
  type StateRefreshReason,
  StateRefreshReasonSchema,
} from './device/state-refresh.js'
export type {
  CommandHoldOption,
  CommandHoldOptions,
  NativeCapOptions,
  ResolvedCommandHold,
} from './device/command-hold.js'
export {
  clampToCaps,
  decideMember,
  escalationNeeded,
  GroupImageCropSchema,
  GroupImageSchema,
  GroupLookSchema,
  GroupMemberSchema,
  GroupMemberWhenSchema,
  groupFaceOf,
  groupMembersOf,
  NOTIFIER_GROUP_ADDON_ID,
  NOTIFIER_GROUP_KIND,
  NOTIFICATION_META_CLASS_NAME,
  NOTIFICATION_META_DELIVERY_ID,
  NOTIFICATION_META_EVENT_KIND,
  NOTIFICATION_META_GROUP_ID,
  NOTIFICATION_META_RULE_ID,
  NotificationEventKindSchema,
  renderMemberTemplate,
  shapeForMember,
} from './notification/notifier-group.js'
export type {
  GroupImage,
  GroupImageCrop,
  GroupLook,
  GroupMember,
  GroupMembersRead,
  GroupMemberWhen,
  MemberDecision,
  MemberDecisionInput,
  NotificationEventKind,
} from './notification/notifier-group.js'

export { TREESHAKE_CANARY_LITERAL, TreeshakeCanarySchema } from './treeshake-canary.js'

export {
  WOL_PORT_DEFAULT,
  WOL_REPEAT_DEFAULT,
  WOL_REPEAT_GAP_MS,
  buildMagicPacket,
  directedBroadcastOf,
  parseMacAddress,
} from './network/wake-on-lan.js'
export type {
  OnForAction,
  OnForDeps,
  OnForHold,
  OnForOutcome,
  OnForSpec,
  OnForTimers,
} from './automation/index.js'
export {
  ON_FOR_HOLDS_MAX,
  ON_FOR_MAX_SECONDS,
  OnForHoldSchema,
  OnForHolds,
  OnForHoldsSchema,
  OnForSpecSchema,
  onForActionOf,
} from './automation/index.js'
export type {
  CustomizeDiscriminant,
  CustomizeGapPhase,
  CustomizeImplTypes,
  CustomizeKind,
  CustomizeKindSpec,
  CustomizeLinkedSideSpec,
  CustomizeOwnerSpec,
  CustomizePiece,
  CustomizeRegistry,
  CustomizeStampSpec,
  CustomizeStorageShape,
  CustomizeStorageSpec,
  DeclaredGap,
  DeclaredReason,
  ImplComponent,
  ImplConfirm,
  ImplControl,
  NotNeeded,
  NotTogglable,
  Piece,
  PieceGap,
  PiecePresent,
} from './capabilities/customize-kinds.js'
export {
  CUSTOMIZE_KINDS,
  CUSTOMIZE_PIECES,
  gapsOf as customizeGapsOf,
  implsOf as customizeImplsOf,
  reasonsOf as customizeReasonsOf,
} from './capabilities/customize-kinds.js'
export {
  type CompositionUsage,
  type CompositionUsageKind,
  compositionUsages,
  type UsageEntry,
  type UsageSection,
  withoutUsage,
} from './composition/used-by.js'
export type {
  DesktopAuthSessionResult,
  DesktopBrowseHubsResult,
  DesktopForgetCertificateResult,
  DesktopHubSuggestion,
  DesktopInstallUpdateResult,
  DesktopPrepareHubResult,
  DesktopUpdateStatus,
  DesktopViewerBridge,
  ViewerBridgeKey,
} from './desktop/viewer-bridge.js'
export {
  DESKTOP_BRIDGE_API,
  VIEWER_BRIDGE_GLOBAL,
  VIEWER_BRIDGE_KEYS,
  VIEWER_IPC,
} from './desktop/viewer-bridge.js'
export { ONE_SHOT_HOLD_MS } from './device/cap-vocabulary/hold-limits.js'
export type {
  CommandHoldOption,
  CommandHoldOptions,
  NativeCapOptions,
  ResolvedCommandHold,
} from './device/command-hold.js'
// The command hold (D1061): commanded values shown at once, provider overrides.
export {
  DEFAULT_COMMAND_HOLD_MS,
  MAX_COMMAND_HOLD_MS,
  resolveCommandHold,
} from './device/command-hold.js'
export {
  armRemovalReconcile,
  REMOVAL_RECONCILE_INTERVAL_MS,
  type RemovalReconcileOptions,
  type RemovalReconcileOutcome,
  reconcileRemovedDevices,
  type TombstoneSource,
} from './device/device-removal-reconcile.js'
export type { SiteZone } from './device/site-zone.js'
export { SiteZoneSchema, siteZoneKey } from './device/site-zone.js'
// Server-driven state refresh (D1062): the core owns WHEN, the provider HOW.
export {
  COMMAND_BURST_OFFSETS_MS,
  COMMAND_BURST_STEP_MS,
  COMMAND_BURST_TAIL_MS,
  commandBurstOffsets,
  effectiveRefreshIntervalMs,
  MIN_STATE_REFRESH_INTERVAL_MS,
  PUSH_CONFIRM_WINDOW_MS,
  type StateRefreshPolicy,
  StateRefreshPolicySchema,
  type StateRefreshPush,
  StateRefreshPushSchema,
  type StateRefreshReason,
  StateRefreshReasonSchema,
} from './device/state-refresh.js'
export {
  SWITCH_RUN_DEFAULT_LIMIT,
  SWITCH_RUN_HEATER_LIMIT,
  SWITCH_RUN_PET_FOUNTAIN_LIMIT,
  SWITCH_RUN_SIREN_LIMIT,
  type SwitchRunLimit,
  switchRunLimitOf,
} from './device/switch-run-limits.js'
export * from './entities/area-tree.js'
export * from './entities/entities.js'
// D1089 - rooms, tags and zones are records with an id.
export * from './entities/entity-id.js'
export type {
  AvailableDevice,
  AvailableDevices,
  DispatchDevice,
  HardwareSlots,
  HostFacts,
  InstalledComponents,
  SlotDevice,
  SlotHost,
  SlotNvidia,
} from './inference/available-devices.js'
export {
  availableDevices,
  findUnit,
  hardwareInfoOfSlots,
  hasUnit,
  hostFactsOfHardware,
  hostFactsOfSlots,
  nvidiaUsable,
  unitsOfSlots,
} from './inference/available-devices.js'
// IR / RF codecs: pulse-train schemas, Pronto, SmartIR import
export * from './ir/index.js'
export * from './migrations/api/migration-api.v1.js'
export * from './migrations/api/migration-api.v1.schema.js'
export * from './migrations/api/migration-api-ports.js'
export {
  buildMagicPacket,
  directedBroadcastOf,
  parseMacAddress,
  WOL_PORT_DEFAULT,
  WOL_REPEAT_DEFAULT,
  WOL_REPEAT_GAP_MS,
} from './network/wake-on-lan.js'
export type {
  GroupLook,
  GroupMember,
  GroupMembersRead,
  GroupMemberWhen,
  MemberDecision,
  MemberDecisionInput,
  NotificationEventKind,
} from './notification/notifier-group.js'
export {
  clampToCaps,
  decideMember,
  escalationNeeded,
  GroupLookSchema,
  GroupMemberSchema,
  GroupMemberWhenSchema,
  groupFaceOf,
  groupMembersOf,
  NOTIFICATION_META_CLASS_NAME,
  NOTIFICATION_META_DELIVERY_ID,
  NOTIFICATION_META_EVENT_KIND,
  NOTIFICATION_META_GROUP_ID,
  NOTIFICATION_META_RULE_ID,
  NOTIFIER_GROUP_ADDON_ID,
  NOTIFIER_GROUP_KIND,
  NotificationEventKindSchema,
  renderMemberTemplate,
  shapeForMember,
} from './notification/notifier-group.js'
export { normalizeSearchText, type SearchRankFields, searchRank } from './search/search-match.js'
export { STALE_STAMP_CODE, StaleStampError } from './stale-stamp.js'
export {
  resolveServerLanguage,
  SERVER_LANGUAGE_FIELD,
  SERVER_LANGUAGE_SETTING_KEY,
} from './system/server-language.js'
export type { ServerNameInfo } from './system/server-name.js'
export {
  resolveServerName,
  SERVER_NAME_MAX_LENGTH,
  SERVER_NAME_SETTING_KEY,
  ServerNameInfoSchema,
  ServerNameSchema,
  shortHostname,
} from './system/server-name.js'
export * from './time/index.js'
export { TREESHAKE_CANARY_LITERAL, TreeshakeCanarySchema } from './treeshake-canary.js'
