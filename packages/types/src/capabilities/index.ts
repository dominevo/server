/**
 * Capability definitions — Zod-schema-first, single source of truth.
 *
 * Each capability has its own .cap.ts file. Shared schemas live in schemas/.
 * TypeScript interfaces are inferred via z.infer<> — zero duplication.
 */

// ── Pipeline capability roster ──────────────────────────────────────
//
// Canonical names of the capabilities considered "pipeline-owning":
// anything under this list is an addon whose `getConfigSchema()` is
// rendered on the Pipeline Defaults / per-device Detection tab, and
// whose per-device settings changes trigger an `OrchestrationSettingsUpdated`
// event so the orchestrator can restart detection.
//
// Consumers (backend + admin-ui) import this list instead of hardcoding
// addon ids. Any new addon that declares one of these caps automatically
// participates in the pipeline surface without code changes.

/** Caps that show up in the canonical flow strip (decode → motion → detect → audio → analyze → notify). */
export const PIPELINE_FLOW_CAPABILITY_NAMES: readonly string[] = [
  'decoder',
  'motion-detection',
  'pipeline-executor',
  'audio-analyzer',
  'pipeline-analytics',
  'notification-output',
]

/**
 * Superset that also includes the control-plane capabilities (orchestrator
 * + runner). Used to enumerate addons whose settings belong to the pipeline
 * page — not just flow providers.
 */
export const PIPELINE_OWNER_CAPABILITY_NAMES: readonly string[] = [
  ...PIPELINE_FLOW_CAPABILITY_NAMES,
  'pipeline-orchestrator',
  'pipeline-runner',
]

export { addonCatalogHref } from './addon-catalog-href.js'
export type { IAddonPagesAggregatorProvider } from './addon-pages.cap.js'
export { AddonPageInfoSchema, addonPagesCapability } from './addon-pages.cap.js'
export type { IAddonPagesSourceProvider } from './addon-pages-source.cap.js'
export { AddonPageDeclarationSchema, addonPagesSourceCapability } from './addon-pages-source.cap.js'
export { addonRoutesCapability } from './addon-routes.cap.js'
// ── Addon Settings ──────────────────────────────────────────────────
export {
  addonSettingsCapability,
  type AppSettings,
  type AppSettingsPart,
  AppSettingsPartSchema,
  AppSettingsSchema,
  type AppSettingsUnavailableReason,
  type PersonSettingsWrite,
  PersonSettingsWriteSchema,
  ConfigSectionWithValuesSchema,
  ConfigTabDeclarationSchema,
  type IAddonSettingsProvider,
  type SettingsIndex,
  type SettingsIndexEntry,
  SettingsIndexEntrySchema,
  type SettingsIndexError,
  SettingsIndexErrorSchema,
  SettingsIndexSchema,
  SettingsPatchSchema,
  SettingsSchemaWithValuesSchema,
  SettingsUpdateResultSchema,
} from './addon-settings.cap.js'
export type {
  DashboardCatalog,
  DashboardCatalogAddon,
  DashboardCatalogAddonState,
  DashboardCatalogWidget,
  EnrichedWidgetMetadata,
  IAddonWidgetsAggregatorProvider,
} from './addon-widgets.cap.js'
export {
  addonWidgetsCapability,
  DashboardCatalogSchema,
  EnrichedWidgetMetadataSchema,
} from './addon-widgets.cap.js'
export type { IAddonWidgetsSourceProvider, WidgetMetadata } from './addon-widgets-source.cap.js'
export {
  addonWidgetsSourceCapability,
  WidgetHostEnum,
  WidgetMetadataSchema,
  WidgetRemoteSchema,
  WidgetSizeEnum,
} from './addon-widgets-source.cap.js'
export type { IAdminUiProvider } from './admin-ui.cap.js'
export { adminUiCapability } from './admin-ui.cap.js'
export {
  AI_ENGINE_IDS,
  type AiAccelerator,
  AiAcceleratorSchema,
  type AiBuildFit,
  AiBuildFitSchema,
  type AiBuildSpeed,
  AiBuildSpeedSchema,
  type AiEngineId,
  AiEngineIdSchema,
  type AiFitReason,
  AiFitReasonSchema,
  type AiFitUnknown,
  AiFitUnknownSchema,
  type AiModelCatalog,
  AiModelCatalogSchema,
  type AiModelPreparation,
  AiModelPreparationSchema,
  type AiNodeBuild,
  AiNodeBuildSchema,
  type AiNodeFacts,
  AiNodeFactsSchema,
  type AiNodeModelEntry,
  AiNodeModelEntrySchema,
  type AiPreparationFailure,
  AiPreparationFailureSchema,
  type LlmDownloadProgress,
  LlmDownloadProgressSchema,
  type ManagedModel,
  type ManagedModelBuild,
  ManagedModelBuildSchema,
  type ManagedModelFile,
  ManagedModelFileSchema,
  ManagedModelSchema,
} from './ai-engine-model.js'
export {
  type AiEngineRuntimeAppleCompleteInput,
  AiEngineRuntimeAppleCompleteInputSchema,
  type AiEngineRuntimeCancelInput,
  AiEngineRuntimeCancelInputSchema,
  type AiEngineRuntimeCompleteInput,
  AiEngineRuntimeCompleteInputSchema,
  type AiEngineRuntimeDiskUsage,
  AiEngineRuntimeDiskUsageSchema,
  type AiEngineRuntimeStatus,
  AiEngineRuntimeStatusSchema,
  type AppleFmAvailability,
  AppleFmAvailabilitySchema,
  type AppleFmUnavailableReason,
  AppleFmUnavailableReasonSchema,
  aiEngineRuntimeCapability,
  type IAiEngineRuntimeProvider,
  type LlmNodeModel,
  LlmNodeModelSchema,
  type ManagedModelExtraFile,
  ManagedModelExtraFileSchema,
  type ManagedModelRef,
  ManagedModelRefSchema,
  type ManagedRuntimeConfig,
  ManagedRuntimeConfigSchema,
} from './ai-engine-runtime.cap.js'
export {
  type AiEngineRuntimeNode,
  AiEngineRuntimeNodeSchema,
  type AiModelDeleteResult,
  AiModelDeleteResultSchema,
  type AiModelUser,
  AiModelUserSchema,
  aiEnginesCapability,
  type HfModelResolution,
  HfModelResolutionSchema,
  type IAiEnginesProvider,
} from './ai-engines.cap.js'
export type { Alert, AlertSeverity, AlertStatus } from './alerts.cap.js'
// ── Alerts ──────────────────────────────────────────────────────────
export {
  AlertSchema,
  AlertSeveritySchema,
  AlertSourceSchema,
  AlertStatusSchema,
  alertsCapability,
} from './alerts.cap.js'
export type {
  AppRule,
  AppRuleChangeResult,
  AppRuleKnownTarget,
  AppRuleList,
  AppRuleRefusalCode,
  AppRuleSource,
  AppRuleSourceStatus,
  AppRuleSources,
  AppRuleTargetOption,
  AppRuleTargets,
  IAppRulesProvider,
  SaveAppRuleInput,
} from './app-rules.cap.js'
export {
  APP_RULE_REFUSAL_CODES,
  AppRuleChangeResultSchema,
  AppRuleKnownTargetSchema,
  AppRuleListSchema,
  AppRuleSchema,
  AppRuleSourceSchema,
  AppRuleSourceStatusSchema,
  AppRuleSourcesSchema,
  AppRuleTargetOptionSchema,
  AppRuleTargetsSchema,
  appRulesCapability,
  SaveAppRuleInputSchema,
} from './app-rules.cap.js'
export type {
  AppBetaBuild,
  AppBuildSignature,
  AppDeclaration,
  AppEntry,
  AppIcon,
  AppKeyHandover,
  AppLabel,
  AppNavItem,
  AppNavSection,
  AppPluginEntry,
  AppReach,
  AppRole,
  IAppSourceProvider,
} from './app-source.cap.js'
export {
  AppBetaBuildSchema,
  AppBuildSignatureSchema,
  AppDeclarationSchema,
  AppEntrySchema,
  AppIconSchema,
  AppKeyHandoverSchema,
  AppLabelSchema,
  AppNavItemSchema,
  AppNavSectionSchema,
  AppReachSchema,
  AppRoleSchema,
  appSourceCapability,
} from './app-source.cap.js'
export type {
  AppAssetDigest,
  AppAuthor,
  AppAuthorKeyChange,
  AppAuthorKeyHow,
  AppAuthorKeyRecord,
  AppInfo,
  AppNavBadge,
  IAppsAggregatorProvider,
} from './apps.cap.js'
export {
  AppAssetDigestSchema,
  AppAuthorKeyChangeSchema,
  AppAuthorKeyHowSchema,
  AppAuthorKeyRecordSchema,
  AppAuthorSchema,
  AppInfoSchema,
  AppNavBadgeSchema,
  appsCapability,
} from './apps.cap.js'
export { audioAnalysisCapability, type IAudioAnalysisProvider } from './audio-analysis.cap.js'
export type {
  AudioAnalyzerGlobalConfig,
  AudioBackendChoice,
  IAudioAnalyzerProvider,
} from './audio-analyzer.cap.js'
export {
  AUDIO_BACKEND_CHOICES,
  AudioAnalysisResultSchema,
  AudioAnalysisSettingsSchema,
  AudioAttachDeviceInputSchema,
  AudioAttachDeviceResultSchema,
  AudioClassificationResultSchema,
  AudioDetachDeviceResultSchema,
  audioAnalyzerCapability,
  DEFAULT_AUDIO_ANALYZER_CONFIG,
} from './audio-analyzer.cap.js'
export {
  AudioCodecInfoSchema,
  AudioDecodeSessionConfigSchema,
  AudioEncodedChunkSchema,
  AudioEncodeSessionConfigSchema,
  AudioPcmChunkSchema,
  audioCodecCapability,
  type IAudioCodecCapProvider,
  PcmSampleFormatSchema,
} from './audio-codec.cap.js'
export type {
  AuditListInput,
  AuditListResult,
  AuditUnanswered,
  IAuditProvider,
} from './audit.cap.js'
export {
  AuditListInputSchema,
  AuditListResultSchema,
  AuditUnansweredSchema,
  auditCapability,
} from './audit.cap.js'
export type {
  AuditCursor,
  AuditFilter,
  AuditOutcome,
  AuditRow,
  AuditSourcePage,
  AuditSourceQuery,
  AuditSubject,
  IAuditSourceProvider,
} from './audit-source.cap.js'
export {
  AUDIT_MAX_LIMIT,
  AUDIT_OUTCOMES,
  AUDIT_SYSTEM_ACTOR,
  AuditCursorSchema,
  AuditFilterSchema,
  AuditOutcomeSchema,
  AuditRowSchema,
  AuditSourcePageSchema,
  AuditSourceQuerySchema,
  AuditSubjectSchema,
  auditSourceCapability,
  compareAuditRows,
  isAfterAuditCursor,
  matchesAuditFilter,
  pageAuditRows,
} from './audit-source.cap.js'
export { AuthResultSchema, authProviderCapability } from './auth-provider.cap.js'
export {
  ArchiveEntrySchema,
  ArchiveManifestSchema,
  type BackupArchiveEncryption,
  BackupArchiveEncryptionSchema,
  BackupDestinationInfoSchema,
  type BackupEncryptionStatus,
  BackupEncryptionStatusSchema,
  BackupEntrySchema,
  type BackupRun,
  type BackupRunPhase,
  BackupRunPhaseSchema,
  BackupRunSchema,
  type BackupRunState,
  BackupRunStateSchema,
  type BackupTriggerResult,
  BackupTriggerResultSchema,
  backupCapability,
  type IBackupProvider,
  LocationStatSchema,
} from './backup.cap.js'
export type {
  BoardKeyBoard,
  BoardKeyFailureReason,
  BoardKeyListResult,
  BoardKeyResult,
  BoardKeySource,
  IBoardKeySourceProvider,
} from './board-key-source.cap.js'
export { BoardKeyFailureReasonSchema, boardKeySourceCapability } from './board-key-source.cap.js'
// The `broker` cap: the pub/sub bus of a connection. Creating, listing and testing a broker is
// `integration-instances` (D1013).
export {
  BrokerGetStateInputSchema,
  BrokerPublishInputSchema,
  BrokerRegistryStatusSchema,
  type BrokerStatus as UnifiedBrokerStatus,
  BrokerStatusEnum,
  BrokerSubscribeInputSchema,
  BrokerSubscribeResultSchema,
  BrokerUnsubscribeInputSchema,
  brokerCapability,
  type IBrokerProvider,
} from './broker.cap.js'
export { CALLER_STAMPED_CAPABILITIES, isStampedAs, withoutCallerStamp } from './caller-stamp.js'
export type {
  CameraControl,
  CameraControlActionEntry,
  CameraControlDeviceEntry,
  CameraControlEntry,
  CameraControlFamily,
  CameraControlKind,
  CameraControlNotification,
  CameraControlRefusal,
  CameraControlState,
  CameraControlsHasLinkedResult,
  CameraControlsListForResult,
  CameraControlsListResult,
  CameraControlsRunResult,
  CameraControlTarget,
  ICameraControlsProvider,
} from './camera-controls.cap.js'
export {
  CameraControlEntrySchema,
  CameraControlFamilySchema,
  CameraControlNotificationSchema,
  CameraControlRefusalSchema,
  CameraControlsHasLinkedResultSchema,
  CameraControlsListForResultSchema,
  CameraControlsListResultSchema,
  CameraControlsRunResultSchema,
  CameraControlTargetSchema,
  cameraControlsCapability,
} from './camera-controls.cap.js'
export {
  cameraPipelineConfigCapability,
  type ICameraPipelineConfigProvider,
} from './camera-pipeline-config.cap.js'
export {
  cameraStreamsCapability,
  type ICameraStreamsProvider,
  type PickedCamStream,
  PickedCamStreamSchema,
  type PickStreamPreferences,
  PickStreamPreferencesSchema,
  type PickStreamRequirements,
  PickStreamRequirementsSchema,
  type StreamCodec,
  StreamCodecSchema,
} from './camera-streams.cap.js'
export { CAP_METHOD_NOT_IMPLEMENTED, isCapMethodAbsent } from './cap-method-absent.js'
export {
  emitsCollectionSelector,
  extractNestedAddonId,
  isArrayOutputSchema,
  isCollectionArrayMethod,
  isObjectInput,
  isVoidInput,
  kebabToCamel,
  looseSchema,
  objectInputDeclaresAddonId,
  objectInputDeclaresRequiredDeviceId,
  procedureAuthKey,
  resolveMethodAuth,
} from './cap-router-predicates.js'
// Core types
export type {
  CallerReach,
  CapabilityDefinition,
  CapabilityEventSchema,
  CapabilityHistory,
  CapabilityHistoryField,
  CapabilityHistoryItems,
  CapabilityHistoryPrimary,
  CapabilityMethodAuth,
  CapabilityMethodCaller,
  CapabilityMethodKind,
  CapabilityMethodOptions,
  CapabilityMethodSchema,
  CapabilityMountHint,
  CapabilityMountKind,
  CapabilityPowerHint,
  CapabilityStatusItemArray,
  CapabilityStatusKind,
  CapabilityStatusSchema,
  CapCaller,
  DeviceConfigDerivedFormUi,
  DeviceConfigSpec,
  DeviceConfigUiSpec,
  DeviceConfigWidgetUi,
  DeviceSettingsContribution,
  FieldEnumSource,
  HistoryUnit,
  InferDeviceProxyCap,
  InferEvents,
  InferName,
  InferNativeProvider,
  InferProvider,
  InferRuntimeState,
  McpToolData,
  McpToolDecl,
  McpToolEffect,
  McpToolPreview,
  McpToolset,
  PowerHintField,
  PowerHintMethods,
  PowerHintMode,
  ProviderKind,
  RuntimeStateDurability,
  UiContribution,
  UiContributionKind,
  UiContributionRemote,
} from './capability-definition.js'
export {
  DEFAULT_RUNTIME_STATE_DURABILITY,
  DEVICE_SETTINGS_CONTRIBUTION_METHODS,
  DEVICE_STATUS_METHOD,
  event,
  expandCapMethods,
  HISTORY_DEFAULT_MIN_INTERVAL_MS,
  HISTORY_UNIT_LABELS,
  historyItemFieldPath,
  isDeviceConfigCap,
  method,
  optionalMethod,
  PROVIDER_PIN_FIELD,
  resolveCapMount,
} from './capability-definition.js'
export {
  type ClusterAddonUpdateCandidate,
  type ClusterUpdateBlocker,
  ClusterUpdateBlockerSchema,
  type ClusterUpdateFailureReason,
  ClusterUpdateFailureReasonSchema,
  type ClusterUpdateJob,
  ClusterUpdateJobSchema,
  type ClusterUpdateJobState,
  ClusterUpdateJobStateSchema,
  type ClusterUpdateOptions,
  ClusterUpdateOptionsSchema,
  type ClusterUpdatePlan,
  ClusterUpdatePlanSchema,
  type ClusterUpdateStep,
  type ClusterUpdateStepKind,
  ClusterUpdateStepKindSchema,
  ClusterUpdateStepSchema,
  type ClusterUpdateStepStatus,
  ClusterUpdateStepStatusSchema,
  clusterUpdateCapability,
  type IClusterUpdateProvider,
  isClusterApplicableAddonUpdate,
  type StartClusterUpdateResult,
  StartClusterUpdateResultSchema,
} from './cluster-update.cap.js'
export {
  COMPOSER_RUNNER_ID,
  type ComposerApplyInput,
  ComposerApplyInputSchema,
  type ComposerApplyResult,
  ComposerApplyResultSchema,
  type ComposerBlock,
  ComposerBlockSchema,
  type ComposerBlockVerdict,
  ComposerBlockVerdictSchema,
  type ComposerUnreadableBlock,
  ComposerUnreadableBlockSchema,
  composerCapability,
  type IComposerProvider,
  type UnreleasedClaim,
  UnreleasedClaimSchema,
} from './composer.cap.js'
export {
  AUTOMATION_HOST_ADDON_ID,
  AUTOMATION_HOST_ALERT_ID,
  AUTOMATION_HOST_RUNNER_ID,
  AUTOMATION_NOTICES,
  type AutomationNotice,
  automationNoticeOf,
  type AutomationHostApplyInput,
  AutomationHostApplyInputSchema,
  type AutomationHostApplyResult,
  AutomationHostApplyResultSchema,
  type AutomationHostPingInput,
  AutomationHostPingInputSchema,
  type AutomationHostPingResult,
  AutomationHostPingResultSchema,
  automationHostCapability,
  type HostedAutomation,
  HostedAutomationSchema,
  type HostedAutomationVerdict,
  HostedAutomationVerdictSchema,
  type IAutomationHostProvider,
  mayActForBlock,
  reservedRunnerRefusal,
} from './automation-host.cap.js'
export {
  type AutomationRunNowRefusal,
  AutomationRunNowRefusalSchema,
  type AutomationRunNowResult,
  AutomationRunNowResultSchema,
  CORE_BLOCK_ADDON_PREFIX,
  CORE_BLOCKS_ADDON_ID,
  type CompositionBlockInput,
  CompositionBlockInputSchema,
  type CompositionBlockPatch,
  type CompositionCustomizationRead,
  CompositionCustomizationReadSchema,
  type CompositionGetRead,
  CompositionGetReadSchema,
  type CompositionListRead,
  CompositionListReadSchema,
  type CompositionStateRead,
  CompositionStateReadSchema,
  type CompositionView,
  CompositionViewSchema,
  type CoreBlock,
  type CoreBlockCompileInput,
  CoreBlockCompileInputSchema,
  type CoreBlockCompileResult,
  CoreBlockCompileResultSchema,
  type CoreBlockFiles,
  CoreBlockFilesSchema,
  type CoreBlockInput,
  CoreBlockInputFieldsSchema,
  CoreBlockInputSchema,
  CoreBlockSchema,
  type CoreBlockSource,
  type CoreBlockSourceKind,
  CoreBlockSourceSchema,
  type CoreBlockStatus,
  CoreBlockStatusSchema,
  coreBlockAddonId,
  coreBlockComposition,
  coreBlockIdFromAddonId,
  coreBlockSourceKind,
  coreBlocksCapability,
  DEFAULT_CORE_BLOCK_ENTRY,
  type ICoreBlocksProvider,
  normalizeCoreBlockWrite,
  resolveCoreBlockEntry,
  resolveCoreBlockFiles,
  type TemplateInstance,
  TemplateInstanceSchema,
} from './core-blocks.cap.js'
export * from './custom-actions.js'
export type {
  CustomModelDescriptor,
  ICustomModelRegistryProvider,
  ImportModelBundleInput,
  ImportModelBundleResult,
  ModelBundleFile,
} from './custom-model-registry.cap.js'
export {
  CustomModelDescriptorSchema,
  customModelRegistryCapability,
  ImportModelBundleInputSchema,
  ImportModelBundleResultSchema,
  ModelBundleFileSchema,
} from './custom-model-registry.cap.js'
export {
  type DataStoreEngineInfo,
  dataStoreProviderCapability,
  EngineInfoSchema as DataStoreEngineInfoSchema,
  type IDataStoreProvider,
} from './data-store-provider.cap.js'
export {
  type ArchiveSqliteSnapshot,
  ArchiveSqliteSnapshotSchema,
  DATABASE_SNAPSHOT_PARTIAL_SUFFIX,
  DATABASE_SNAPSHOT_SUFFIX,
  DATABASE_SNAPSHOT_TIMEOUT_MS,
  type DatabaseSnapshotRequest,
  DatabaseSnapshotRequestSchema,
  type DatabaseSnapshotResult,
  DatabaseSnapshotResultSchema,
  type DatabaseSnapshotTable,
  DatabaseSnapshotTableSchema,
  type DatabaseSnapshotTargets,
  DatabaseSnapshotTargetsSchema,
  type DatabaseSnapshotWritten,
  DatabaseSnapshotWrittenSchema,
  databaseSnapshotCapability,
  type IDatabaseSnapshotProvider,
} from './database-snapshot.cap.js'
export {
  checkDeclaredRoleAddress,
  type DeclaredRoleFlags,
  followAddresses,
  resolveDeclaredRole,
  resolveDeclaredRoles,
  withDeclaredRoleFlag,
  withDeclaredRoleSet,
} from './declared-address-roles.js'
export type {
  DecoderHwAccelConfig,
  HwAccelChoice,
  IDecoderCapProvider,
} from './decoder.cap.js'
export {
  DEFAULT_DECODER_HWACCEL_CONFIG,
  decoderCapability,
  HWACCEL_OPTIONS,
} from './decoder.cap.js'
export {
  detectionPipelineCapability,
  type IDetectionPipelineProvider,
} from './detection-pipeline.cap.js'
export {
  type AdminLinkTarget,
  AdminLinkTargetEnum,
  type DeviceAdminLink,
  DeviceAdminLinkSchema,
  deviceAdminLinkCapability,
  type IDeviceAdminLinkProvider,
} from './device-admin-link.cap.js'
export {
  buildDeviceAdminUrl,
  type DeviceAdminBase,
  type DeviceAdminBaseRefusal,
  type DeviceAdminBaseResult,
  type DeviceAdminScheme,
  type DeviceAdminUrlParts,
  type DeviceAdminUrlRefusal,
  type DeviceAdminUrlResult,
  parseAdminBase,
} from './device-admin-link-url.js'
// Generic device-adoption cap.
export {
  ADOPTION_MISS_MIN_SPACING_MS,
  ADOPTION_WITHDRAW_AFTER_MISSES,
  type AdoptedBy,
  AdoptedBySchema,
  AdoptInputSchema as AdoptionAdoptInputSchema,
  type AdoptionFilter,
  AdoptionFilterSchema,
  type AdoptionRecord,
  AdoptionRecordSchema,
  type AdoptionState,
  AdoptionStateSchema,
  type AdoptionStatus,
  AdoptionStatusSchema,
  type AdoptMode,
  AdoptModeSchema,
  AdoptResultSchema as AdoptionAdoptResultSchema,
  type CandidateGroupInfo,
  CandidateGroupInfoSchema,
  CandidateQueryFilterSchema,
  type DiscoveredChildDevice,
  DiscoveredChildDeviceSchema,
  type DiscoveredChildStatus,
  DiscoveredChildStatusSchema,
  deviceAdoptionCapability,
  GetCandidateInputSchema as AdoptionGetCandidateInputSchema,
  type IDeviceAdoptionProvider,
  ListCandidatesInputSchema as AdoptionListCandidatesInputSchema,
  ListCandidatesOutputSchema as AdoptionListCandidatesOutputSchema,
  ReleaseInputSchema as AdoptionReleaseInputSchema,
} from './device-adoption.cap.js'
export {
  type DeviceCaStatus,
  DeviceCaStatusSchema,
  type DeviceCertificateSettings,
  DeviceCertificateSettingsSchema,
  deviceCredentialsCapability,
  type IDeviceCredentialsProvider,
} from './device-credentials.cap.js'
export type {
  ExportEntityKind,
  ExportEntityRef,
  ExportInstance,
  ExposedEntity,
  IDeviceExportProvider,
  SetExposedNameInput,
} from './device-export.cap.js'
export {
  assertOwnExportInstance,
  DeviceExportStatusSchema,
  deviceExportCapability,
  EXPORT_INSTANCE_UNKNOWN,
  EXPORT_NAME_REFUSED,
  ExportEntityKindSchema,
  ExportEntityRefSchema,
  ExportInstanceSchema,
  ExportInstanceUnknownError,
  ExportNameRefusedError,
  ExportSetupFieldSchema,
  ExportSetupSchema,
  ExposedDeviceSchema,
  ExposedEntitySchema,
  ExposeEntityInputSchema,
  ExposeInputSchema as DeviceExportExposeInputSchema,
  InstancePinSchema as DeviceExportInstancePinSchema,
  SetExposedNameInputSchema as DeviceExportSetExposedNameInputSchema,
  statusInstanceOf,
  statusInstanceOf as deviceExportStatusInstanceOf,
  UnexposeEntityInputSchema,
  UnexposeInputSchema as DeviceExportUnexposeInputSchema,
} from './device-export.cap.js'
export type {
  ExtensionCandidate,
  ExtensionCandidates,
  ExtensionSetResult,
  ExtensionSetSlotInput,
  ExtensionSlotActivation,
  ExtensionSlotRefInput,
  ExtensionSlotRow,
  ExtensionSlotSource,
  ExtensionSlotState,
  ExtensionSlotUnreachable,
  ExtensionSource,
  ExtensionSourceAvailability,
  ExtensionSourceHealth,
  IDeviceExtensionProvider,
} from './device-extension.cap.js'
export {
  deviceExtensionCapability,
  EXTENSION_SLOT_LISTING_METHOD,
  EXTENSION_SLOT_REF_SEPARATOR,
  ExtensionCandidateSchema,
  ExtensionCandidatesSchema,
  ExtensionSetResultSchema,
  ExtensionSetSlotInputSchema,
  ExtensionSlotActivationSchema,
  ExtensionSlotRefInputSchema,
  ExtensionSlotRowSchema,
  ExtensionSlotSourceSchema,
  ExtensionSlotStateSchema,
  ExtensionSlotUnreachableSchema,
  ExtensionSourceAvailabilitySchema,
  ExtensionSourceHealthSchema,
  ExtensionSourceSchema,
  unreachableExtensionSlotRow,
} from './device-extension.cap.js'
export {
  DEVICE_HISTORY_ENERGY_KEY,
  DEVICE_HISTORY_ORPHAN_DELETE_MAX,
  DEVICE_HISTORY_ORPHAN_LIST_MAX,
  DEVICE_HISTORY_QUERY_MANY_MAX_ITEMS,
  type DeviceHistoryIngestResult,
  type DeviceHistoryKind,
  DeviceHistoryKindSchema,
  type DeviceHistoryOrphanDeleteEntry,
  DeviceHistoryOrphanDeleteRefusalSchema,
  type DeviceHistoryOrphanList,
  type DeviceHistoryOrphanReason,
  DeviceHistoryOrphanReasonSchema,
  type DeviceHistoryOrphanSeries,
  type DeviceHistoryProducerKind,
  DeviceHistoryProducerKindSchema,
  type DeviceHistoryQueryManyEntry,
  type DeviceHistoryQueryManyItem,
  type DeviceHistoryQueryPoint,
  type DeviceHistoryQueryResult,
  type DeviceHistoryRangeDeleteRefusal,
  DeviceHistoryRangeDeleteRefusalSchema,
  type DeviceHistoryRangeDeleteResult,
  type DeviceHistoryRefusalReason,
  DeviceHistoryRefusalReasonSchema,
  type DeviceHistoryResolution,
  DeviceHistoryResolutionSchema,
  type DeviceHistorySeriesInfo,
  type DeviceHistoryStatus,
  DeviceHistoryStatusSchema,
  type DeviceHistorySubject,
  DeviceHistorySubjectSchema,
  type DeviceHistoryTierRows,
  deviceHistoryCapability,
  type IDeviceHistoryProvider,
} from './device-history.cap.js'
export type {
  CleanupDeletedDevicesResult,
  ContainerFoldReport,
  DeviceFormBack,
  DeviceInfo,
  DeviceManagerApplyInitialMetaInput,
  DeviceOwner,
  DeviceOwnerIssue,
  DeviceOwnerLeftReason,
  DeviceOwnerPreview,
  DeviceOwnerRepair,
  DeviceOwnershipRepairResult,
  DeviceOwnershipReport,
  DeviceRepointReport,
  DeviceTombstone,
  DeviceUse,
  DeviceUseProvider,
  ExternalIdentityChange,
  OrphanDeviceData,
  OwnedDeviceSummary,
  SetDeviceFormResult,
} from './device-manager.cap.js'
export {
  ADOPTION_PICK_LIMIT,
  type AdoptionPickInput,
  AdoptionPickInputSchema,
  AdoptionPickPreviewSchema,
  AdoptionPickResultSchema,
  CleanupDeletedDevicesResultSchema,
  CONTAINER_FOLD_STATUSES,
  ConfigEntrySchema,
  ContainerFoldDeclarationSchema,
  ContainerFoldRecordSchema,
  ContainerFoldRepointedSchema,
  DEVICE_CHILDREN_BATCH_MAX,
  DEVICE_TOMBSTONE_RETENTION_MS,
  DeviceInfoSchema,
  DeviceMetaSchema,
  DeviceOwnerPreviewSchema,
  DeviceOwnershipRepairResultSchema,
  DeviceOwnershipReportSchema,
  DeviceTombstoneSchema,
  deviceManagerCapability,
  type IDeviceManagerProvider,
  LINK_PICK_LIMIT,
  LINKED_DEVICES_SLOT,
  type LinkDevicesInput,
  LinkDevicesInputSchema,
  type LinkDevicesPreview,
  LinkDevicesPreviewSchema,
  LinkDevicesResultSchema,
  type LinkedDevice,
  LinkedDeviceSchema,
  type LinkedDevicesMode,
  LinkedDevicesModeSchema,
  type LinkedDevicesSlotValue,
  LinkedDevicesSlotValueSchema,
  type MigrateDeviceResult,
  MigrateDeviceResultSchema,
  type MigrateSwitchOutcome,
  MigrateSwitchOutcomeSchema,
  type MigrateSwitchReport,
  MigrateSwitchReportSchema,
  OrphanDeviceDataSchema,
  type PlaceAreaInput,
  PlaceAreaInputSchema,
  type PlaceAreaPreview,
  PlaceAreaPreviewSchema,
  type PlaceDeviceInput,
  PlaceDeviceInputSchema,
  type PlaceDevicePreview,
  PlaceDevicePreviewSchema,
  PlaceDeviceResultSchema,
  type WrapperActivationRead,
  WrapperActivationReadSchema,
} from './device-manager.cap.js'
// ── Providers & Integrations ─────────────────────────────────────────
export {
  DiscoveredDeviceSchema,
  type DiscoveryHit,
  DiscoveryHitSchema,
  type DiscoveryMode,
  DiscoveryModeSchema,
  type DiscoverySubject,
  DiscoverySubjectSchema,
  deviceProviderCapability,
  ProviderStatusSchema,
} from './device-provider.cap.js'
export type {
  DeviceDataEntry,
  DeviceReference,
  DeviceRemovedInput,
  DeviceRemovedResult,
  DeviceRepointedReference,
  DeviceRepointInput,
  DeviceRepointResult,
  DeviceUseResult,
  IDeviceRemovalHookProvider,
} from './device-removal-hook.cap.js'
export {
  DEVICE_REFERENCE_EFFECTS,
  DEVICE_REFERENCE_KINDS,
  DEVICE_REPOINT_OUTCOMES,
  DeviceDataEntrySchema,
  DeviceReferenceSchema,
  DeviceRemovedInputSchema,
  DeviceRemovedResultSchema,
  DeviceRepointedReferenceSchema,
  DeviceRepointInputSchema,
  DeviceRepointResultSchema,
  DeviceUseResultSchema,
  deviceRemovalHookCapability,
} from './device-removal-hook.cap.js'
export {
  type ApplianceRunDetail,
  ApplianceRunDetailSchema,
  DEVICE_RUNS_MAX_PAGE,
  type DeviceRun,
  type DeviceRunDetail,
  DeviceRunDetailSchema,
  type DeviceRunEnergyMethod,
  DeviceRunEnergyMethodSchema,
  type DeviceRunKind,
  DeviceRunKindSchema,
  type DeviceRunOutcome,
  DeviceRunOutcomeSchema,
  type DeviceRunPhase,
  DeviceRunPhaseSchema,
  DeviceRunSchema,
  type DeviceRunSource,
  DeviceRunSourceSchema,
  type DeviceRunState,
  DeviceRunStateSchema,
  deviceRunsCapability,
  type IDeviceRunsProvider,
} from './device-runs.cap.js'
export {
  DEVICE_SEARCH_DEFAULT_LIMIT,
  DEVICE_SEARCH_MAX_LIMIT,
  type DeviceSearchFacetIntegration,
  DeviceSearchFacetIntegrationSchema,
  type DeviceSearchFacets,
  DeviceSearchFacetsSchema,
  type DeviceSearchFacetValue,
  DeviceSearchFacetValueSchema,
  type DeviceSearchFilters,
  DeviceSearchFiltersSchema,
  type DeviceSearchInput,
  DeviceSearchInputSchema,
  type DeviceSearchItem,
  DeviceSearchItemSchema,
  type DeviceSearchRequires,
  DeviceSearchRequiresSchema,
  type DeviceSearchResult,
  DeviceSearchResultSchema,
  type DeviceValueOption,
  DeviceValueOptionSchema,
} from './device-search.js'
export {
  type ClaimOutcome,
  ClaimOutcomeSchema,
  type ClaimsListing,
  ClaimsListingSchema,
  deviceStateCapability,
  type FieldClaim,
  type FieldClaimMode,
  FieldClaimModeSchema,
  FieldClaimSchema,
} from './device-state.cap.js'
export type {
  DeviceTilesBatchResult,
  DeviceTilesResult,
  IDeviceTilesProvider,
  OwnTileChoiceEntry,
  ReadValueItem,
  ReadValueReason,
  ReadValueResult,
  ReadValueToday,
  TileContainer,
  TileLocation,
  TileRunRefusal,
  TileRunResult,
  TileSections,
  TileSource,
  WidgetLibraryListResult,
  WidgetLibraryRefusal,
  WidgetLibraryResult,
} from './device-tiles.cap.js'
export {
  DeviceTilesBatchResultSchema,
  DeviceTilesResultSchema,
  deviceTilesCapability,
  OwnTileChoiceEntrySchema,
  RESOLVE_WIDGETS_MAX,
  ReadValueItemSchema,
  ReadValueReasonSchema,
  ReadValueResultSchema,
  ReadValueTodaySchema,
  type ResolvedWidget,
  ResolvedWidgetSchema,
  type ResolveWidgetItem,
  ResolveWidgetItemSchema,
  type ResolveWidgetsResult,
  ResolveWidgetsResultSchema,
  TileContainerSchema,
  TileLocationSchema,
  TileRunRefusalSchema,
  TileRunResultSchema,
  TileSectionsSchema,
  TileSourceSchema,
  WidgetLibraryListResultSchema,
  WidgetLibraryRefusalSchema,
  WidgetLibraryResultSchema,
  type WidgetValueReason,
  WidgetValueReasonSchema,
} from './device-tiles.cap.js'
export {
  DEVICE_TRANSITIONS_MAX_PAGE,
  DEVICE_TRANSITIONS_RECORD_BATCH_MAX,
  deviceTransitionsCapability,
  type IDeviceTransitionsProvider,
  type TransitionRecordResult,
  TransitionRecordResultSchema,
  type TransitionRefusalReason,
  TransitionRefusalReasonSchema,
  type TransitionsStatus,
  TransitionsStatusSchema,
} from './device-transitions.cap.js'
export {
  type DoNotDisturbStatus,
  DoNotDisturbStatusSchema,
  doNotDisturbCapability,
  type IDoNotDisturbProvider,
} from './do-not-disturb.cap.js'
export { DOOR_ONLY_CAPABILITIES, doorOnlyRefusal } from './door-only.js'
export {
  DOORBELL_CALL_DEFAULT_MODE,
  DOORBELL_CALL_MAX_ENTRIES,
  DOORBELL_CALL_MODES,
  DOORBELL_CALL_RING_MS,
  type DoorbellCallCandidate,
  DoorbellCallCandidateSchema,
  type DoorbellCallEntry,
  DoorbellCallEntrySchema,
  type DoorbellCallMode,
  DoorbellCallModeSchema,
  type DoorbellCallMine,
  DoorbellCallMineSchema,
  type DoorbellCallMineMode,
  DoorbellCallMineModeSchema,
  type DoorbellCallMineRefusal,
  DoorbellCallMineRefusalSchema,
  type DoorbellCallMyPhone,
  DoorbellCallMyPhoneSchema,
  type DoorbellCallSetMineResult,
  DoorbellCallSetMineResultSchema,
  DOORBELL_CALL_MINE_MODES,
  type DoorbellCallOptions,
  DoorbellCallOptionsSchema,
  type DoorbellCallRecipient,
  DoorbellCallRecipientSchema,
  type DoorbellCallSettingsPatch,
  DoorbellCallSettingsPatchSchema,
  doorbellCallCapability,
  type IDoorbellCallProvider,
} from './doorbell-call.cap.js'
export {
  ACQUIRE_REFUSALS,
  type AcquireRefusal,
  AcquireRefusalSchema,
  type AcquireResult,
  AcquireResultSchema,
  EGRESS_ROUTE_KINDS,
  type EgressRouteKind,
  EgressRouteKindSchema,
  egressRoutesCapability,
  type IEgressRoutesProvider,
  type NordPreset,
  NordPresetSchema,
  type NordTarget,
  NordTargetSchema,
  type ProxyRouteConfig,
  ProxyRouteConfigSchema,
  ROUTE_STATES,
  ROUTE_VERDICTS,
  type Route,
  type RouteInput,
  RouteInputSchema,
  type RouteKindConfig,
  RouteKindConfigSchema,
  type RouteRuntime,
  RouteRuntimeSchema,
  RouteSchema,
  type RouteSecretsInput,
  RouteSecretsInputSchema,
  type RouteState,
  RouteStateSchema,
  type RouteUser,
  RouteUserSchema,
  type RouteVerdict,
  RouteVerdictSchema,
  type RouteView,
  RouteViewSchema,
  type WireguardRouteConfig,
  WireguardRouteConfigSchema,
} from './egress-routes.cap.js'
export type {
  EmbeddingFailedModel,
  EmbeddingFailedRequirement,
  EmbeddingModelFailure,
  EmbeddingRefusal,
  EmbeddingRefusalCode,
  EmbeddingTower,
  IEmbeddingEncoderProvider,
} from './embedding-encoder.cap.js'
export {
  EMBEDDING_MODEL_FAILED,
  EMBEDDING_REQUIREMENTS_FAILED,
  EMBEDDING_REQUIREMENTS_UNAVAILABLE,
  EmbeddingFailedModelSchema,
  EmbeddingFailedRequirementSchema,
  EmbeddingInfoSchema,
  EmbeddingRefusalCodeSchema,
  EmbeddingResultSchema,
  EmbeddingTowerSchema,
  embeddingEncoderCapability,
  embeddingModelFailedError,
  embeddingModelFailedOf,
  embeddingRefusalOf,
  embeddingRequirementsFailedError,
  embeddingRequirementsUnavailableError,
  isEmbeddingModelFailed,
} from './embedding-encoder.cap.js'
export type {
  FailureContribution,
  IFailureContributionProvider,
} from './failure-contribution.cap.js'
export {
  FailureContributionSchema,
  FailureReasonCountSchema,
  failureContributionCapability,
} from './failure-contribution.cap.js'
export {
  filesystemBrowseCapability,
  type IFilesystemBrowseProvider,
  type ModelsFolder,
  ModelsFolderSchema,
} from './filesystem-browse.cap.js'
export {
  AGENT_MDNS_QUERY_NAME,
  AGENT_MDNS_SERVICE_TYPE,
  AGENT_MDNS_TXT_KEYS,
  AUTOMATIC_HUB_ADDRESS_FLAGS,
  checkRoleAddress,
  HUB_ADDRESS_ROLES,
  HUB_ID_PATTERN,
  HUB_MDNS_QUERY_NAME,
  HUB_MDNS_ROLE,
  HUB_MDNS_SERVICE_TYPE,
  HUB_MDNS_TXT_KEYS,
  HUB_MDNS_TXT_STRING_MAX,
  type HubAddressCheck,
  type HubAddressFlags,
  type HubAddressRole,
  type HubAddressRoleResolution,
  type HubAddressRoleSource,
  type HubAddressRoles,
  type HubAddressSource,
  type HubAppConnectionsResolution,
  hubAddressHostname,
  isDefaultAppConnectionEndpoint,
  isHubId,
  isPlausibleLan,
  isSingleHubAddressRole,
  livePublicTunnelAddress,
  PUBLIC_ENDPOINT_HTTP_REASON,
  resolveAppConnections,
  resolveHubAddressRoles,
  resolveInternalAddress,
  resolveNotificationTapAddress,
  resolvePublicEndpoint,
  SINGLE_HUB_ADDRESS_ROLES,
  type SingleHubAddressRole,
  selectAppConnectionEndpoints,
  validateCustomAddress,
} from './hub-address.js'
export {
  type IIntegrationInstancesProvider,
  type IntegrationInstance,
  type IntegrationInstanceAddDevice,
  IntegrationInstanceAddDeviceSchema,
  type IntegrationInstanceDescription,
  IntegrationInstanceDescriptionSchema,
  type IntegrationInstanceDiscovery,
  IntegrationInstanceDiscoverySchema,
  IntegrationInstanceIdSchema,
  type IntegrationInstanceKind,
  IntegrationInstanceKindSchema,
  type IntegrationInstanceLink,
  IntegrationInstanceLinkSchema,
  type IntegrationInstanceMode,
  IntegrationInstanceModeSchema,
  type IntegrationInstancePatch,
  IntegrationInstancePatchSchema,
  type IntegrationInstanceRedirect,
  type IntegrationInstanceRole,
  IntegrationInstanceRoleSchema,
  IntegrationInstanceSchema,
  type IntegrationInstanceStatus,
  IntegrationInstanceStatusSchema,
  integrationInstancesCapability,
} from './integration-instances.cap.js'
export type {
  IJobSourceProvider,
  JobFailure,
  JobProgress,
  JobResult,
  JobSnapshot,
  JobSourceEntry,
  JobState,
} from './job-source.cap.js'
export {
  isTerminalJobState,
  JobFailureSchema,
  JobProgressSchema,
  JobResultSchema,
  JobSnapshotSchema,
  JobSourceEntrySchema,
  JobStateSchema,
  jobSourceCapability,
  TERMINAL_JOB_STATES,
} from './job-source.cap.js'
export type {
  IJobsProvider,
  Job,
  JobAudience,
  JobCancelReason,
  JobEntityRef,
  JobRegisterInput,
  JobSubject,
  JobSummary,
  JobUpdateInput,
} from './jobs.cap.js'
export {
  JobAudienceSchema,
  JobCancelReasonSchema,
  JobEntityRefSchema,
  JobRegisterInputSchema,
  JobSchema,
  JobSubjectSchema,
  JobSummarySchema,
  JobUpdateInputSchema,
  jobsCapability,
} from './jobs.cap.js'
export {
  type IKeychainProvider,
  KEYCHAIN_MAX_REFS_PER_CALL,
  type KeychainResolveEntry,
  KeychainResolveEntrySchema,
  type KeychainResolveResult,
  KeychainResolveResultSchema,
  type KeychainSecretMeta,
  KeychainSecretMetaSchema,
  type KeychainState,
  KeychainStateSchema,
  type KeychainUnavailableReason,
  KeychainUnavailableReasonSchema,
  keychainCapability,
} from './keychain.cap.js'
export {
  type IKeychainAdminProvider,
  KEYCHAIN_RESET_CONFIRMATION,
  KEYCHAIN_RESET_TRIGGER_ACTOR,
  type KeychainAdminSecret,
  KeychainAdminSecretSchema,
  type KeychainAuditAction,
  KeychainAuditActionSchema,
  type KeychainAuditEntry,
  KeychainAuditEntrySchema,
  type KeychainKeySource,
  type KeychainKeySourceKind,
  KeychainKeySourceKindSchema,
  KeychainKeySourceSchema,
  type KeychainResetRecord,
  KeychainResetRecordSchema,
  type KeychainSecretUsage,
  KeychainSecretUsageSchema,
  type KeychainStatus,
  KeychainStatusSchema,
  keychainAdminCapability,
  type SystemHeldSecretName,
  SystemHeldSecretNameSchema,
} from './keychain-admin.cap.js'
export type {
  DeviceTokenMintInput,
  DeviceTokenMintResult,
  DeviceTokenRevokeInput,
  DeviceTokenRevokeResult,
  DeviceTokenSurface,
  ILiveViewLinkProvider,
  LiveViewEndGrantsInput,
  LiveViewEndGrantsResult,
  LiveViewMintInput,
  LiveViewMintRefusal,
  LiveViewMintResult,
} from './live-view-link.cap.js'
export {
  DEVICE_CREDENTIAL_ADDON_ID,
  DeviceTokenMintInputSchema,
  DeviceTokenMintResultSchema,
  DeviceTokenRevokeInputSchema,
  DeviceTokenRevokeResultSchema,
  DeviceTokenSurfaceSchema,
  LiveViewEndGrantsInputSchema,
  LiveViewEndGrantsResultSchema,
  LiveViewMintInputSchema,
  LiveViewMintRefusalSchema,
  LiveViewMintResultSchema,
  liveViewLinkCapability,
} from './live-view-link.cap.js'
export {
  type ILlmProvider,
  LLM_PROFILE_KIND_PATTERN,
  type LlmDeclareAbilityResult,
  LlmDeclareAbilityResultSchema,
  type LlmDefault,
  type LlmDefaultProblem,
  LlmDefaultProblemSchema,
  LlmDefaultSchema,
  type LlmDefaultSelector,
  LlmDefaultSelectorSchema,
  type LlmDefaultStatus,
  LlmDefaultStatusSchema,
  type LlmListModelsErrorCode,
  LlmListModelsErrorCodeSchema,
  type LlmListModelsInput,
  LlmListModelsInputSchema,
  type LlmListModelsResult,
  LlmListModelsResultSchema,
  type LlmModelDefaults,
  LlmModelDefaultsSchema,
  type LlmModelFeatures,
  LlmModelFeaturesSchema,
  type LlmModelInfo,
  LlmModelInfoSchema,
  type LlmProfile,
  type LlmProfileField,
  LlmProfileFieldSchema,
  type LlmProfileKind,
  type LlmProfileKindDescriptor,
  LlmProfileKindDescriptorSchema,
  LlmProfileKindSchema,
  LlmProfileSchema,
  type LlmProvider,
  type LlmProviderCatalogEntry,
  LlmProviderCatalogEntrySchema,
  type LlmProviderConfig,
  LlmProviderConfigSchema,
  LlmProviderSchema,
  type LlmProviderWidget,
  LlmProviderWidgetSchema,
  type LlmProviderWire,
  LlmProviderWireSchema,
  LlmReasoningEffortSchema,
  type LlmRunAbilityTestResult,
  LlmRunAbilityTestResultSchema,
  type LlmSaveProviderInput,
  LlmSaveProviderInputSchema,
  type LlmUsageRollup,
  LlmUsageRollupSchema,
  llmCapability,
} from './llm.cap.js'
export {
  type LlmErrorCode,
  LlmErrorCodeSchema,
  type LlmGenerateBaseInput,
  LlmGenerateBaseInputSchema,
  type LlmGenerateErr,
  LlmGenerateErrSchema,
  type LlmGenerateOk,
  LlmGenerateOkSchema,
  type LlmGenerateResult,
  LlmGenerateResultSchema,
  type LlmImage,
  LlmImageSchema,
  type LlmRefusalSource,
  LlmRefusalSourceSchema,
  type LlmRetryPolicy,
  LlmRetryPolicySchema,
  LlmTimeoutDefaults,
  type LlmUsage,
  LlmUsageSchema,
} from './llm-shared.js'
export type {
  ILoadContributionProvider,
  LoadContribution,
  LoadContributionAttribution,
  LoadContributionRole,
} from './load-contribution.cap.js'
export {
  LOAD_CONTRIBUTION_ATTRIBUTIONS,
  LOAD_CONTRIBUTION_ROLES,
  LoadContributionSchema,
  loadContributionCapability,
} from './load-contribution.cap.js'
export type { ILogChannelsProvider, LogChannelApplyResult } from './log-channels.cap.js'
export { LogChannelApplyResultSchema, logChannelsCapability } from './log-channels.cap.js'
export type {
  LogReadCapabilities,
  LogReadEntry,
  LogReadQuery,
  LogReadResult,
} from './log-destination.cap.js'
export {
  LogEntrySchema,
  LogLevelSchema,
  LogReadCapabilitiesSchema,
  LogReadEntrySchema,
  LogReadQuerySchema,
  LogReadResultSchema,
  logDestinationCapability,
} from './log-destination.cap.js'
export type {
  ILoginMethodProvider,
  LoginMethodContribution,
  LoginStage,
  PasskeyLoginMethod,
  RedirectLoginMethod,
  WidgetLoginMethod,
} from './login-method.cap.js'
export {
  LoginMethodContributionSchema,
  LoginStageEnum,
  loginMethodCapability,
  PasskeyLoginMethodSchema,
  RedirectLoginMethodSchema,
  WidgetLoginMethodSchema,
} from './login-method.cap.js'
export * from './mesh-page-actions.js'
export {
  type IMetricsProvider,
  metricsProviderCapability,
  SystemMetricsSchema,
} from './metrics-provider.cap.js'
export { type IMigrationsProvider, migrationsCapability } from './migrations.cap.js'
export type {
  IModelConvertProvider,
  ModelConvertInput,
} from './model-convert.cap.js'
export {
  ModelConvertInputSchema,
  modelConvertCapability,
} from './model-convert.cap.js'
export type {
  IModelDistributorProvider,
  ModelDistributeInput,
  ModelDistributeResult,
} from './model-distributor.cap.js'
export {
  ModelDistributeInputSchema,
  ModelDistributeResultSchema,
  modelDistributorCapability,
} from './model-distributor.cap.js'
export type {
  IMotionDetectionProvider,
  MotionAnalysisResult,
  MotionRegion,
} from './motion-detection.cap.js'
// ── Detection ────────────────────────────────────────────────────────
export {
  MotionAnalysisResultSchema,
  MotionRegionSchema,
  motionDetectionCapability,
} from './motion-detection.cap.js'
export type {
  BrokerConnectionDetails,
  BrokerInfo as MqttBrokerInfo,
  BrokerStatus as MqttBrokerLiveStatus,
  IMqttBrokerProvider,
} from './mqtt-broker.cap.js'
export {
  AddBrokerInputSchema,
  BrokerConnectionDetailsSchema,
  BrokerInfoSchema as MqttBrokerInfoSchema,
  MqttBrokerStatusSchema,
  mqttBrokerCapability,
  StartEmbeddedInputSchema,
} from './mqtt-broker.cap.js'
export {
  type INetFilesProvider,
  NET_TRANSFER_MAX_PAGE,
  NET_TRANSFER_MAX_SOURCES,
  type NetBrowsableHost,
  NetBrowsableHostSchema,
  type NetFilesDoneResult,
  NetFilesDoneResultSchema,
  type NetFilesInfoResult,
  NetFilesInfoResultSchema,
  type NetFilesListResult,
  NetFilesListResultSchema,
  type NetFilesOfferResult,
  NetFilesOfferResultSchema,
  type NetFilesRefusal,
  NetFilesRefusalSchema,
  type NetFileWriteAccess,
  NetFileWriteAccessSchema,
  type NetTransferCounts,
  NetTransferCountsSchema,
  type NetTransferDoneResult,
  NetTransferDoneResultSchema,
  type NetTransferFailureReason,
  NetTransferFailureReasonSchema,
  type NetTransferItem,
  type NetTransferItemFailure,
  NetTransferItemFailureSchema,
  NetTransferItemSchema,
  type NetTransferItemState,
  NetTransferItemStateSchema,
  type NetTransferJob,
  NetTransferJobSchema,
  type NetTransferJobState,
  NetTransferJobStateSchema,
  type NetTransferListResult,
  NetTransferListResultSchema,
  type NetTransferOperation,
  NetTransferOperationSchema,
  type NetTransferPolicy,
  NetTransferPolicySchema,
  type NetTransferRefusal,
  NetTransferRefusalSchema,
  type NetTransferResolution,
  NetTransferResolutionSchema,
  type NetTransferRetryResult,
  NetTransferRetryResultSchema,
  type NetTransferStartResult,
  NetTransferStartResultSchema,
  netFilesCapability,
} from './net-files.cap.js'
export {
  type INetHostsProvider,
  NET_CONNECTION_REASONS,
  NET_CONNECTION_STEPS,
  NET_HOST_SYSTEMS,
  NET_SHARE_PROTOCOLS,
  NET_TOOLS_USE_FEATURE,
  type NetConnectionReason,
  NetConnectionReasonSchema,
  type NetConnectionStep,
  type NetConnectionStepId,
  NetConnectionStepIdSchema,
  NetConnectionStepSchema,
  type NetConnectionTest,
  NetConnectionTestSchema,
  type NetHost,
  NetHostEnvVarSchema,
  type NetHostInput,
  NetHostInputSchema,
  type NetHostKeyCheck,
  NetHostKeyCheckSchema,
  NetHostSchema,
  NetHostSystemSchema,
  type NetHostTerminal,
  NetHostTerminalSchema,
  type NetHostUpdate,
  NetHostUpdateSchema,
  type NetIdentity,
  type NetIdentityInput,
  NetIdentityInputSchema,
  NetIdentityMethodSchema,
  NetIdentitySchema,
  type NetKnownHost,
  NetKnownHostSchema,
  type NetShare,
  NetShareInputSchema,
  type NetShareProtocol,
  NetShareProtocolSchema,
  NetShareSchema,
  type NetShell,
  NetShellExitSchema,
  type NetShellLimits,
  NetShellLimitsSchema,
  type NetShellList,
  NetShellListSchema,
  NetShellSchema,
  type NetTrustResult,
  NetTrustResultSchema,
  netHostsCapability,
} from './net-hosts.cap.js'
export {
  type INetReachProvider,
  NET_EDIT_MAX_BYTES,
  NET_ROUTABLE_PROTOCOLS,
  type NetFileEntry,
  NetFileEntrySchema,
  type NetFileWritable,
  NetFileWritableSchema,
  type NetLostAccess,
  NetLostAccessSchema,
  NetPortSchema,
  type NetReachDoneResult,
  NetReachDoneResultSchema,
  type NetReachListResult,
  NetReachListResultSchema,
  type NetReachOfferResult,
  NetReachOfferResultSchema,
  type NetReachProbeResult,
  NetReachProbeResultSchema,
  type NetReachReadOfferResult,
  NetReachReadOfferResultSchema,
  type NetReachRefusal,
  NetReachRefusalSchema,
  type NetReachSaveResult,
  NetReachSaveResultSchema,
  type NetReachScanResult,
  NetReachScanResultSchema,
  type NetReachShellOfferResult,
  NetReachShellOfferResultSchema,
  type NetReachSignIn,
  NetReachSignInSchema,
  type NetReachSmbTarget,
  NetReachSmbTargetSchema,
  type NetReachSshTarget,
  NetReachSshTargetSchema,
  type NetReachStatResult,
  NetReachStatResultSchema,
  type NetReachStreamOfferResult,
  NetReachStreamOfferResultSchema,
  type NetReachTcpProbeResult,
  NetReachTcpProbeResultSchema,
  type NetReachWrittenResult,
  NetReachWrittenResultSchema,
  type NetReadRange,
  NetReadRangeSchema,
  type NetReadTransport,
  NetReadTransportSchema,
  type NetRoutableProtocol,
  NetRoutableProtocolSchema,
  NetSaveChangedSchema,
  type NetSaveContent,
  NetSaveContentRefusalSchema,
  NetSaveContentSchema,
  type NetSaveGuard,
  NetSaveGuardSchema,
  NetSha256Schema,
  type NetShareBackend,
  NetShareBackendSchema,
  type NetShareRoute,
  NetShareRouteSchema,
  type NetShareWriteMode,
  NetShareWriteModeSchema,
  type NetSmbEncryption,
  NetSmbEncryptionSchema,
  type NetSmbMinDialect,
  NetSmbMinDialectSchema,
  type NetSmbSigning,
  NetSmbSigningSchema,
  NetSshFingerprintSchema,
  type NetSshHostKey,
  NetSshHostKeySchema,
  type NetWriteRefusalCause,
  NetWriteRefusalCauseSchema,
  netReachCapability,
} from './net-reach.cap.js'
export type {
  NetworkAccessStatus,
  NetworkEndpoint,
  NetworkTunnelStartedData,
} from './network-access.cap.js'
export {
  NetworkAccessStatusSchema,
  NetworkEndpointSchema,
  NetworkTunnelStartedDataSchema,
  networkAccessCapability,
} from './network-access.cap.js'
export {
  type HttpsLeafInfo,
  HttpsLeafInfoSchema,
  type INodeCertificatesProvider,
  type MeshLeafInfo,
  MeshLeafInfoSchema,
  type NodeHttpsState,
  NodeHttpsStateSchema,
  nodeCertificatesCapability,
} from './node-certificates.cap.js'
export type {
  INodeRemovalHookProvider,
  NodeRemovedInput,
  NodeRemovedResult,
} from './node-removal-hook.cap.js'
export {
  NodeRemovedInputSchema,
  NodeRemovedResultSchema,
  nodeRemovalHookCapability,
} from './node-removal-hook.cap.js'
export type {
  INodeStreamsProvider,
  NodeStreamOpenInput,
  NodeStreamOpenReply,
} from './node-streams.cap.js'
export {
  NodeStreamOpenInputSchema,
  NodeStreamOpenReplySchema,
  nodeStreamsCapability,
} from './node-streams.cap.js'
export {
  ALARM_ACTION_DEVICE_MAX_BYTES,
  type AlarmStanding,
  AlarmStandingSchema,
  type Attachment,
  type AttachmentMediaType,
  AttachmentMediaTypeSchema,
  AttachmentSchema,
  type DeliveryParam,
  DeliveryParamSchema,
  type DeliveryParamValue,
  DeliveryParamValueSchema,
  type DiscoveredTarget,
  DiscoveredTargetSchema,
  type GroupMemberOutcome,
  GroupMemberOutcomeSchema,
  type GroupSkipReason,
  GroupSkipReasonSchema,
  type INotificationOutputProvider,
  type NotificationAction,
  type NotificationActionIcon,
  NotificationActionIconSchema,
  NotificationActionSchema,
  type NotificationAlarmAction,
  NotificationAlarmActionSchema,
  type NotificationFace,
  NotificationFaceSchema,
  type NotificationField,
  NotificationFieldSchema,
  type NotificationFormat,
  NotificationFormatSchema,
  NotificationSchema,
  notificationOutputCapability,
  type ProbeTargetConfigResult,
  ProbeTargetConfigResultSchema,
  PUSH_ACTION_TYPES,
  type PushActionType,
  PushActionTypeSchema,
  type RenderedAs,
  RenderedAsSchema,
  type SendResult,
  SendResultSchema,
  type Target,
  type TargetKind,
  TargetKindAttachmentsCapsSchema,
  type TargetKindCaps,
  TargetKindCapsSchema,
  type TargetKindLevel,
  TargetKindLevelSchema,
  TargetKindSchema,
  type TargetKindTextCaps,
  TargetKindTextCapsSchema,
  TargetSchema,
  type TestResult,
  TestResultSchema,
  type TypedPushAction,
  TypedPushActionSchema,
} from './notification-output.cap.js'
export {
  consumableLowPercentOf,
  type INotificationRulesProvider,
  isRetiredClearKey,
  NC_ALARM_DELAY_MAX_SEC,
  NC_ALARM_NONBLOCKING_MAX,
  NC_ALARM_RELOCK_MAX_MINUTES,
  NC_ALARM_RELOCK_MIN_MINUTES,
  NC_ALARM_SENSORS_MAX,
  NC_ALARM_SYSTEM_EVENT_KINDS,
  NC_ALARM_TRIGGERED_MAX_SEC,
  NC_AUDIO_DBFS_FLOOR,
  NC_AUTHORABLE_SYSTEM_EVENT_KINDS,
  NC_BATTERY_CONSUMABLE_SYSTEM_EVENT_KINDS,
  NC_CLIP_POST_ROLL_DEFAULT_SEC,
  NC_CLIP_PRE_ROLL_DEFAULT_SEC,
  NC_CLIP_RETENTION_MAX_SEC,
  NC_COMMAND_ACTOR_KINDS,
  NC_COMMAND_OUTCOMES,
  NC_CONDITION_CATALOG,
  NC_CONFIRM_DEFAULT_MAX_IMAGE_PX,
  NC_CONFIRM_DEFAULT_TIMEOUT_MS,
  NC_CONFIRM_MAX_TIMEOUT_MS,
  NC_CONFIRM_MIN_TIMEOUT_MS,
  NC_CONSUMABLE_LOW_PERCENT_DEFAULT,
  NC_CONSUMABLE_LOW_PERCENT_MAX,
  NC_CONSUMABLE_SYSTEM_EVENT_KINDS,
  NC_DEFAULT_SNOOZE_MINUTES,
  NC_DEVICE_COMMAND_BUTTON_LABEL_MAX,
  NC_DEVICE_COMMAND_BUTTONS_MAX,
  NC_GROUP_WITHIN_MAX_SEC,
  NC_GROUP_WITHIN_OTHER_DEFAULT_SEC,
  NC_GROUP_WITHIN_SYSTEM_DEFAULT_SEC,
  NC_GROUPING_DEFAULT_SEC,
  NC_GROUPING_MAX_SEC,
  NC_GROUPING_MIN_SEC,
  NC_HISTORY_LIMIT_DEFAULT,
  NC_HISTORY_LIMIT_MAX,
  NC_LEGACY_SYSTEM_EVENT_KINDS,
  NC_MAX_PER_TRACK_IMMEDIATE,
  NC_OWN_HISTORY_LIMIT_DEFAULT,
  NC_OWN_HISTORY_LIMIT_MAX,
  NC_OWN_HISTORY_SEARCH_MAX,
  NC_PRIMARY_CAMERAS_MAX,
  NC_PUSH_ACTION_REFUSALS,
  NC_REPLACES_MAX_RULES,
  NC_REPLACES_SILENCE_DEFAULT_SEC,
  NC_REPLACES_SILENCE_MAX_SEC,
  NC_REPLACES_WAIT_DEFAULT_SEC,
  NC_REPLACES_WAIT_MAX_SEC,
  NC_REPLACES_WAIT_MIN_SEC,
  NC_RULE_CLEARABLE_KEYS,
  NC_RULE_RETIRED_CLEAR_KEYS,
  NC_SNOOZE_MAX_MINUTES,
  NC_SNOOZE_PAYLOAD_KEY_MAX,
  NC_SNOOZE_PAYLOAD_MATCH_MAX_KEYS,
  NC_SNOOZE_PAYLOAD_VALUE_MAX,
  NC_STATE_SUMMARY_SECTION_IDS,
  NC_TEMPLATE_TITLE_MAX_CHARS,
  NC_TEST_MEDIA_KINDS_MAX,
  NC_WHEN_UNKNOWN_DEFAULT,
  NcActionIdSchema,
  type NcAlarmBlocking,
  type NcAlarmBlockingEdit,
  NcAlarmBlockingEditSchema,
  NcAlarmBlockingSchema,
  type NcAlarmConfig,
  NcAlarmConfigSchema,
  type NcAlarmCreateProfileInput,
  NcAlarmCreateProfileInputSchema,
  type NcAlarmLockFailReason,
  NcAlarmLockFailReasonSchema,
  type NcAlarmLockView,
  NcAlarmLockViewSchema,
  type NcAlarmModeCoverage,
  NcAlarmModeCoverageSchema,
  type NcAlarmModeDelays,
  type NcAlarmModeDelaysEdit,
  NcAlarmModeDelaysEditSchema,
  NcAlarmModeDelaysSchema,
  type NcAlarmModeDeviceList,
  NcAlarmModeDeviceListSchema,
  type NcAlarmModeRelocks,
  NcAlarmModeRelocksSchema,
  type NcAlarmNonBlocking,
  type NcAlarmNonBlockingEdit,
  NcAlarmNonBlockingEditSchema,
  NcAlarmNonBlockingSchema,
  type NcAlarmPostTriggeredAction,
  NcAlarmPostTriggeredActionSchema,
  type NcAlarmProfileIdInput,
  NcAlarmProfileIdInputSchema,
  type NcAlarmProfileMeta,
  NcAlarmProfileMetaSchema,
  type NcAlarmProfilesView,
  NcAlarmProfilesViewSchema,
  type NcAlarmRelock,
  type NcAlarmRelockEveryEdit,
  NcAlarmRelockEveryEditSchema,
  NcAlarmRelockSchema,
  type NcAlarmRenameProfileInput,
  NcAlarmRenameProfileInputSchema,
  type NcAlarmSecureOnArmEdit,
  NcAlarmSecureOnArmEditSchema,
  type NcAlarmSecureOnArmOff,
  NcAlarmSecureOnArmOffSchema,
  type NcAlarmSensorReading,
  NcAlarmSensorReadingSchema,
  type NcAlarmSensorState,
  NcAlarmSensorStateSchema,
  type NcAlarmSensors,
  type NcAlarmSensorsInput,
  NcAlarmSensorsInputSchema,
  NcAlarmSensorsSchema,
  type NcAlarmSettings,
  type NcAlarmSettingsPatch,
  NcAlarmSettingsPatchSchema,
  NcAlarmSettingsSchema,
  type NcAlarmSkippedDevice,
  NcAlarmSkippedDeviceSchema,
  type NcAlarmSkipReason,
  NcAlarmSkipReasonSchema,
  type NcApplianceCycleFloor,
  NcApplianceCycleFloorSchema,
  type NcAudioCondition,
  NcAudioConditionSchema,
  type NcClipRetentionAsk,
  NcClipRetentionAskSchema,
  type NcClipRetentionPlan,
  NcClipRetentionPlanSchema,
  type NcConditionDescriptor,
  NcConditionDescriptorSchema,
  type NcConditions,
  NcConditionsSchema,
  type NcConfirm,
  type NcConfirmExpect,
  NcConfirmExpectSchema,
  NcConfirmSchema,
  type NcCrossing,
  NcCrossingSchema,
  type NcDelivery,
  NcDeliverySchema,
  type NcDeviceCommandButton,
  type NcDeviceCommandButtonDropReason,
  NcDeviceCommandButtonDropReasonSchema,
  NcDeviceCommandButtonSchema,
  type NcDeviceReadingCondition,
  NcDeviceReadingConditionSchema,
  type NcDeviceReadingOperator,
  NcDeviceReadingOperatorSchema,
  type NcDeviceStateCondition,
  NcDeviceStateConditionSchema,
  type NcHistoryAttachment,
  type NcHistoryAttachmentKind,
  NcHistoryAttachmentKindSchema,
  NcHistoryAttachmentSchema,
  type NcHistoryEntry,
  NcHistoryEntrySchema,
  type NcHistoryFilter,
  NcHistoryFilterSchema,
  type NcHistoryRecordKind,
  NcHistoryRecordKindSchema,
  type NcHistoryStatus,
  NcHistoryStatusSchema,
  type NcHistorySubject,
  NcHistorySubjectSchema,
  type NcHookActionIds,
  NcHookActionIdsSchema,
  type NcLinkedCameraMode,
  NcLinkedCameraModeSchema,
  type NcLiveOmittedReason,
  NcLiveOmittedReasonSchema,
  type NcLiveTransport,
  NcLiveTransportSchema,
  type NcLockUserMatch,
  NcLockUserMatchSchema,
  type NcMediaImage,
  NcMediaImageSchema,
  type NcMediaPolicy,
  NcMediaPolicySchema,
  type NcMintDeviceCommandButtonsInput,
  NcMintDeviceCommandButtonsInputSchema,
  type NcMintDeviceCommandButtonsResult,
  NcMintDeviceCommandButtonsResultSchema,
  type NcOccupancyCondition,
  NcOccupancyConditionSchema,
  type NcOwnHistoryEntry,
  NcOwnHistoryEntrySchema,
  type NcOwnHistoryMedia,
  NcOwnHistoryMediaSchema,
  type NcOwnHistoryResult,
  NcOwnHistoryResultSchema,
  type NcPlateMatcher,
  NcPlateMatcherSchema,
  type NcPrimaryCamera,
  NcPrimaryCameraSchema,
  type NcProduceTestMediaInput,
  NcProduceTestMediaInputSchema,
  type NcProduceTestMediaResult,
  NcProduceTestMediaResultSchema,
  type NcPushActionInput,
  NcPushActionInputSchema,
  type NcPushActionRefusal,
  NcPushActionRefusalSchema,
  type NcPushActionResult,
  NcPushActionResultSchema,
  type NcReplaces,
  NcReplacesSchema,
  type NcRule,
  type NcRuleActions,
  NcRuleActionsSchema,
  type NcRuleClearableKey,
  NcRuleClearableKeySchema,
  type NcRuleInput,
  NcRuleInputSchema,
  NcRuleKindSchema,
  type NcRuleLastRun,
  NcRuleLastRunSchema,
  type NcRuleLastRuns,
  NcRuleLastRunsSchema,
  type NcRuleNotificationButton,
  NcRuleNotificationButtonSchema,
  type NcRulePatch,
  NcRulePatchSchema,
  NcRuleSchema,
  type NcRuleTagsEntry,
  NcRuleTagsEntrySchema,
  type NcRuleTarget,
  NcRuleTargetSchema,
  type NcRuleUpdateInput,
  NcRuleUpdateInputSchema,
  type NcSceneCondition,
  NcSceneConditionSchema,
  type NcSchedule,
  NcScheduleSchema,
  type NcScheduleWindow,
  NcScheduleWindowSchema,
  type NcSensorDwell,
  NcSensorDwellSchema,
  type NcSensorTransition,
  NcSensorTransitionSchema,
  type NcServiceGateReading,
  NcServiceGateReadingSchema,
  type NcServiceValueCondition,
  NcServiceValueConditionSchema,
  type NcSnooze,
  type NcSnoozeInput,
  NcSnoozeInputSchema,
  type NcSnoozePayloadMatch,
  NcSnoozePayloadMatchSchema,
  NcSnoozeSchema,
  type NcSnoozeScope,
  NcSnoozeScopeSchema,
  type NcSnoozeSuppressed,
  NcSnoozeSuppressedSchema,
  NC_ROW_ACTION_REFUSALS,
  NC_ROW_SILENCE_MINUTES,
  type NcRowActionRefusal,
  NcRowActionRefusalSchema,
  type NcRowDeviceInput,
  NcRowDeviceInputSchema,
  type NcRowDeviceRemovalPreview,
  NcRowDeviceRemovalPreviewSchema,
  type NcRowDeviceRemovalResult,
  NcRowDeviceRemovalResultSchema,
  type NcRowSilenceInput,
  NcRowSilenceInputSchema,
  NcRowSilenceMinutesSchema,
  type NcRowSilenceResult,
  NcRowSilenceResultSchema,
  type NcRuleDeviceChange,
  NcRuleDeviceChangeSchema,
  type NcRuleDeviceChangeUndo,
  NcRuleDeviceChangeUndoSchema,
  type NcRuleDeviceRestoreResult,
  NcRuleDeviceRestoreResultSchema,
  type NcRuleDeviceScope,
  NcRuleDeviceScopeSchema,
  type NcStandingState,
  NcStandingStateSchema,
  type NcStateSummaryPreview,
  type NcStateSummaryPreviewRow,
  NcStateSummaryPreviewRowSchema,
  NcStateSummaryPreviewSchema,
  type NcStateSummaryPreviewSection,
  NcStateSummaryPreviewSectionSchema,
  type NcStateSummarySectionId,
  NcStateSummarySectionIdSchema,
  type NcStateSummarySplit,
  NcStateSummarySplitSchema,
  type NcSystemEventCondition,
  NcSystemEventConditionSchema,
  type NcSystemEventDelivery,
  type NcSystemEventDeliveryMode,
  NcSystemEventDeliveryModeSchema,
  NcSystemEventDeliverySchema,
  type NcSystemEventDeliveryToggle,
  NcSystemEventDeliveryToggleSchema,
  type NcSystemEventKind,
  NcSystemEventKindSchema,
  type NcSystemEventModesDelivery,
  type NcTaggedRuleKind,
  NcTaggedRuleKindSchema,
  type NcTargetAttachment,
  NcTargetAttachmentSchema,
  type NcTargetOverride,
  NcTargetOverrideSchema,
  type NcTargetOverrides,
  NcTargetOverridesSchema,
  type NcTemplateDefault,
  NcTemplateDefaultSchema,
  type NcTemplateFamily,
  NcTemplateFamilySchema,
  type NcTemplateField,
  NcTemplateFieldSchema,
  type NcTemplatePreview,
  type NcTemplatePreviewInput,
  NcTemplatePreviewInputSchema,
  NcTemplatePreviewSchema,
  type NcTemplateVarContext,
  NcTemplateVarContextSchema,
  type NcTemplateVarDescriptor,
  NcTemplateVarDescriptorSchema,
  type NcTemplateVarGroup,
  NcTemplateVarGroupSchema,
  type NcTemplateVarKind,
  NcTemplateVarKindSchema,
  type NcTestMediaItem,
  NcTestMediaItemSchema,
  type NcTestMediaKind,
  NcTestMediaKindSchema,
  type NcTestMediaRefusal,
  NcTestMediaRefusalSchema,
  type NcTestResult,
  NcTestResultSchema,
  type NcThrottle,
  type NcThrottleGranularity,
  NcThrottleGranularitySchema,
  NcThrottleSchema,
  type NcWhenUnknown,
  NcWhenUnknownSchema,
  type NcZoneCondition,
  NcZoneConditionSchema,
  notificationRulesCapability,
  replacesSilenceSec,
  replacesWaitSec,
  StoredNcTargetOverridesSchema,
} from './notification-rules.cap.js'
export type {
  INotificationSourceProvider,
  ListRuleKindsInput,
  ListSourceRulesInput,
  RuleChangeResult,
  RuleIssue,
  RuleKind,
  RuleTargets,
  SaveSourceRuleInput,
  SourceRule,
  SourceRuleList,
  TestSourceRuleInput,
  UnreadableSourceRule,
} from './notification-source.cap.js'
export {
  ListRuleKindsInputSchema,
  ListSourceRulesInputSchema,
  notificationSourceCapability,
  RuleChangeResultSchema,
  RuleIssueSchema,
  RuleKindSchema,
  RuleTargetsSchema,
  SaveSourceRuleInputSchema,
  SourceRuleListSchema,
  SourceRuleSchema,
  TestSourceRuleInputSchema,
  UnreadableSourceRuleSchema,
} from './notification-source.cap.js'
export {
  type IOauthIntegrationProvider,
  type OauthIntegrationDescriptor,
  OauthIntegrationDescriptorSchema,
  oauthIntegrationCapability,
} from './oauth-integration.cap.js'
// analysis-pipeline + analysis-data-persistence caps removed in P12b —
// addon-pipeline-analytics owns post-detection refinement end-to-end
// (Track + per-kind events + media) via its own single cap. See
// pipeline-analytics.cap.ts. track-trail cap removed in P12a — trails
// are `track.positions[]` on the Track schema.
export {
  type AddRetrainFrameFromRecordingResult,
  AddRetrainFrameFromRecordingResultSchema,
  AnalyticsLtsSeriesSchema,
  type AudioEvent,
  type AudioEventDraft,
  AudioEventSchema,
  type AuditTracksMediaResult,
  type DetectionSource,
  DetectionSourceSchema,
  type DiscardBarProposal,
  DiscardBarProposalSchema,
  type DiscardedTrack,
  DiscardedTrackSchema,
  type DiscardInfo,
  DiscardInfoSchema,
  type DiscardLabel,
  DiscardLabelSchema,
  type DiscardReportRow,
  DiscardReportRowSchema,
  type DiscardRetrainPicture,
  DiscardRetrainPictureSchema,
  type DiscardScoreBin,
  DiscardScoreBinSchema,
  EVENT_DENSITY_BATCH_MAX,
  type EventDensityBucket,
  EventDensityBucketSchema,
  type EventDensityForDevice,
  EventDensityForDeviceSchema,
  type EventKind,
  type EventKindCategory,
  EventKindCategorySchema,
  type EventKindDescriptor,
  EventKindDescriptorSchema,
  type EventKindIcon,
  EventKindIconSchema,
  EventKindSchema,
  type EventKindsForDevice,
  EventKindsForDeviceSchema,
  type EventMediaKindBreakdown,
  type EventMediaKindFootprint,
  type EventPruneCounts,
  type EventStoreDeviceFootprint,
  type EventStoreFootprint,
  type IPipelineAnalyticsProvider,
  type KeyEvent,
  KeyEventSchema,
  type KeyEventsForDevice,
  type LabelAttribution,
  LabelAttributionSchema,
  type LabelledDiscardedTrack,
  LabelledDiscardedTrackSchema,
  type LabelTier,
  LabelTierSchema,
  type ListDiscardedTracksInput,
  LTS_SCOPE_CLASS_SEPARATOR,
  type LtsBucket,
  LtsBucketSchema,
  MAX_TRACK_DEBUG_NOTE_LEN,
  type MediaFile,
  type MediaFileBytes,
  type MediaFileInfo,
  MediaFileInfoSchema,
  type MediaFileKind,
  MediaFileKindEnum,
  type MediaFileRef,
  MediaFileRefSchema,
  MediaFileSchema,
  MOTION_TIMELINE_MAX_BOXES,
  MOTION_TIMELINE_SAMPLE_MS,
  type MotionEvent,
  type MotionEventDraft,
  MotionEventSchema,
  type MotionTimelineSample,
  MotionTimelineSampleSchema,
  type ObjectEvent,
  type ObjectEventDraft,
  ObjectEventSchema,
  occupancyScope,
  parseOccupancyScope,
  pipelineAnalyticsCapability,
  type RebuildObjectEmbeddingsRefusal,
  RebuildObjectEmbeddingsRefusalSchema,
  type RecentDiscardedTracksPage,
  type RecentDiscardedTracksQuery,
  type RecentTracksPage,
  RecentTracksPageSchema,
  type RecentTracksQuery,
  RecentTracksQueryInput,
  type RetrainAnnotation,
  type RetrainAnnotationDraft,
  RetrainAnnotationDraftSchema,
  RetrainAnnotationKindSchema,
  RetrainAnnotationSchema,
  type RetrainAnnotationSource,
  RetrainAnnotationSourceSchema,
  type RetrainArchiveResult,
  RetrainArchiveResultSchema,
  type RetrainArchiveTarget,
  RetrainArchiveTargetSchema,
  type RetrainAssistProfile,
  RetrainAssistProfileSchema,
  type RetrainAssistResult,
  RetrainAssistResultSchema,
  RetrainAssistSubjectSchema,
  type RetrainBoxReview,
  RetrainBoxReviewSchema,
  type RetrainCollection,
  type RetrainCollectionCreateResult,
  RetrainCollectionCreateResultSchema,
  type RetrainCollectionRenameResult,
  RetrainCollectionRenameResultSchema,
  RetrainCollectionSchema,
  RetrainCopyRefusalSchema,
  type RetrainCorpusFilter,
  RetrainCorpusFilterSchema,
  type RetrainCorpusKpi,
  type RetrainCorpusKpiCameraRow,
  RetrainCorpusKpiCameraRowSchema,
  RetrainCorpusKpiSchema,
  type RetrainCorpusPage,
  type RetrainCorpusPageFrame,
  RetrainCorpusPageFrameSchema,
  RetrainCorpusPageSchema,
  type RetrainCountActual,
  RetrainCountActualSchema,
  type RetrainCountVerdict,
  RetrainCountVerdictSchema,
  type RetrainDatasetSelection,
  RetrainDatasetSelectionSchema,
  type RetrainDatasetStats,
  RetrainDatasetStatsSchema,
  type RetrainDatasetVersion,
  RetrainDatasetVersionSchema,
  type RetrainDismissed,
  RetrainDismissedSchema,
  type RetrainExportFilter,
  RetrainExportFilterSchema,
  type RetrainExportLayout,
  RetrainExportLayoutSchema,
  type RetrainFrame,
  type RetrainFrameCandidate,
  RetrainFrameCandidateSchema,
  type RetrainFrameList,
  RetrainFrameListSchema,
  type RetrainFrameOrigin,
  RetrainFrameOriginSchema,
  type RetrainFrameReview,
  RetrainFrameReviewSchema,
  RetrainFrameSchema,
  type RetrainFrameSelection,
  RetrainFrameSelectionSchema,
  type RetrainFrameWorkState,
  RetrainFrameWorkStateSchema,
  type RetrainLlmAssistResult,
  RetrainLlmAssistResultSchema,
  type RetrainLlmProposal,
  RetrainLlmProposalSchema,
  type RetrainLlmReview,
  RetrainLlmReviewSchema,
  type RetrainMacroClass,
  RetrainMacroClassSchema,
  type RetrainOrigin,
  RetrainOriginSchema,
  type RetrainPipelineBox,
  RetrainPipelineBoxSchema,
  type RetrainReviewStatus,
  RetrainReviewStatusSchema,
  type RetrainStatus,
  RetrainStatusSchema,
  type RetrainTrack,
  RetrainTrackSchema,
  type RetrainTrainingCorpusResolveResult,
  RetrainTrainingCorpusResolveResultSchema,
  type RetrainTrainingCorpusSelection,
  RetrainTrainingCorpusSelectionSchema,
  type RetrainTransitionResult,
  RetrainTransitionResultSchema,
  type RetrainVerdict,
  RetrainVerdictSchema,
  type RetrainVerdictSubject,
  RetrainVerdictSubjectSchema,
  type RetrainVerdictValue,
  RetrainVerdictValueSchema,
  type ScoredObjectEvent,
  ScoredObjectEventSchema,
  type SensorEvent,
  SensorEventSchema,
  TRACK_FINDING_CODES,
  type Track,
  type TrackCascadeCounts,
  TrackCascadeCountsSchema,
  type TrackEnvelope,
  TrackEnvelopeSchema,
  TrackedDetectionSchema,
  type TrackFinding,
  type TrackFindingCode,
  type TrackFlags,
  type TrackFlagsPatch,
  TrackFlagsPatchSchema,
  TrackFlagsSchema,
  type TrackMediaAudit,
  type TrackNotification,
  type TrackNotificationArtifact,
  TrackNotificationArtifactSchema,
  TrackNotificationSchema,
  type TrackNotificationsResult,
  TrackNotificationsResultSchema,
  type TrackPlacement,
  TrackPlacementSchema,
  type TrackProjection,
  TrackProjectionSchema,
  TrackSchema,
  type TrackSource,
  TrackSourceSchema,
  type TrackState,
  TrackStateSchema,
  type TrackZoneFilter,
  TrackZoneFilterSchema,
  type TrainingExportDeviceTotals,
  TrainingExportDeviceTotalsSchema,
  type TrainingExportSummary,
  TrainingExportSummarySchema,
  type ZoneCrossing,
  type ZoneCrossingDirection,
  ZoneCrossingDirectionSchema,
  ZoneCrossingSchema,
} from './pipeline-analytics.cap.js'
export type {
  EffectiveTuning,
  EffectiveTuningInput,
  NativeCropRef,
  PipelineStepInputOutput,
  PipelineValidationIssue,
  PipelineValidationResult,
  SuppliedRootOutput,
} from './pipeline-executor.cap.js'
export {
  EffectiveTuningSchema,
  ModelSubstitutionSchema,
  NativeCropRefSchema,
  NormalizedRectSchema,
  PipelineDefaultStepSchema,
  PipelineEngineChoiceSchema,
  PipelineRunResultBridge,
  PipelineStepInputSchema,
  PipelineValidationIssueSchema,
  PipelineValidationResultSchema,
  pipelineExecutorCapability,
  SuppliedRootOutputSchema,
} from './pipeline-executor.cap.js'
export type {
  CameraAssignmentStatus,
  CameraAudioStatus,
  CameraBrokerProfile,
  CameraBrokerStatus,
  CameraDecoderStatus,
  CameraDetectionPhase,
  CameraDetectionProvisioning,
  CameraDetectionProvisioningState,
  CameraDetectionSource,
  CameraDetectionStatus,
  CameraMotionStatus,
  CameraRecordingMode,
  CameraRecordingStatus,
  CameraSourceStatus,
  CameraSourceStream,
  CameraStatus,
  CameraStatusDegradation,
  CameraStatusDegradationReason,
  CameraStatusStage,
  ClusterModelChoice,
  ClusterModelChoiceUnreadableReason,
  DiskReconcileJob,
  InferenceDeviceExclusionReason,
  IngestOwner,
  NodeInferenceDevice,
  NodeInferenceDevices,
  NodePlacementHealthEntry,
  NodePlacementIssue,
  NodePlacementIssueKind,
  OccupancyLookAnswer,
  OccupancyLookRefusal,
  OccupancyLookRequest,
  SetCameraSensorsInput,
  StepClusterMode,
  StepSwitchCell,
  StepSwitchMatrix,
} from './pipeline-orchestrator.cap.js'
export {
  AgentLoadSummarySchema,
  CameraAssignmentStatusSchema,
  CameraAudioStatusSchema,
  CameraBrokerProfileSchema,
  CameraBrokerStatusSchema,
  CameraDecoderStatusSchema,
  CameraDetectionPhaseSchema,
  CameraDetectionProvisioningSchema,
  CameraDetectionProvisioningStateSchema,
  CameraDetectionSourceSchema,
  CameraDetectionStatusSchema,
  CameraMotionStatusSchema,
  CameraRecordingModeSchema,
  CameraRecordingStatusSchema,
  CameraSourceStatusSchema,
  CameraSourceStreamSchema,
  CameraStatusDegradationReasonSchema,
  CameraStatusDegradationSchema,
  CameraStatusSchema,
  CameraStatusStageSchema,
  CapabilityBindingsSchema,
  CLUSTER_MODEL_CHOICE_UNREADABLE_REASONS,
  ClusterModelChoiceSchema,
  DiskReconcileJobSchema,
  GlobalMetricsSchema,
  INFERENCE_DEVICE_EXCLUSION_REASONS,
  InferenceDeviceExclusionReasonSchema,
  IngestOwnerSchema,
  NodePlacementHealthEntrySchema,
  NodePlacementIssueKindSchema,
  NodePlacementIssueSchema,
  OccupancyLookAnswerSchema,
  OccupancyLookRefusalSchema,
  OccupancyLookRequestSchema,
  PipelineAssignmentSchema,
  pipelineOrchestratorCapability,
  SetCameraSensorsInputSchema,
  StepClusterModeSchema,
  StepSwitchCellSchema,
  StepSwitchMatrixSchema,
} from './pipeline-orchestrator.cap.js'
export type {
  DetailParent,
  DetailResult,
  MotionSource,
  MotionSources,
  OccupancyBurstRefusal,
  ParkedFrameKind,
  ParkedTrackFrame,
  ParkRefusal,
  ParkTrackFrameResult,
  ReportMotionInput,
  RunDetailSubtreeInput,
  RunDetailSubtreeResult,
  RunnerFrameSource,
  RunnerInferenceDevice,
  RunnerJumpStepProvisioning,
  RunStatelessStepInput,
  RunStatelessStepResult,
  StatelessStepRefusal,
} from './pipeline-runner.cap.js'
export {
  DEVICE_ACTIVITY_UNAVAILABLE_DESCRIPTION,
  type DetectionSources,
  DetectionSourcesSchema,
  FrameLazyCountersSchema,
  FrameLazyMetricsSchema,
  MOTION_SOURCE_LABELS,
  MotionSourceEnum,
  MotionSourcesSchema,
  motionSourceLabel,
  type NativeCropBbox,
  NativeCropBboxSchema,
  type NativeCropCapResult,
  NativeCropResultSchema,
  OccupancyBurstRefusalSchema,
  ParkedFrameKindSchema,
  ParkedTrackFrameSchema,
  ParkRefusalSchema,
  ParkTrackFrameResultSchema,
  pipelineRunnerCapability,
  ReportMotionInputSchema,
  RunnerCameraConfigSchema,
  RunnerCameraDeviceUIFields,
  RunnerFrameSourceSchema,
  RunnerInferenceDeviceSchema,
  RunnerJumpStepProvisioningSchema,
  RunnerLocalLoadSchema,
  RunnerLocalMetricsSchema,
  type SessionTrigger,
  SessionTriggerSchema,
} from './pipeline-runner.cap.js'
export {
  type RawSecretMigrationInput,
  RawSecretMigrationInputSchema,
  type RawSecretMigrationReport,
  RawSecretMigrationReportSchema,
} from './raw-secret-migration.js'
export {
  type EntryKindInfo,
  EntryKindInfoSchema,
  type EntryView,
  EntryViewSchema,
  type IRecordEntriesProvider,
  recordEntriesCapability,
} from './record-entries.cap.js'
export {
  type DeclareKindResult,
  DeclareKindResultSchema,
  type IRecordsProvider,
  RecordBodySchema,
  RecordIdSchema,
  type RecordInput,
  RecordInputSchema,
  type RecordQueryInput,
  RecordQueryInputSchema,
  type RecordQueryResult,
  RecordQueryResultSchema,
  RecordSecretRefsSchema,
  type RecordTransactOp,
  RecordTransactOpSchema,
  type RecordView,
  RecordViewSchema,
  type RecordWhere,
  RecordWhereSchema,
  type RecordWhereValue,
  recordsCapability,
} from './records.cap.js'
export type {
  AudioClassifyOutcome,
  AudioNotClassifiedReason,
} from './schemas/detection-shared.js'
// ── Shared Schemas ───────────────────────────────────────────────────
export {
  AUDIO_NOT_CLASSIFIED_REASONS,
  AudioChunkInputSchema,
  AudioClassificationLabelSchema,
  AudioClassifyOutcomeSchema,
  AudioLevelSchema,
  BoundingBoxSchema,
  FrameInputSchema,
  SpatialDetectionSchema,
} from './schemas/detection-shared.js'
export {
  CameraMetricsSchema,
  CameraMetricsWithDeviceIdSchema,
  OrchestratorMetricsSchema,
} from './schemas/orchestrator-metrics.js'
export type {
  AudioStreamPick,
  CameraStream,
  CamProfile,
  CamStreamKind,
  DecodedAudioChunkWire,
  ProfileRtspEntry,
  ProfileSlot,
  ProfileSlotStatus,
  SubscribeAudioChunksInput,
  SubscribeAudioChunksResult,
} from './schemas/streaming-shared.js'
export {
  AudioChunkFormatSchema,
  AudioStreamPickSchema,
  BrokerStatsSchema,
  BrokerStatusSchema,
  CAM_PROFILE_ORDER,
  CameraStreamSchema,
  CamProfileSchema,
  CamStreamKindSchema,
  CamStreamResolutionSchema,
  DecodedAudioChunkSchema,
  DerivedEffectiveEncodeSchema,
  type DerivedEffectiveEncodeStats,
  type DerivedEncodePreview,
  DerivedEncodePreviewSchema,
  type DerivedSourceProbe,
  DerivedSourceProbeSchema,
  DerivedSourceRefSchema,
  FrameHandleSchema,
  makeProfileBrokerId,
  makeSourceBrokerId,
  type PreviewDerivedEncodeResult,
  PreviewDerivedEncodeResultSchema,
  ProfileRtspEntrySchema,
  ProfileSlotSchema,
  ProfileSlotStatusSchema,
  parseProfileBrokerId,
  StreamSourceEntrySchema,
  StreamSourceSchema,
  SubscribeAudioChunksInputSchema,
  SubscribeAudioChunksResultSchema,
  selectAssignedProfileSlots,
} from './schemas/streaming-shared.js'
export {
  buildEventKindDescriptor,
  EVENT_KIND_BY_CAP,
  EVENTFUL_CAP_NAMES,
  type SensorEventKindDescriptor,
} from './sensor-event-kinds.js'
export {
  type DesktopAppStatus,
  DesktopAppStatusSchema,
  type ImageContract,
  ImageContractSchema,
  type ImageContractState,
  ImageContractStateSchema,
  type InstallDesktopUpdateReason,
  InstallDesktopUpdateReasonSchema,
  type InstallDesktopUpdateResult,
  InstallDesktopUpdateResultSchema,
  type IServerManagementProvider,
  type LaunchOverrides,
  type RunnerBootCheck,
  RunnerBootCheckSchema,
  type RunnerRefusal,
  RunnerRefusalSchema,
  type ServerBootMode,
  ServerBootModeSchema,
  type ServerPackageStatus,
  ServerPackageStatusSchema,
  type ServerRollbackInfo,
  ServerRollbackInfoSchema,
  type ServerUpdateActionResult,
  ServerUpdateActionResultSchema,
  type ServerUpdateCheckResult,
  ServerUpdateCheckResultSchema,
  type ServerUpdateOutcome,
  ServerUpdateOutcomeSchema,
  type ServerUpdateState,
  ServerUpdateStateSchema,
  type SetLaunchOverridesInput,
  type SetLaunchOverridesResult,
  serverManagementCapability,
  type UpdateBlocker,
  UpdateBlockerSchema,
  type WrapperEvidence,
  WrapperEvidenceSchema,
  type WrapperIdentity,
  WrapperIdentitySchema,
  type WrapperKind,
  WrapperKindSchema,
} from './server-management.cap.js'
export type {
  IServiceSourceProvider,
  ServiceRunAnswer,
  ServiceSourceItems,
  SourceListAnswer,
  SourceListRef,
  SourceServiceItem,
  SourceValueAnswer,
  SourceValueRef,
} from './service-source.cap.js'
export {
  ServiceRunAnswerSchema,
  ServiceSourceItemsSchema,
  SourceListAnswerSchema,
  SourceListRefSchema,
  SourceServiceItemSchema,
  SourceValueAnswerSchema,
  SourceValueRefSchema,
  serviceSourceCapability,
} from './service-source.cap.js'
export type {
  IServicesProvider,
  ServiceCatalog,
  ServiceItem,
  ServiceItemsAnswer,
  ServiceRunRefusal,
  ServiceRunResult,
} from './services.cap.js'
export {
  SERVICES_OWNER_READER,
  ServiceCatalogSchema,
  ServiceItemSchema,
  ServiceItemsAnswerSchema,
  ServiceRunRefusalSchema,
  ServiceRunResultSchema,
  servicesCapability,
} from './services.cap.js'
export {
  type BulkRecord,
  BulkRecordSchema,
  type CollectionColumn,
  CollectionColumnSchema,
  type CollectionIndex,
  CollectionIndexSchema,
  DATA_STORE_DATABASES,
  type DataStoreDatabase,
  DataStoreDatabaseSchema,
  type DeclareCollectionInput,
  DeclareCollectionInputSchema,
  type ISettingsStoreProvider,
  type MutationFilter,
  MutationFilterSchema,
  QueryFilterSchema,
  SettingsRecordSchema,
  type SettingsStoreClient,
  settingsStoreCapability,
} from './settings-store.cap.js'
export type { ISmtpProvider } from './smtp-provider.cap.js'
export {
  SendEmailInputSchema,
  SendEmailResultSchema,
  SmtpStatusSchema,
  smtpProviderCapability,
} from './smtp-provider.cap.js'
export {
  type ISnapshotOrchestrator,
  SnapshotImageSchema,
  snapshotCapability,
} from './snapshot.cap.js'
export type { RuleDevices, SettingsOfKind } from './source-rule-devices.js'
export { ruleDevicesOf, unknownConfigFields } from './source-rule-devices.js'
export type { ISsoBridgeProvider } from './sso-bridge.cap.js'
export { SsoBridgeClaimsSchema, ssoBridgeCapability } from './sso-bridge.cap.js'
// ── Infrastructure ───────────────────────────────────────────────────
export {
  type IStorageCapProvider,
  StorageLocationTypeSchema,
  storageCapability,
} from './storage.cap.js'
export {
  type IStorageAdminProvider,
  type StaleDataReport,
  StaleDataReportSchema,
  type StaleKindFinding,
  StaleKindFindingSchema,
  type StaleSettingsKeyFinding,
  StaleSettingsKeyFindingSchema,
  type StorageKind,
  StorageKindSchema,
  type StorageTable,
  StorageTableSchema,
  storageAdminCapability,
} from './storage-admin.cap.js'
export {
  type EvictableUsage,
  type EvictResult,
  type IStorageEvictableProvider,
  storageEvictableCapability,
} from './storage-evictable.cap.js'
export {
  type IStorageMigrationProvider,
  storageMigrationCapability,
} from './storage-migration.cap.js'
export {
  type IStorageOccupancyProvider,
  type StorageOccupancyReport,
  StorageOccupancyReportSchema,
  storageOccupancyCapability,
} from './storage-occupancy.cap.js'
export {
  AbortUploadInputSchema as StorageAbortUploadInputSchema,
  BeginDownloadInputSchema as StorageBeginDownloadInputSchema,
  BeginDownloadResultSchema as StorageBeginDownloadResultSchema,
  BeginUploadInputSchema as StorageBeginUploadInputSchema,
  BeginUploadResultSchema as StorageBeginUploadResultSchema,
  EndDownloadInputSchema as StorageEndDownloadInputSchema,
  FinalizeUploadInputSchema as StorageFinalizeUploadInputSchema,
  type IStorageProviderImpl,
  ProviderInfoSchema as StorageProviderInfoSchema,
  ReadChunkInputSchema as StorageReadChunkInputSchema,
  storageProviderCapability,
  TestLocationResultSchema as StorageTestLocationResultSchema,
  WriteChunkInputSchema as StorageWriteChunkInputSchema,
} from './storage-provider.cap.js'
export type {
  AudioCodecTarget,
  BrokerAudioClient,
  BrokerClients,
  BrokerConsumerAttribution,
  BrokerConsumerKind,
  BrokerEncodedClient,
  BrokerRtspClient,
  DeviceConsumer,
  GetStreamWithCodecInput,
  HlsRelayOfferInput,
  HlsRelayOfferReply,
  HlsRelayRefusalReason,
  JpegRelayOfferInput,
  JpegRelayOfferReply,
  JpegRelayRefusalReason,
  LiveViewerCount,
  PlaceholderReason,
  RtpSource,
  VideoCodecTarget,
} from './stream-broker.cap.js'
// ── Streaming ────────────────────────────────────────────────────────
export {
  BrokerAudioClientSchema,
  BrokerClientsSchema,
  BrokerConsumerAttributionSchema,
  BrokerConsumerKindSchema,
  BrokerEncodedClientSchema,
  BrokerRtspClientSchema,
  DeviceConsumerSchema,
  type EgressEncode,
  EgressEncodeSchema,
  type EgressRateControl,
  EgressRateControlSchema,
  type EgressTranscode,
  type EgressTranscodeRequest,
  EgressTranscodeRequestSchema,
  EgressTranscodeSchema,
  type EventMediaArtifact,
  EventMediaArtifactSchema,
  type EventMediaAudioOmitted,
  EventMediaAudioOmittedSchema,
  type EventMediaCoverage,
  EventMediaCoverageSchema,
  type EventMediaKind,
  EventMediaKindSchema,
  type EventMediaProduction,
  EventMediaProductionSchema,
  GetStreamWithCodecInputSchema,
  HLS_RELAY_PURPOSE,
  HLS_RELAY_REFUSAL_REASONS,
  HlsRelayOfferInputSchema,
  HlsRelayOfferReplySchema,
  HlsRelayRefusalReasonSchema,
  JPEG_RELAY_PURPOSE,
  JPEG_RELAY_REFUSAL_REASONS,
  JpegRelayOfferInputSchema,
  JpegRelayOfferReplySchema,
  JpegRelayRefusalReasonSchema,
  LiveViewerCountSchema,
  PlaceholderReasonSchema,
  RtpSourceSchema,
  RtspRestreamEntrySchema,
  type StreamBrokerClient,
  type StreamFormat,
  StreamFormatSchema,
  streamBrokerCapability,
} from './stream-broker.cap.js'
export {
  type IStreamSignalsProvider,
  type StreamSignal,
  StreamSignalSchema,
  type StreamSignalsStatus,
  StreamSignalsStatusSchema,
  streamSignalsCapability,
} from './stream-signals.cap.js'
export {
  type ITerminalSessionProvider,
  type TerminalOutputBatch,
  TerminalOutputBatchSchema,
  type TerminalOutputEvent,
  TerminalOutputEventSchema,
  type TerminalProfileInfo,
  TerminalProfileInfoSchema,
  type TerminalSessionInfo,
  TerminalSessionInfoSchema,
  terminalSessionCapability,
} from './terminal-session.cap.js'
export {
  type ITimedRunProvider,
  type TimedOffRelease,
  TimedOffReleaseSchema,
  type TimedRunActuator,
  TimedRunActuatorSchema,
  type TimedRunLimit,
  type TimedRunOptions,
  TimedRunOptionsSchema,
  type TimedRunQuickRun,
  TimedRunQuickRunSchema,
  type TimedRunRefusal,
  TimedRunRefusalSchema,
  type TimedRunResult,
  TimedRunResultSchema,
  type TimedRunSettingsPatch,
  TimedRunSettingsPatchSchema,
  type TimedRunStatus,
  TimedRunStatusSchema,
  type TimedRunUnit,
  TimedRunUnitSchema,
  type TimedTurnOnResult,
  TimedTurnOnResultSchema,
  timedRunCapability,
  timedRunLimitOf,
  timedRunMaxIn,
  timedRunQuickRun,
  timedRunRemaining,
  timedRunSeconds,
} from './timed-run.cap.js'
export type { ITurnProvider } from './turn-provider.cap.js'
export { TurnServerSchema, turnProviderCapability } from './turn-provider.cap.js'
export type {
  IUserPasskeysProvider,
  PasskeyStatus,
  PasskeySummary,
  RpIdChangePreview,
  RpIdChangeUserImpact,
} from './user-passkeys.cap.js'
export {
  PasskeyStatusSchema,
  PasskeySummarySchema,
  RpIdChangePreviewSchema,
  userPasskeysCapability,
} from './user-passkeys.cap.js'
export type { IVectorStoreProvider } from './vector-store.cap.js'
export {
  isVectorIndexDimConflict,
  VECTOR_INDEX_DIM_CONFLICT,
  VectorDeclareIndexInputSchema,
  VectorDeleteByFilterInputSchema,
  VectorDeleteInputSchema,
  VectorDeleteResultSchema,
  type VectorFilter,
  VectorFilterSchema,
  VectorGetInputSchema,
  VectorGetResultSchema,
  type VectorItem,
  VectorItemSchema,
  type VectorMatch,
  VectorMatchSchema,
  type VectorMetadata,
  VectorMetadataSchema,
  type VectorMetric,
  VectorMetricSchema,
  VectorQueryInputSchema,
  VectorQueryResultSchema,
  VectorStatsInputSchema,
  VectorStatsResultSchema,
  VectorUpsertInputSchema,
  VectorUpsertResultSchema,
  vectorIndexDimConflictError,
  vectorStoreCapability,
} from './vector-store.cap.js'
export type {
  Clip,
  ClipBytes,
  ClipBytesOffer,
  ClipPlayback,
  ClipPlaybackOptions,
  ClipSource,
  ClipSourceAvailability,
  ClipStillDisposition,
  ClipStillRefusalCode,
  ClipStreamAudio,
  ClipStreamAudioReason,
  ClipStreamDial,
  ClipWake,
  IVideoclipsProvider,
} from './videoclips.cap.js'
export {
  CLIP_BROKER_PACED_RATES,
  CLIP_PLAYBACK_OPTIONS,
  CLIP_REALTIME_SOURCE_RATES,
  CLIP_REASON_HEADER_MAX,
  CLIP_STILL_DISPOSITION_HEADER,
  CLIP_STILL_REASON_CODE_HEADER,
  CLIP_STILL_REASON_HEADER,
  CLIP_STREAM_SOURCE_RATES,
  CLIP_STREAM_START_HEADER,
  CLIP_STREAM_TRANSPORT_HEADER,
  ClipBytesOfferSchema,
  ClipBytesSchema,
  ClipPlaybackOptionsSchema,
  ClipPlaybackSchema,
  ClipSchema,
  ClipSourceAvailabilitySchema,
  ClipSourceSchema,
  ClipStillDispositionSchema,
  ClipStillRefusalCodeSchema,
  ClipStreamAudioReasonSchema,
  ClipStreamAudioSchema,
  ClipStreamDialSchema,
  ClipWakeSchema,
  clipReasonHeaderValue,
  MAX_CLIP_EVENT_IDS,
  MAX_CLIP_LABELS,
  VIDEOCLIPS_MAX_OFFER_BYTES,
  VIDEOCLIPS_MAX_READ_BYTES,
  videoclipsCapability,
} from './videoclips.cap.js'
export {
  buildViewerLink,
  DOMINEVO_APP_LINK_ORIGIN,
  HUB_VIEWER_MOUNT,
  isAppLinkBase,
  type NotificationLinkEndpoint,
  pickAppLinkHub,
  toAppLinkHubOrigin,
  type ViewerDestination,
  type ViewerLinkBase,
  type ViewerLinkForm,
  type ViewerLinkInput,
  viewerLinkBaseOf,
} from './viewer-link-url.js'
export type { IViewerUiProvider } from './viewer-ui.cap.js'
export { viewerUiCapability } from './viewer-ui.cap.js'
export {
  type RecentWebrtcConnectFailure,
  recentWebrtcConnectFailureSchema,
} from './webrtc-connect-failure.js'
export {
  type IWebrtcSessionProvider,
  WEBRTC_CLIMB_HOLD_CODES,
  WEBRTC_TRY_BLOCKERS,
  type WebrtcClientHints,
  type WebrtcClientNetwork,
  type WebrtcClimbHold,
  type WebrtcClimbHoldCode,
  WebrtcClimbHoldSchema,
  type WebrtcConnectCause,
  type WebrtcConnectFailure,
  type WebrtcLadderDecision,
  WebrtcLadderDecisionSchema,
  type WebrtcNetworkPosition,
  type WebrtcSessionDebug,
  WebrtcSessionDebugSchema,
  type WebrtcStreamChoice,
  WebrtcStreamChoiceSchema,
  type WebrtcStreamTarget,
  WebrtcStreamTargetSchema,
  type WebrtcTierFailure,
  WebrtcTierFailureSchema,
  type WebrtcTryBlocker,
  webrtcClientHintsSchema,
  webrtcClientNetworkSchema,
  webrtcConnectCauseSchema,
  webrtcConnectFailureSchema,
  webrtcNetworkPositionSchema,
  webrtcSessionCapability,
} from './webrtc-session.cap.js'

// scene-intelligence cap removed in P12a — no provider was ever registered
// and no admin UI/addon consumer. If scene queries come back, reintroduce
// as part of the future embedding addon.

export * from '../notification/category.js'
export * from '../notification/face.js'
export * from '../notification/group-posts.js'
export * from '../notification/mute.js'
export * from '../notification/own-groups.js'
export * from '../notification/own-notifiers.js'
export * from '../notification/person-notifier-policy.js'
export {
  type AccessoriesStatus,
  AccessoriesStatusSchema,
  accessoriesCapability,
  type IAccessoriesProvider,
} from './accessories.cap.js'
export {
  type AccountQuota,
  AccountQuotaSchema,
  type AccountQuotaState,
  AccountQuotaStateSchema,
  type ObservedQuota,
  ObservedQuotaSchema,
  type QuotaCounts,
  QuotaCountsSchema,
  type QuotaReset,
  QuotaResetSchema,
  type QuotaWindow,
  QuotaWindowSchema,
} from './account-quota.js'
export {
  actionSourceCapability,
  type IActionSourceProvider,
} from './action-source.cap.js'
export {
  type ActionLinks,
  ActionLinksSchema,
  type ActionLinksSetInput,
  ActionLinksSetInputSchema,
  actionsCapability,
  type IActionsProvider,
} from './actions.cap.js'
export {
  ACTION_QUEUED_WAIT_MAX_MS,
  ACTION_RUN_MAX_MS,
  ACTION_RUN_TIMEOUT_MS,
  ACTION_RUN_TRANSPORT_MARGIN_MS,
  actionWaitTotalMs,
} from './actions-timeouts.js'
export {
  AddonAutoUpdateSchema,
  AddonListItemSchema,
  type AddonSearchResult,
  AutoUpdateSettingsSchema,
  addonsCapability,
  type BulkUpdateItem,
  type BulkUpdateItemStatus,
  type BulkUpdatePhase,
  type BulkUpdateState,
  CustomActionInputSchema,
  type IAddonsProvider,
  InstalledPackageSchema,
  LogStreamEntrySchema,
  type PackageInstallation,
  PackageInstallationSchema,
  type PackageInstallations,
  PackageInstallationsSchema,
  PackageUpdateSchema,
  PackageVersionInfoSchema,
  SearchResultSchema,
  type UninstallNodeOutcome,
  UninstallNodeOutcomeSchema,
  type UninstallNodeResult,
  UninstallNodeResultSchema,
  type UninstallPackageResult,
  UninstallPackageResultSchema,
} from './addons.cap.js'
export type {
  AddressRoleCardinality,
  AddressRoleDecl,
  AddressRoleFollow,
  IAddressRoleSourceProvider,
} from './address-role-source.cap.js'
export {
  AddressRoleCardinalitySchema,
  AddressRoleDeclSchema,
  AddressRoleFollowSchema,
  addressRoleSourceCapability,
} from './address-role-source.cap.js'
export {
  AI_ABILITIES,
  AI_CHOICE_ABILITIES,
  AI_FEATURE_WORDS,
  AI_PROFILE_ABILITIES,
  type AiAbility,
  type AiAbilityOrigin,
  AiAbilityOriginSchema,
  type AiAbilityState,
  AiAbilityStateSchema,
  type AiAbilityTest,
  AiAbilityTestSchema,
  type AiAbilityWord,
  AiAbilityWordSchema,
  type AiChoiceAbility,
  type AiFeatureWord,
  type AiModelRef,
  AiModelRefSchema,
  type AiProfileAbility,
  AiProfileAbilitySchema,
  abilitiesOf,
  abilityIsOn,
  afterTest,
  instanceOfRef,
  mayBeSwitchedOn,
  modelRefOf,
  onAnotherModel,
  withAbility,
} from './ai-abilities.js'
export {
  AI_ACTION_DESCRIPTION_MAX_CHARS,
  type AiActionAvailability,
  AiActionAvailabilitySchema,
  type AiActionDescriptor,
  AiActionDescriptorSchema,
  type AiActionEntityKind,
  AiActionEntityKindSchema,
  type AiActionInput,
  AiActionInputSchema,
  type AiActionResult,
  AiActionResultSchema,
  type AiActionStep,
  AiActionStepSchema,
  type AiActionUnavailableReason,
  AiActionUnavailableReasonSchema,
  aiActionsCapability,
  type IAiActionsProvider,
} from './ai-actions.cap.js'
export {
  AI_ASSIST_FEATURE,
  AI_ASSIST_HOME_LEFT_OUT,
  AI_ASSIST_MAX_DESTINATIONS,
  AI_ASSIST_MAX_OFFERED_DESTINATIONS,
  AI_ASSIST_POLICY_DEFAULTS,
  type AiAssistAutomatic,
  AiAssistAutomaticSchema,
  type AiAssistAvailability,
  AiAssistAvailabilitySchema,
  type AiAssistCandidate,
  AiAssistCandidateSchema,
  type AiAssistCapabilities,
  AiAssistCapabilitiesSchema,
  type AiAssistChat,
  type AiAssistChatDestination,
  AiAssistChatDestinationSchema,
  type AiAssistChatImageLimits,
  AiAssistChatImageLimitsSchema,
  type AiAssistChatImages,
  AiAssistChatImagesSchema,
  type AiAssistChatLook,
  AiAssistChatLookSchema,
  type AiAssistChatLooks,
  AiAssistChatLooksSchema,
  type AiAssistChatModel,
  AiAssistChatModelSchema,
  AiAssistChatSchema,
  type AiAssistChoice,
  AiAssistChoiceSchema,
  type AiAssistChoices,
  AiAssistChoicesSchema,
  type AiAssistConsentDestination,
  AiAssistConsentDestinationSchema,
  type AiAssistConsentNeeded,
  AiAssistConsentNeededSchema,
  type AiAssistDestination,
  type AiAssistDestinationMark,
  AiAssistDestinationMarkSchema,
  AiAssistDestinationSchema,
  type AiAssistFailure,
  AiAssistFailureSchema,
  type AiAssistGenerateDone,
  AiAssistGenerateDoneSchema,
  type AiAssistGenerateInput,
  AiAssistGenerateInputSchema,
  type AiAssistGenerateResult,
  AiAssistGenerateResultSchema,
  type AiAssistHomeConsent,
  type AiAssistHomeConsentAnswer,
  AiAssistHomeConsentAnswerSchema,
  AiAssistHomeConsentSchema,
  type AiAssistHomeLeftOut,
  type AiAssistLanguage,
  AiAssistLanguageSchema,
  type AiAssistLimits,
  AiAssistLimitsSchema,
  type AiAssistModelId,
  AiAssistModelIdSchema,
  type AiAssistModelName,
  AiAssistModelNameSchema,
  type AiAssistPeopleUsageRow,
  AiAssistPeopleUsageRowSchema,
  type AiAssistPolicy,
  AiAssistPolicySchema,
  type AiAssistPolicyView,
  AiAssistPolicyViewSchema,
  type AiAssistPolicyWrite,
  type AiAssistPolicyWriteResult,
  AiAssistPolicyWriteResultSchema,
  AiAssistPolicyWriteSchema,
  type AiAssistProfileVerdict,
  AiAssistProfileVerdictSchema,
  type AiAssistReach,
  AiAssistReachSchema,
  type AiAssistSetChoiceResult,
  AiAssistSetChoiceResultSchema,
  type AiAssistTranslateDone,
  AiAssistTranslateDoneSchema,
  type AiAssistTranslateInput,
  AiAssistTranslateInputSchema,
  type AiAssistTranslateResult,
  AiAssistTranslateResultSchema,
  type AiAssistVerdict,
  AiAssistVerdictSchema,
  aiAssistCapability,
  type IAiAssistProvider,
} from './ai-assist.cap.js'
export {
  AI_SCHEMA_MAX_ITEMS,
  AI_SCHEMA_MAX_PROPERTIES,
  AI_SCHEMA_MAX_STRING,
  AI_SCHEMA_VIOLATIONS,
  type AiJsonSchemaDocument,
  type AiJsonValue,
  AiJsonValueSchema,
  AiSchema,
  type AiSchemaArray,
  AiSchemaArraySchema,
  type AiSchemaLeaf,
  type AiSchemaLeafObject,
  AiSchemaLeafObjectSchema,
  AiSchemaLeafSchema,
  type AiSchemaNode,
  AiSchemaNodeSchema,
  type AiSchemaValidation,
  type AiSchemaViolation,
  toJsonSchema,
  validateAgainstAiSchema,
} from './ai-assist-schema.js'
export {
  AI_OWN_MAX_MODELS,
  AI_OWN_MAX_SERVICES,
  AI_OWN_STATES,
  type AiOwnAccount,
  type AiOwnAccountInput,
  AiOwnAccountInputSchema,
  AiOwnAccountSchema,
  type AiOwnAccounts,
  AiOwnAccountsSchema,
  type AiOwnAddInput,
  AiOwnAddInputSchema,
  type AiOwnAddResult,
  AiOwnAddResultSchema,
  type AiOwnFoundModel,
  AiOwnFoundModelSchema,
  type AiOwnKeyChange,
  type AiOwnKeyChangeInput,
  AiOwnKeyChangeInputSchema,
  AiOwnKeyChangeSchema,
  type AiOwnKeyInput,
  AiOwnKeyInputSchema,
  type AiOwnKeyRefusal,
  AiOwnKeyRefusalSchema,
  AiOwnKeySchema,
  type AiOwnKeyTest,
  AiOwnKeyTestSchema,
  type AiOwnModel,
  AiOwnModelSchema,
  type AiOwnOverview,
  type AiOwnOverviewPerson,
  AiOwnOverviewPersonSchema,
  AiOwnOverviewSchema,
  type AiOwnPassedOver,
  AiOwnPassedOverSchema,
  type AiOwnRefusal,
  AiOwnRefusalSchema,
  type AiOwnRetryResult,
  AiOwnRetryResultSchema,
  type AiOwnService,
  AiOwnServiceSchema,
  type AiOwnState,
  AiOwnStateSchema,
  type AiOwnUpdateInput,
  AiOwnUpdateInputSchema,
  type AiOwnUpdateResult,
  AiOwnUpdateResultSchema,
} from './ai-own-accounts.js'
export {
  type AirQualitySensorStatus,
  AirQualitySensorStatusSchema,
  airQualitySensorCapability,
  type IAirQualitySensorProvider,
} from './air-quality-sensor.cap.js'
export {
  type AlarmArmMode,
  AlarmArmModeSchema,
  type AlarmPanelStatus,
  AlarmPanelStatusSchema,
  type AlarmState,
  AlarmStateSchema,
  alarmPanelCapability,
  type IAlarmPanelProvider,
} from './alarm-panel.cap.js'
export {
  type AmbientLightSensorStatus,
  AmbientLightSensorStatusSchema,
  ambientLightSensorCapability,
  type IAmbientLightSensorProvider,
} from './ambient-light-sensor.cap.js'
export { artifactsCapability, type IArtifactsProvider } from './artifacts.cap.js'
export {
  type AudioClassSummary,
  AudioClassSummarySchema,
  type AudioMetricsHistory,
  type AudioMetricsHistoryPoint,
  AudioMetricsHistoryPointSchema,
  AudioMetricsHistorySchema,
  type AudioMetricsSnapshot,
  AudioMetricsSnapshotSchema,
  audioMetricsCapability,
  type IAudioMetricsProvider,
} from './audio-metrics.cap.js'
export {
  type AutomationControlStatus,
  AutomationControlStatusSchema,
  automationControlCapability,
  type IAutomationControlProvider,
} from './automation-control.cap.js'
export {
  type BatteryStatus,
  BatteryStatusSchema,
  batteryCapability,
  type IBatteryProvider,
} from './battery.cap.js'
export {
  type BinaryStatus,
  BinaryStatusSchema,
  binaryCapability,
  type IBinaryProvider,
} from './binary.cap.js'
export {
  type BrightnessStatus,
  BrightnessStatusSchema,
  brightnessCapability,
  type IBrightnessProvider,
} from './brightness.cap.js'
// HA-targeted actuator caps (Phase C4 — fire-only button)
export { buttonCapability, type IButtonProvider } from './button.cap.js'
export {
  CALENDAR_DIGEST_ADOPTION_CALLER,
  type CalendarDigestAdoptInput,
  CalendarDigestAdoptInputSchema,
  type CalendarDigestAdoptOutput,
  CalendarDigestAdoptOutputSchema,
  calendarDigestAdoptionCapability,
  type ICalendarDigestAdoptionProvider,
  isCalendarDigestAdoptionCaller,
} from './calendar-digest-adoption.cap.js'
export {
  CALENDAR_NOTIFICATIONS_FOLLOWED_MAX,
  type CalendarAllDayTime,
  CalendarAllDayTimeSchema,
  DEFAULT_CALENDAR_ALL_DAY_TIME,
  defaultCalendarNotifications,
  type FollowedCalendar,
  FollowedCalendarSchema,
  type MyCalendarNotifications,
  MyCalendarNotificationsSchema,
} from './calendar-reminder-settings.js'
export type {
  CalendarCreateEventInput,
  CalendarDeleteEventInput,
  CalendarEvent,
  CalendarEventDraft,
  CalendarEventUpdateDraft,
  CalendarGetEventInput,
  CalendarGetEventResult,
  CalendarInfo,
  CalendarListEventsCheckedResult,
  CalendarListEventsInput,
  CalendarLocalSpan,
  CalendarMoveLoss,
  CalendarReminder,
  CalendarSourceKind,
  CalendarSourceMoveInput,
  CalendarSourceMoveRefusalReason,
  CalendarSourceMoveResult,
  CalendarUnread,
  CalendarUpdateEventInput,
  CalendarWriteOp,
  CalendarWriteRefusalReason,
  CalendarWriteResult,
  ICalendarSourceProvider,
} from './calendar-source.cap.js'
export {
  CALENDAR_REMINDER_MAX_MINUTES,
  CALENDAR_REMINDERS_MAX,
  CalendarCreateEventInputSchema,
  CalendarDeleteEventInputSchema,
  CalendarEventDraftSchema,
  CalendarEventSchema,
  CalendarEventUpdateDraftSchema,
  CalendarGetEventInputSchema,
  CalendarGetEventResultSchema,
  CalendarInfoSchema,
  CalendarListEventsCheckedResultSchema,
  CalendarListEventsInputSchema,
  CalendarMoveLossSchema,
  CalendarReminderSchema,
  CalendarSourceKindSchema,
  CalendarSourceMoveInputSchema,
  CalendarSourceMoveRefusalReasonSchema,
  CalendarSourceMoveResultSchema,
  CalendarUnreadSchema,
  CalendarUpdateEventInputSchema,
  CalendarWriteOpSchema,
  CalendarWriteRefusalReasonSchema,
  CalendarWriteResultSchema,
  calendarEventLocalSpan,
  calendarEventOnLocalDay,
  calendarSourceCapability,
} from './calendar-source.cap.js'
export type {
  CalendarTableError,
  ImportedCalendarRow,
  ParsedCalendarTable,
} from './calendar-table.js'
export {
  CalendarTableErrorSchema,
  ImportedCalendarRowSchema,
  parseCalendarTable,
  parseCsvText,
} from './calendar-table.js'
export type {
  CalendarColor,
  CalendarEntry,
  CalendarImportEventsInput,
  CalendarImportEventsResult,
  CalendarPreferenceEntry,
  CalendarPreferences,
  CalendarSetPreferenceInput,
  ICalendarsProvider,
} from './calendars.cap.js'
export {
  CalendarColorSchema,
  CalendarEntrySchema,
  CalendarImportEventsInputSchema,
  CalendarImportEventsResultSchema,
  CalendarPreferenceEntrySchema,
  CalendarPreferencesSchema,
  CalendarSetPreferenceInputSchema,
  calendarsCapability,
  IMPORTED_CALENDAR_MAX_ROWS,
} from './calendars.cap.js'
export {
  CALENDARS_EDIT_FEATURE,
  type CalendarMoveEventInput,
  CalendarMoveEventInputSchema,
  type CalendarMoveFollowUp,
  CalendarMoveFollowUpSchema,
  type CalendarMoveRefusalReason,
  CalendarMoveRefusalReasonSchema,
  type CalendarMoveResult,
  CalendarMoveResultSchema,
  calendarsEditCapability,
  type ICalendarsEditProvider,
} from './calendars-edit.cap.js'
export {
  CALENDARS_READ_MAX_RANGE_DAYS,
  CALENDARS_READ_RANGE_ERROR_CODE,
  CALENDARS_VIEW_FEATURE,
  type CalendarsReadCheckedResult,
  CalendarsReadCheckedResultSchema,
  calendarsReadCapability,
  type ICalendarsReadProvider,
} from './calendars-read.cap.js'
export {
  type CameraCredentials,
  CameraCredentialsSchema,
  type CameraCredentialsStatus,
  CameraCredentialsStatusSchema,
  cameraCredentialsCapability,
  type ICameraCredentialsProvider,
} from './camera-credentials.cap.js'
export {
  cameraGridLayoutCapability,
  type GridLayoutCell,
  type GridLayoutPatch,
  GridLayoutPatchSchema,
  type GridLayoutView,
  GridLayoutViewSchema,
  type GridNormalizedRect,
  type GridProfileOffer,
  type ICameraGridLayoutProvider,
  type ICameraGridLayoutSettingsProvider,
} from './camera-grid-layout.cap.js'
export {
  type CarbonMonoxideStatus,
  CarbonMonoxideStatusSchema,
  carbonMonoxideCapability,
  type ICarbonMonoxideProvider,
} from './carbon-monoxide.cap.js'
export {
  type ClimateAction,
  ClimateActionSchema,
  type ClimateControlStatus,
  ClimateControlStatusSchema,
  climateControlCapability,
  type HvacMode,
  HvacModeSchema,
  type IClimateControlProvider,
} from './climate-control.cap.js'
export {
  CLIMATE_WINDOW_ALERT_MINUTES_DEFAULT,
  CLIMATE_WINDOW_CONTACTS_MAX,
  type ClimateWindowContactsResult,
  ClimateWindowContactsResultSchema,
  type ClimateWindowMinutesResult,
  ClimateWindowMinutesResultSchema,
  climateWindowCapability,
  type IClimateWindowProvider,
  type WindowAlertMinutes,
  WindowAlertMinutesSchema,
  type WindowContacts,
  WindowContactsSchema,
} from './climate-window.cap.js'
// HA-targeted actuator caps (Phase C1)
export {
  type ColorHsvTriplet,
  type ColorInput,
  type ColorRgbTriplet,
  type ColorStatus,
  ColorStatusSchema,
  colorCapability,
  type IColorProvider,
  parseColorInput,
} from './color.cap.js'
export {
  type ConnectivityStatus,
  ConnectivityStatusSchema,
  connectivityCapability,
  type IConnectivityProvider,
} from './connectivity.cap.js'
export {
  type ConsumableForm,
  ConsumableFormSchema,
  type ConsumableItem,
  ConsumableItemSchema,
  type ConsumableKind,
  ConsumableKindSchema,
  type ConsumableLevel,
  ConsumableLevelSchema,
  type ConsumableRemaining,
  type ConsumableRemainingKind,
  ConsumableRemainingKindSchema,
  ConsumableRemainingSchema,
  type ConsumableStatus,
  ConsumableStatusSchema,
  type ConsumablesStatus,
  ConsumablesStatusSchema,
  consumableFormOf,
  consumableKindOf,
  consumablesCapability,
  type IConsumablesProvider,
} from './consumables.cap.js'
// HA-targeted binary sensor cap family (Phase B1)
export {
  type ContactStatus,
  ContactStatusSchema,
  contactCapability,
  type IContactProvider,
} from './contact.cap.js'
// HA-targeted actuator caps (Phase C3)
export {
  type ControlKind,
  ControlKindSchema,
  type ControlSetValueInput,
  type ControlStatus,
  ControlStatusSchema,
  controlCapability,
  type IControlProvider,
} from './control.cap.js'
export {
  resolveSelectStep,
  type SelectStepDirection,
  selectNavigationMethods,
} from './control-select-navigation.js'
// HA-targeted actuator caps (Phase C2)
export {
  type CoverState,
  CoverStateSchema,
  type CoverStatus,
  CoverStatusSchema,
  coverCapability,
  type ICoverProvider,
} from './cover.cap.js'
// ── Dashboards ──────────────────────────────────────────────────────
export {
  DASHBOARDS_FEATURE,
  type Dashboard,
  type DashboardAccess,
  DashboardAccessSchema,
  type DashboardCondition,
  DashboardConditionSchema,
  type DashboardCreateResult,
  DashboardCreateResultSchema,
  type DashboardDeleteResult,
  DashboardDeleteResultSchema,
  type DashboardDuplicateResult,
  DashboardDuplicateResultSchema,
  type DashboardGetResult,
  DashboardGetResultSchema,
  type DashboardPageSummary,
  DashboardPageSummarySchema,
  type DashboardPeopleResult,
  DashboardPeopleResultSchema,
  type DashboardPersonName,
  DashboardPersonNameSchema,
  type DashboardRefused,
  DashboardRefusedSchema,
  DashboardSchema,
  type DashboardSummary,
  DashboardSummarySchema,
  type DashboardUpdateResult,
  DashboardUpdateResultSchema,
  type DashboardUserCount,
  DashboardUserCountSchema,
  type DashboardVerdict,
  DashboardVerdictSchema,
  dashboardsCapability,
  type IDashboardsProvider,
} from './dashboards.cap.js'
// ── Vendor-neutral camera-config caps (D14 deviceConfig archetype) ──
export {
  type DayNightMode,
  DayNightModeSchema,
  type DayNightOptions,
  DayNightOptionsSchema,
  type DayNightSettingsPatch,
  DayNightSettingsPatchSchema,
  type DayNightStatus,
  DayNightStatusSchema,
  dayNightCapability,
  type IDayNightProvider,
} from './day-night.cap.js'
export {
  type DaylightStatus,
  DaylightStatusSchema,
  daylightPhaseCapability,
  type IDaylightPhaseProvider,
} from './daylight-phase.cap.js'
export {
  deviceOpsCapability,
  type IDeviceOpsProvider,
  type RawStateResult,
  RawStateResultSchema,
} from './device-ops.cap.js'
export {
  type DeviceStateRefreshInput,
  DeviceStateRefreshInputSchema,
  DeviceStateRefreshResultSchema,
  DeviceStateResubscribeInputSchema,
  deviceStateRefreshCapability,
  type IDeviceStateRefreshProvider,
} from './device-state-refresh.cap.js'
export {
  type DeviceStatus,
  DeviceStatusSchema,
  deviceStatusCapability,
  type IDeviceStatusProvider,
} from './device-status.cap.js'
export {
  type DishwasherAccess,
  DishwasherAccessSchema,
  type DishwasherAvailability,
  DishwasherAvailabilitySchema,
  type DishwasherOperationState,
  DishwasherOperationStateSchema,
  type DishwasherOptionDescriptor,
  DishwasherOptionDescriptorSchema,
  type DishwasherOptions,
  DishwasherOptionsSchema,
  type DishwasherProgram,
  DishwasherProgramSchema,
  type DishwasherState,
  DishwasherStateSchema,
  type DishwasherStatus,
  DishwasherStatusSchema,
  type DishwasherValue,
  DishwasherValueSchema,
  dishwasherCapability,
  type IDishwasherProvider,
} from './dishwasher.cap.js'
export {
  displayPaletteCapability,
  type IDisplayPaletteProvider,
} from './display-palette.cap.js'
export {
  DOORBELL_RISE_DEBOUNCE_MS,
  type DoorbellPressEvent,
  DoorbellPressEventSchema,
  type DoorbellStatus,
  DoorbellStatusSchema,
  doorbellCapability,
  type IDoorbellProvider,
} from './doorbell.cap.js'
export {
  type EnergyConsumer,
  EnergyConsumerSchema,
  type EnergyGrid,
  EnergyGridSchema,
  type EnergySolar,
  EnergySolarSchema,
  type EnergyStorage,
  EnergyStorageSchema,
  type EnergySystemStatus,
  EnergySystemStatusSchema,
  energySystemCapability,
  energySystemSelfConsumptionPct,
  type IEnergySystemProvider,
} from './energy-system.cap.js'
export {
  type EnumSensorDateTimeFormat,
  EnumSensorDateTimeFormatSchema,
  type EnumSensorStatus,
  EnumSensorStatusSchema,
  enumSensorCapability,
  type IEnumSensorProvider,
} from './enum-sensor.cap.js'
export {
  AcknowledgeFaultInputSchema,
  type AcknowledgeFaultOutcome,
  AcknowledgeFaultOutcomeSchema,
  type AcknowledgeFaultResult,
  AcknowledgeFaultResultSchema,
  type DeviceErrorSeverity,
  DeviceErrorSeveritySchema,
  type DeviceFault,
  DeviceFaultSchema,
  type DeviceFaultType,
  DeviceFaultTypeSchema,
  ERROR_STATUS_COLD,
  type ErrorStatus,
  ErrorStatusSchema,
  errorCapability,
  type FaultTypes,
  FaultTypesSchema,
  type IErrorProvider,
  ListFaultTypesInputSchema,
} from './error.cap.js'
export {
  DOUBLE_PRESS_DEFAULT_WINDOW_MS,
  DOUBLE_PRESS_EVENT_ID,
  DOUBLE_PRESS_MAX_WINDOW_MS,
  DOUBLE_PRESS_MIN_WINDOW_MS,
  type DoublePressOptions,
  DoublePressOptionsSchema,
  type DoublePressSettingsPatch,
  DoublePressSettingsPatchSchema,
  type EventEmitterStatus,
  EventEmitterStatusSchema,
  type EventFire,
  EventFireSchema,
  eventEmitterCapability,
  type IEventEmitterProvider,
} from './event-emitter.cap.js'
export {
  conventionalEventVocabulary,
  EVENT_VOCABULARY_KINDS,
  type EventVocabularyCarrier,
  type EventVocabularyEntry,
  EventVocabularyEntrySchema,
  type EventVocabularyField,
  EventVocabularyFieldSchema,
  type EventVocabularyKind,
  EventVocabularyKindSchema,
  type EventVocabularySource,
  EventVocabularySourceSchema,
  eventTypesOfVocabulary,
  findVocabularyEntry,
  plainEventVocabulary,
  readEventVocabulary,
} from './event-vocabulary.js'
export {
  type FaceCluster,
  type FaceInfo,
  type FaceSortDirection,
  type FaceSortField,
  faceGalleryCapability,
  type Identity,
  type IdentitySampleAudit,
  type IdentitySampleAuditRow,
  type IdentitySampleInfo,
  type IFaceGalleryProvider,
  type ListRecentFacesInput,
  type SuggestFaceClustersInput,
} from './face-gallery.cap.js'
export {
  anyAxisOscillating,
  FAN_OSCILLATION_AXES,
  FAN_OSCILLATION_AXIS_LIMITS,
  FAN_OSCILLATION_AXIS_REFUSALS,
  FAN_OSCILLATION_AXIS_SETTABLE,
  type FanControlStatus,
  FanControlStatusSchema,
  type FanDirection,
  FanDirectionSchema,
  type FanOscillationAxes,
  FanOscillationAxesSchema,
  type FanOscillationAxis,
  type FanOscillationAxisField,
  FanOscillationAxisFieldSchema,
  type FanOscillationAxisLimit,
  type FanOscillationAxisName,
  FanOscillationAxisNameSchema,
  type FanOscillationAxisRefusal,
  FanOscillationAxisRefusalSchema,
  type FanOscillationAxisResult,
  FanOscillationAxisResultSchema,
  FanOscillationAxisSchema,
  fanAxisPath,
  fanControlCapability,
  type IFanControlProvider,
  type SetOscillationAxisInput,
  SetOscillationAxisInputSchema,
} from './fan-control.cap.js'
export {
  FAN_CAPTURE_FIELDS,
  FAN_PRESETS_MAX,
  FAN_PRESETS_REFUSALS,
  type FanCaptureField,
  FanCaptureFieldSchema,
  type FanCaptureOmission,
  FanCaptureOmissionSchema,
  type FanPreset,
  type FanPresetApplyResult,
  FanPresetApplyResultSchema,
  type FanPresetAxis,
  FanPresetAxisSchema,
  type FanPresetCaptureResult,
  FanPresetCaptureResultSchema,
  type FanPresetFieldResult,
  FanPresetFieldResultSchema,
  FanPresetSchema,
  type FanPresetState,
  FanPresetStateSchema,
  type FanPresetsRefusal,
  FanPresetsRefusalSchema,
  type FanPresetsSetResult,
  FanPresetsSetResultSchema,
  fanPresetsCapability,
  type IFanPresetsProvider,
} from './fan-presets.cap.js'
export {
  type FeatureProbeStatus,
  FeatureProbeStatusSchema,
  featureProbeCapability,
  type IFeatureProbeProvider,
} from './feature-probe.cap.js'
export {
  type FloodStatus,
  FloodStatusSchema,
  floodCapability,
  type IFloodProvider,
} from './flood.cap.js'
export { type GasStatus, GasStatusSchema, gasCapability, type IGasProvider } from './gas.cap.js'
// ── Geocoder / map provider (planning#1383) ─────────────────────────
export {
  GEOCODER_QUERY_MAX_LENGTH,
  GEOCODER_SEARCH_MAX_LIMIT,
  type GeoAddress,
  GeoAddressSchema,
  type GeocoderReverseResult,
  GeocoderReverseResultSchema,
  type GeocoderSearchResult,
  GeocoderSearchResultSchema,
  type GeocoderStatus,
  GeocoderStatusSchema,
  type GeoSearchHit,
  GeoSearchHitSchema,
  geocoderCapability,
  type IGeocoderProvider,
} from './geocoder.cap.js'
export {
  type GroupActive,
  GroupActiveSchema,
  groupActiveCapability,
  type IGroupActiveProvider,
} from './group-active.cap.js'
export {
  type GroupCommandResult,
  GroupCommandResultSchema,
  type GroupCommands,
  GroupCommandsSchema,
  groupCommandsCapability,
  type IGroupCommandsProvider,
} from './group-commands.cap.js'
export {
  type GroupStatus,
  GroupStatusSchema,
  groupStatusCapability,
  type IGroupStatusProvider,
} from './group-status.cap.js'
export {
  heatPumpControlCapability,
  type IHeatPumpControlProvider,
} from './heat-pump-control.cap.js'
export {
  HEAT_PUMP_CIRCUIT_KINDS,
  HEAT_PUMP_DEMANDS,
  HEAT_PUMP_HOUR_WINDOW_MS,
  type HeatPumpCircuit,
  type HeatPumpCircuitKind,
  HeatPumpCircuitKindSchema,
  HeatPumpCircuitSchema,
  type HeatPumpCounterSample,
  type HeatPumpDemand,
  HeatPumpDemandSchema,
  type HeatPumpEnergy,
  HeatPumpEnergySchema,
  type HeatPumpHourAverage,
  HeatPumpHourAverageSchema,
  type HeatPumpHourWindow,
  type HeatPumpOptionSetting,
  HeatPumpOptionSettingSchema,
  type HeatPumpPower,
  HeatPumpPowerSchema,
  type HeatPumpRangeSetting,
  HeatPumpRangeSettingSchema,
  type HeatPumpStatus,
  HeatPumpStatusSchema,
  type HeatPumpSystem,
  HeatPumpSystemSchema,
  type HeatPumpTemperatures,
  HeatPumpTemperaturesSchema,
  heatPumpHourAverage,
  heatPumpHourAverageCop,
  heatPumpHourAverages,
  heatPumpHourWindow,
  heatPumpInstantCop,
  heatPumpPeriodCop,
  heatPumpStatusCapability,
  type IHeatPumpStatusProvider,
} from './heat-pump-status.cap.js'
export {
  type HeatingValveStatus,
  HeatingValveStatusSchema,
  heatingValveCapability,
  type IHeatingValveProvider,
} from './heating-valve.cap.js'
export {
  HERO_ROW_MODELS_MAX,
  type HeroLayoutRows,
  HeroLayoutRowsSchema,
  heroLayoutCapability,
  type IHeroLayoutProvider,
} from './hero-layout.cap.js'
export {
  HOME_CHANGE_MAX_TARGETS,
  HOME_CHANGE_TTL_MS,
  type HomeChange,
  type HomeChangeAction,
  HomeChangeActionSchema,
  type HomeChangeAnswerInput,
  HomeChangeAnswerInputSchema,
  type HomeChangeEnd,
  HomeChangeEndSchema,
  type HomeChangeFailure,
  HomeChangeFailureSchema,
  type HomeChangeResult,
  HomeChangeResultSchema,
  type HomeChangeSaid,
  HomeChangeSaidSchema,
  HomeChangeSchema,
  type HomeChangeTarget,
  HomeChangeTargetSchema,
  type HomeCoverInput,
  HomeCoverInputSchema,
  type HomeNoChangeReason,
  HomeNoChangeReasonSchema,
  type HomeProposal,
  HomeProposalSchema,
  type HomeRunInput,
  HomeRunInputSchema,
  type HomeSwitchInput,
  HomeSwitchInputSchema,
  type HomeTemperatureInput,
  HomeTemperatureInputSchema,
  homeChangeCapability,
  type IHomeChangeProvider,
} from './home-change.cap.js'
export {
  HOME_READ_MAX_DAYS,
  HOME_READ_MAX_PICTURES,
  HOME_READ_MAX_ROWS,
  HOME_READ_MAX_UNREAD,
  type HomeActiveInput,
  HomeActiveInputSchema,
  type HomeAnswer,
  HomeAnswerSchema,
  type HomeBlock,
  HomeBlockSchema,
  type HomeCalendarInput,
  HomeCalendarInputSchema,
  type HomeCameraInput,
  HomeCameraInputSchema,
  type HomeCell,
  type HomeDeviceRow,
  HomeDeviceRowSchema,
  type HomeDevicesInput,
  HomeDevicesInputSchema,
  type HomeEventsInput,
  HomeEventsInputSchema,
  type HomeKind,
  HomeKindSchema,
  type HomeLabel,
  HomeLabelSchema,
  type HomePicture,
  HomePictureSchema,
  type HomeReading,
  HomeReadingSchema,
  type HomeState,
  HomeStateSchema,
  type HomeUnread,
  type HomeUnreadItem,
  HomeUnreadItemSchema,
  type HomeUnreadReason,
  HomeUnreadReasonSchema,
  HomeUnreadSchema,
  type HomeWeatherInput,
  HomeWeatherInputSchema,
  homeReadCapability,
  type IHomeReadProvider,
} from './home-read.cap.js'
export {
  type HumidifierStatus,
  HumidifierStatusSchema,
  humidifierCapability,
  type IHumidifierProvider,
} from './humidifier.cap.js'
export {
  type HumiditySensorStatus,
  HumiditySensorStatusSchema,
  humiditySensorCapability,
  type IHumiditySensorProvider,
} from './humidity-sensor.cap.js'
export {
  type IImageProvider,
  type ImageStatus,
  ImageStatusSchema,
  imageCapability,
} from './image.cap.js'
export {
  type BacklightMode,
  BacklightModeSchema,
  type ExposureMode,
  ExposureModeSchema,
  type IImageSettingsProvider,
  type ImageRotate,
  ImageRotateSchema,
  type ImageSettingsOptions,
  ImageSettingsOptionsSchema,
  type ImageSettingsPatch,
  ImageSettingsPatchSchema,
  type ImageSettingsStatus,
  ImageSettingsStatusSchema,
  imageSettingsCapability,
  type WhiteBalanceMode,
  WhiteBalanceModeSchema,
} from './image-settings.cap.js'
export {
  AvailableIntegrationTypeSchema,
  CreateExportInstanceInputSchema,
  CreateExportInstanceResultSchema,
  DeleteIntegrationResultSchema,
  type ExportInstanceKind,
  ExportInstanceKindSchema,
  ExportInstancePreviewSchema,
  type IIntegrationsProvider,
  IntegrationLiteSchema,
  IntegrationWithStateSchema,
  integrationsCapability,
  UpdateIntegrationInputSchema,
} from './integrations.cap.js'
export {
  type IIntercomProvider,
  type IntercomAbility,
  IntercomAbilitySchema,
  type IntercomStatus,
  IntercomStatusSchema,
  intercomCapability,
} from './intercom.cap.js'
export {
  type IIrLibraryProvider,
  type IrLibraryCommandOut,
  IrLibraryCommandSchema,
  type IrLibraryEntry,
  IrLibraryEntrySchema,
  type IrLibraryError,
  IrLibraryErrorSchema,
  type IrLibraryFileCoverage,
  IrLibraryFileCoverageSchema,
  type IrLibraryFileSummary,
  IrLibraryFileSummarySchema,
  type IrLibrarySource,
  IrLibrarySourceSchema,
  irLibraryCapability,
} from './ir-library.cap.js'
export {
  type IIrTransmitterProvider,
  IR_LEARN_TIMEOUT_DEFAULT_MS,
  IR_LEARN_TIMEOUT_MAX_MS,
  type IrLearnResult,
  IrLearnResultSchema,
  type IrMedium,
  IrMediumSchema,
  type IrSendResult,
  IrSendResultSchema,
  type IrTransmitterAttempt,
  IrTransmitterAttemptSchema,
  type IrTransmitterInfo,
  IrTransmitterInfoSchema,
  type IrTransmitterRuntimeState,
  IrTransmitterRuntimeStateSchema,
  type IrTransmitterSendRecord,
  IrTransmitterSendRecordSchema,
  type IrTransmitterStateUpdate,
  irTransmitterCapability,
  irTransmitterErrorCode,
  irTransmitterRecordsUpdate,
  irTransmitterStateAfter,
  type TransmitSettingKey,
  TransmitSettingKeySchema,
} from './ir-transmitter.cap.js'
export {
  type DeviceCodeSeverity,
  DeviceCodeSeveritySchema,
  type ILawnMowerControlProvider,
  type LawnMowerActivity,
  LawnMowerActivitySchema,
  type LawnMowerControlStatus,
  LawnMowerControlStatusSchema,
  lawnMowerControlCapability,
} from './lawn-mower-control.cap.js'
// ── Local network (hub-only host interface enumeration) ────────────
export {
  type AdvertisedLocalPort,
  type ConnectionEndpoint,
  type DeclaredRoleResolution,
  type HubAddressBook,
  type HubAddresses,
  HubAddressRoleSchema,
  type HubAddressRow,
  type HubAddressSnapshot,
  type ILocalNetworkProvider,
  type LocalInterface,
  localNetworkCapability,
  type NotificationEndpoint,
  type RoleEndpoints,
  type ScanNetworkResult,
  type ScanRequest,
  type ScanStats,
} from './local-network.cap.js'
export {
  emptyLocationStatus,
  type ILocationProvider,
  type LocationFixInput,
  type LocationStatus,
  LocationStatusSchema,
  locationCapability,
  locationFix,
} from './location.cap.js'
export {
  type ILockControlProvider,
  type LockControlStatus,
  LockControlStatusSchema,
  type LockOperation,
  LockOperationSchema,
  type LockState,
  LockStateSchema,
  lockControlCapability,
} from './lock-control.cap.js'
export {
  type ILockCredentialsProvider,
  type LockCredential,
  type LockCredentialKind,
  LockCredentialKindSchema,
  LockCredentialSchema,
  type LockCredentialsChangeResult,
  LockCredentialsChangeResultSchema,
  type LockCredentialsRefreshResult,
  LockCredentialsRefreshResultSchema,
  type LockCredentialsRefusal,
  LockCredentialsRefusalSchema,
  type LockCredentialsStatus,
  LockCredentialsStatusSchema,
  type LockUser,
  type LockUserAssignment,
  LockUserAssignmentSchema,
  type LockUserNames,
  LockUserNamesSchema,
  type LockUserNaming,
  LockUserNamingSchema,
  LockUserSchema,
  lockCredentialsCapability,
} from './lock-credentials.cap.js'
export {
  type GuestAccessRefusal,
  GuestAccessRefusalSchema,
  type GuestAccessResult,
  GuestAccessResultSchema,
  type GuestAccessState,
  GuestAccessStateSchema,
  type GuestGrant,
  GuestGrantSchema,
  type ILockGuestAccessProvider,
  lockGuestAccessCapability,
} from './lock-guest-access.cap.js'
export {
  type ILowPowerSleepProvider,
  type LowPowerSleepStatus,
  LowPowerSleepStatusSchema,
  lowPowerSleepCapability,
} from './low-power-sleep.cap.js'
export {
  type IMapProviderProvider,
  MAP_MARKER_KINDS,
  MAP_PROVIDER_STATIC_PATH,
  MAP_PROVIDER_TILE_PATH,
  type MapConfig,
  MapConfigSchema,
  type MapMarker,
  MapMarkerSchema,
  type MapPoint,
  MapPointSchema,
  mapProviderCapability,
  STATIC_MAP_MAX_MARKERS,
  STATIC_MAP_MAX_SIDE_PX,
  STATIC_MAP_MIN_SIDE_PX,
  type StaticMapRequest,
  StaticMapRequestSchema,
  type StaticMapResult,
  StaticMapResultSchema,
  type StaticMapView,
  StaticMapViewSchema,
} from './map-provider.cap.js'
export {
  type MaskGridDims,
  MaskGridDimsSchema,
  type MaskGridShape,
  MaskGridShapeSchema,
  type MaskLineShape,
  MaskLineShapeSchema,
  type MaskPoint,
  MaskPointSchema,
  type MaskPolygonShape,
  MaskPolygonShapeSchema,
  type MaskPolygonVertices,
  MaskPolygonVerticesSchema,
  type MaskRectShape,
  MaskRectShapeSchema,
  type MaskShape,
  type MaskShapeKind,
  MaskShapeKindSchema,
  MaskShapeSchema,
} from './mask-shape.js'
export type {
  CastEndReason,
  CastRefusal,
  CastSession,
  CastSessionState,
  CastStartRefusal,
  CastStartResult,
  CastTarget,
  IMediaCastProvider,
} from './media-cast.cap.js'
export {
  CAST_END_REASONS,
  CAST_REFUSALS,
  CastEndReasonSchema,
  CastRefusalSchema,
  CastSessionSchema,
  CastSessionStateSchema,
  CastStartRefusalSchema,
  CastStartResultSchema,
  CastTargetSchema,
  mediaCastCapability,
} from './media-cast.cap.js'
export type {
  IMediaLinkSaveProvider,
  MediaLinkSaveAnswer,
  MediaLinkSaveQuality,
  MediaLinkSaveRequest,
  MediaLinkSaveStatus,
} from './media-link-save.cap.js'
export {
  MEDIA_LINK_SAVE_QUALITIES,
  MEDIA_LINK_SAVE_REFUSALS,
  MediaLinkSaveAnswerSchema,
  MediaLinkSaveQualitySchema,
  MediaLinkSaveRequestSchema,
  MediaLinkSaveStatusSchema,
  mediaLinkSaveCapability,
} from './media-link-save.cap.js'
export type {
  IMediaYoutubeProvider,
  YoutubeAccountState,
  YoutubeAllowance,
  YoutubeChannel,
  YoutubeChannelList,
  YoutubeChannelPage,
  YoutubeFeed,
  YoutubeFollowResult,
  YoutubeFollowedChannel,
  YoutubeKeyCheck,
  YoutubeLinkResult,
  YoutubeLiveState,
  YoutubeQuota,
  YoutubeRefusal,
  YoutubeRefused,
  YoutubeSaveResult,
  YoutubeSaveStatus,
  YoutubeSearchResult,
  YoutubeSetup,
  YoutubeSignInMode,
  YoutubeSignInStart,
  YoutubeSignInState,
  YoutubeStatus,
  YoutubeVideo,
  YoutubeVideoDetails,
  YoutubeVideoResult,
} from './media-youtube.cap.js'
export {
  YOUTUBE_REFUSALS,
  YOUTUBE_SAVE_REFUSALS,
  YOUTUBE_SIGN_IN_REFUSALS,
  YoutubeAccountStateSchema,
  YoutubeAllowanceSchema,
  YoutubeChannelListSchema,
  YoutubeChannelPageSchema,
  YoutubeChannelSchema,
  YoutubeFeedSchema,
  YoutubeFollowResultSchema,
  YoutubeFollowedChannelSchema,
  YoutubeKeyCheckSchema,
  YoutubeLinkResultSchema,
  YoutubeLiveStateSchema,
  YoutubeQuotaSchema,
  YoutubeRefusalSchema,
  YoutubeRefusedSchema,
  YoutubeSaveResultSchema,
  YoutubeSaveStatusSchema,
  YoutubeSearchResultSchema,
  YoutubeSetupSchema,
  YoutubeSignInModeSchema,
  YoutubeSignInStartSchema,
  YoutubeSignInStateSchema,
  YoutubeStatusSchema,
  YoutubeVideoDetailsSchema,
  YoutubeVideoResultSchema,
  YoutubeVideoSchema,
  mediaYoutubeCapability,
} from './media-youtube.cap.js'
export type {
  ExternalSubtitle,
  FollowCalendarEntry,
  FollowCalendarItem,
  FollowCalendarMovie,
  FollowDestination,
  FollowEpisode,
  Followed,
  FollowedMovie,
  FollowedSeries,
  IMediaLibraryProvider,
  LibraryFileInfo,
  LibraryStream,
  MediaAbsentEpisode,
  MediaAbsentEpisodes,
  MediaAnnouncedSeason,
  MediaAgeLimits,
  MediaAgeStep,
  MediaBrowseFacets,
  MediaBrowseFilters,
  MediaBrowseLetter,
  MediaBrowsePage,
  MediaBrowseSection,
  MediaBrowseShelf,
  MediaBrowseSort,
  MediaBrowseSortBy,
  MediaCastMember,
  MediaChapter,
  MediaCollection,
  MediaCollectionCounts,
  MediaCollectionFollowed,
  MediaCollectionHit,
  MediaCollectionPart,
  MediaCollectionPartState,
  MediaContinueEntry,
  MediaConversionSource,
  MediaEpisodeHit,
  MediaEpisodeSummary,
  MediaIntroSkipMode,
  MediaItemDetail,
  MediaItemDetails,
  MediaItemKind,
  MediaItemPage,
  MediaItemSummary,
  MediaMarkers,
  MediaMatch,
  MediaMatchCandidate,
  MediaMatchChange,
  MediaMatchSource,
  MediaMovieCollection,
  MediaPerson,
  MediaPersonAgeLimit,
  MediaPersonHit,
  MediaPlaybackPrefs,
  MediaPlaybackPrefsPatch,
  MediaSubtitleLook,
  MediaProgress,
  MediaProgressDevice,
  MediaRecentEntry,
  MediaRecentReason,
  MediaRecentTarget,
  MediaScanStatus,
  MediaSearchResults,
  MediaSeason,
  MediaSeasonCover,
  MediaSeasonCovers,
  MediaSeriesLanguage,
  MediaStreamCause,
  MediaStreamOpenResult,
  MediaStreamPlayer,
  MediaStreamQuality,
  MediaStreamRefusal,
  MediaTitleCounts,
  MediaTrickplay,
  MediaWatchState,
  MovieDestination,
  MovieLookupHit,
  RescanPathResult,
  SeriesSearchHit,
  StreamingProvider,
  StreamingTitle,
  Wanted,
  WantedEpisode,
  WantedMovie,
} from './media-library.cap.js'
export {
  ABSENT_EPISODES_MAX,
  EXTERNAL_SUBTITLE_FORMATS,
  ExternalSubtitleSchema,
  FollowCalendarEntrySchema,
  FollowCalendarItemSchema,
  FollowCalendarMovieSchema,
  FollowDestinationSchema,
  FollowEpisodeSchema,
  FollowedMovieSchema,
  FollowedSchema,
  FollowedSeriesSchema,
  LibraryFileInfoSchema,
  LibraryStreamSchema,
  MEDIA_AGE_STEPS,
  MEDIA_BROWSE_SECTIONS,
  MEDIA_BROWSE_SHELVES,
  MEDIA_BROWSE_SORTS,
  MEDIA_INTRO_SKIP_MODES,
  MEDIA_ITEM_KINDS,
  MEDIA_RECENT_REASONS,
  MEDIA_STREAM_CAUSES,
  MEDIA_STREAM_PLAYERS,
  MEDIA_STREAM_QUALITIES,
  MEDIA_STREAM_REFUSALS,
  MEDIA_TRICKPLAY_STATUSES,
  MEDIA_WATCH_STATES,
  MediaAbsentEpisodeSchema,
  MediaAbsentEpisodesSchema,
  MediaAnnouncedSeasonSchema,
  MediaAgeLimitsSchema,
  MediaAgeStepSchema,
  MediaBrowseFacetsSchema,
  MediaBrowseFiltersSchema,
  MediaBrowseLetterSchema,
  MediaBrowsePageSchema,
  MediaBrowseSectionSchema,
  MediaBrowseShelfSchema,
  MediaBrowseSortBySchema,
  MediaBrowseSortSchema,
  MediaCastMemberSchema,
  MediaChapterSchema,
  MediaCollectionCountsSchema,
  MediaCollectionFollowedSchema,
  MediaCollectionHitSchema,
  MediaCollectionPartSchema,
  MediaCollectionPartStateSchema,
  MediaCollectionSchema,
  MediaContinueEntrySchema,
  MediaConversionSourceSchema,
  MediaEpisodeHitSchema,
  MediaEpisodeSummarySchema,
  MediaIntroSkipModeSchema,
  MediaItemDetailSchema,
  MediaItemDetailsSchema,
  MediaItemKindSchema,
  MediaItemPageSchema,
  MediaItemSummarySchema,
  MediaMarkersSchema,
  MediaMatchCandidateSchema,
  MediaMatchChangeSchema,
  MediaMatchSchema,
  MediaMatchSourceSchema,
  MediaMovieCollectionSchema,
  MediaPersonAgeLimitSchema,
  MediaPersonHitSchema,
  MediaPersonSchema,
  MediaPlaybackPrefsPatchSchema,
  MediaPlaybackPrefsSchema,
  MediaProgressDeviceSchema,
  MediaProgressSchema,
  MediaRecentEntrySchema,
  MediaRecentReasonSchema,
  MediaRecentTargetSchema,
  MediaScanStatusSchema,
  MediaSearchResultsSchema,
  MediaSeasonSchema,
  MediaSeasonCoverSchema,
  MediaSeasonCoversSchema,
  MediaSeriesLanguageSchema,
  MediaStreamOpenResultSchema,
  MediaSubtitleLookSchema,
  MediaTitleCountsSchema,
  MediaTrickplaySchema,
  MediaWatchStateSchema,
  MovieDestinationSchema,
  MovieLookupHitSchema,
  mediaLibraryCapability,
  RescanPathResultSchema,
  SeriesSearchHitSchema,
  StreamingProviderSchema,
  StreamingTitleSchema,
  WantedEpisodeSchema,
  WantedMovieSchema,
  WantedSchema,
} from './media-library.cap.js'
export type {
  MediaBinEmpty,
  MediaBinList,
  MediaBinMove,
  MediaBinPreview,
  MediaBinRestore,
  MediaFileHistory,
  MediaFolderRefusal,
  MediaMoveFileRefusal,
  MediaMovePreview,
  MediaMoveReason,
  MediaMoveStart,
  MediaMoveStatus,
  MediaMoveTargets,
  MediaUseFolder,
  MediaUseFolderPreview,
  MediaFileOperation,
  MediaFileOutcome,
  MediaFileRefusal,
  MediaFileState,
  MediaStopFetching,
  MediaTitleFile,
  MediaTitleFiles,
} from './media-library-files.js'
export {
  MEDIA_BIN_KEEP_DAYS_DEFAULT,
  MEDIA_BIN_KEEP_DAYS_MAX,
  MEDIA_FILE_REFUSALS,
  MEDIA_FILE_STATES,
  MediaBinEmptySchema,
  MediaBinKeepDaysSchema,
  MediaBinListSchema,
  MediaBinMoveSchema,
  MediaBinPreviewSchema,
  MediaBinRestoreSchema,
  MediaFileHistorySchema,
  MEDIA_FOLDER_REFUSALS,
  MediaFolderRefusalSchema,
  MEDIA_MOVE_FILE_REFUSALS,
  MEDIA_MOVE_REASONS,
  MediaMoveFileRefusalSchema,
  MediaMovePreviewSchema,
  MediaMoveReasonSchema,
  MediaMoveStartSchema,
  MediaMoveStatusSchema,
  MediaMoveTargetsSchema,
  MediaTargetSchema,
  MediaUseFolderPreviewSchema,
  MediaUseFolderSchema,
  MediaFileOutcomeSchema,
  MediaFileRefusalSchema,
  MediaFileStateSchema,
  MediaStopFetchingSchema,
  MediaTitleFileSchema,
  MediaTitleFilesSchema,
} from './media-library-files.js'
export {
  type IMediaPlayerProvider,
  MEDIA_PLAYER_MAX_STEPS,
  MEDIA_PLAYER_NOT_CONNECTED_MESSAGE,
  MEDIA_PLAYER_NOT_READ_AT,
  type MediaInfo,
  type MediaPlayerAcceptedFormats,
  MediaPlayerAcceptedFormatsSchema,
  type MediaPlayerAssumedField,
  MediaPlayerAssumedFieldSchema,
  type MediaPlayerIdleReason,
  type MediaPlayerKeyResult,
  MediaPlayerKeyResultSchema,
  type MediaPlayerRepeat,
  MediaPlayerRepeatSchema,
  type MediaPlayerState,
  MediaPlayerStateSchema,
  type MediaPlayerStateSource,
  MediaPlayerStateSourceSchema,
  type MediaPlayerStatus,
  MediaPlayerStatusSchema,
  type MediaPlayerSubtitleTrack,
  MediaPlayerSubtitleTrackSchema,
  type MediaSourceInfo,
  MediaSourceInfoSchema,
  mediaPlayerCapability,
} from './media-player.cap.js'
export {
  type IMediaPlayerCommandsProvider,
  MEDIA_COMMANDS_REFUSALS,
  type MediaCommandsSetResult,
  MediaCommandsSetResultSchema,
  mediaPlayerCommandsCapability,
} from './media-player-commands.cap.js'
export type {
  IMediaTranscodeProvider,
  MediaConversionSlots,
  MediaStreamEndReason,
  MediaStreamState,
  MediaTranscodeLimits,
  MediaTranscodePlan,
  MediaTranscodeRefusal,
  MediaTranscodeStartResult,
  MediaTranscodeSubtitle,
} from './media-transcode.cap.js'
export {
  MEDIA_STREAM_END_REASONS,
  MEDIA_TRANSCODE_REFUSALS,
  MediaConversionSlotsSchema,
  MediaStreamStateSchema,
  MediaTranscodeLimitsSchema,
  MediaTranscodePlanSchema,
  mediaTranscodeCapability,
} from './media-transcode.cap.js'
export type {
  MediaOfflineAudioTrack,
  MediaOfflineChoice,
  MediaOfflineCopy,
  MediaOfflineFailure,
  MediaOfflineFile,
  MediaOfflineFileKind,
  MediaOfflineJob,
  MediaOfflineOption,
  MediaOfflineOptions,
  MediaOfflinePackage,
  MediaOfflinePlan,
  MediaOfflinePrepareResult,
  MediaOfflineRefusal,
  MediaOfflineRemoval,
  MediaOfflineState,
  MediaOfflineSubtitle,
  MediaOfflineUnavailable,
  MediaOfflineVerdict,
} from './media-offline.js'
export {
  MEDIA_OFFLINE_CHOICES,
  MediaOfflineChoiceSchema,
  MediaOfflineCopyIdSchema,
  MediaOfflineFailureSchema,
  MediaOfflineOptionsSchema,
  MediaOfflinePlanSchema,
} from './media-offline.js'
export type {
  AutomaticQualityInput,
  MediaDeliveredQuality,
  MediaPictureSize,
  MediaQualityOffer,
  MediaRendition,
  MediaRenditionId,
} from './media-renditions.js'
export {
  AUTOMATIC_KEEP_HEADROOM,
  AUTOMATIC_UP_DWELL_MS,
  AUTOMATIC_UP_HEADROOM,
  MEDIA_DELIVERED_QUALITIES,
  MEDIA_RENDITION_IDS,
  MEDIA_RENDITION_PICTURE,
  MEDIA_RENDITIONS,
  MediaDeliveredQualitySchema,
  MediaQualityOfferSchema,
  MediaRenditionIdSchema,
  mediaRenditionBytes,
  mediaRenditionKbps,
  mediaRenditionOf,
  offeredMediaRenditions,
  pickAutomaticQuality,
} from './media-renditions.js'
// ── Mesh networks (Tailscale / Headscale / ZeroTier) ────────────────
//
// Per-provider access from the admin UI uses the `mesh-network`
// collection cap's generic per-`addonId` routing — there is no
// singleton facade cap.
export {
  type IMeshNetworkProvider,
  type MeshEndpoint,
  type MeshPeer,
  MeshPeerSchema,
  type MeshStatus,
  MeshStatusSchema,
  meshNetworkCapability,
} from './mesh-network.cap.js'
export {
  type MeshFabric,
  type MeshFeatures,
  MeshFeaturesSchema,
  type MeshJoinCredential,
  type MeshJoinCredentialKind,
  MeshJoinCredentialKindSchema,
  MeshJoinCredentialSchema,
  type MeshJoinEvent,
  MeshJoinEventSchema,
  type MeshJoinStage,
  type MeshJoinState,
  MeshJoinStateSchema,
  type MeshLink,
  MeshLinkSchema,
  type MeshNetworkInfo,
  MeshNetworkInfoSchema,
  type MeshNode,
  type MeshNodeDiagnostics,
  type MeshNodeDiagnosticsInput,
  MeshNodeDiagnosticsInputSchema,
  MeshNodeDiagnosticsSchema,
  type MeshNodeEndpoint,
  MeshNodeEndpointSchema,
  MeshNodeSchema,
  type MeshOpenJoinInput,
  type MeshPower,
  type MeshReadNowResult,
  type MeshRefreshResult,
  type MeshRemoveNodeResult,
  type MeshRenameNodeResult,
  MeshRenameNodeResultSchema,
  type MeshRole,
  type MeshTechnology,
  MeshTechnologySchema,
  type MeshThreadNeighbor,
  type MeshThreadRoute,
  type MeshTopology,
  MeshTopologySchema,
  type MeshTransport,
} from './mesh-schemas.js'
export {
  type IMeterProvider,
  type MeterStatus,
  MeterStatusSchema,
  meterCapability,
} from './meter.cap.js'
export {
  type IMotionProvider,
  MOTION_CLOSE_AFTER_MS,
  MOTION_SPAN_TIMEOUT_MS,
  type MotionOnMotionChangedData,
  MotionOnMotionChangedDataSchema,
  type MotionStatus,
  MotionStatusSchema,
  motionCapability,
} from './motion.cap.js'
export {
  type IMotionTriggerProvider,
  type MotionTriggerRuntimeState,
  MotionTriggerRuntimeStateSchema,
  type MotionTriggerStatus,
  MotionTriggerStatusSchema,
  motionTriggerCapability,
} from './motion-trigger.cap.js'
export {
  type IMotionZonesProvider,
  type MotionZoneOptions,
  MotionZoneOptionsSchema,
  type MotionZonePatch,
  MotionZonePatchSchema,
  type MotionZoneRegion,
  MotionZoneRegionSchema,
  type MotionZoneStatus,
  MotionZoneStatusSchema,
  motionZonesCapability,
} from './motion-zones.cap.js'
export {
  type INativeObjectDetectionProvider,
  type NativeDetection,
  NativeDetectionSchema,
  type NativeObjectClass,
  NativeObjectClassEnum,
  type NativeObjectDetectionOptions,
  NativeObjectDetectionOptionsSchema,
  type NativeObjectDetectionRuntimeState,
  NativeObjectDetectionRuntimeStateSchema,
  type NativeObjectDetectionSettingsPatch,
  NativeObjectDetectionSettingsPatchSchema,
  type NativeObjectDetectionStatus,
  NativeObjectDetectionStatusSchema,
  type NativeObjectGeometry,
  NativeObjectGeometryEnum,
  nativeObjectDetectionCapability,
} from './native-object-detection.cap.js'
export {
  type INavigationProvider,
  NAVIGATION_ACTION_CATALOG,
  NAVIGATION_LIGHT_LEVEL_MAX,
  NAVIGATION_LIGHT_LEVEL_MIN,
  type NavigationActionEntry,
  NavigationActionEntrySchema,
  type NavigationActionId,
  NavigationActionIdSchema,
  type NavigationEntryKind,
  NavigationEntryKindSchema,
  type NavigationFeatures,
  NavigationFeaturesSchema,
  type NavigationLightMode,
  NavigationLightModeSchema,
  type NavigationMode,
  NavigationModeSchema,
  type NavigationMoveCommand,
  NavigationMoveCommandSchema,
  type NavigationPoint,
  NavigationPointSchema,
  type NavigationRuntimeState,
  NavigationRuntimeStateSchema,
  type NavigationStatus,
  NavigationStatusSchema,
  navigationCapability,
} from './navigation.cap.js'
export {
  type INetworkLinkProvider,
  NETWORK_LINK_TYPES,
  NETWORK_LINK_UNKNOWN,
  type NetworkLinkStatus,
  NetworkLinkStatusSchema,
  type NetworkLinkType,
  networkLinkCapability,
  sameNetworkLink,
  signalPercentFromBars,
  signalPercentFromLqi,
  signalPercentFromRssi,
} from './network-link.cap.js'
export {
  ClientNetworkStatsSchema,
  DeviceNetworkStatsSchema,
  type INetworkQualityProvider,
  networkQualityCapability,
  StreamNetworkStatsSchema,
} from './network-quality.cap.js'
export {
  ClusterAddonNodeDeploymentSchema,
  ClusterAddonStatusEntrySchema,
  type INodesProvider,
  type NodeDirectory,
  type NodeDirectoryEntry,
  NodeDirectoryEntrySchema,
  NodeDirectorySchema,
  nodesCapability,
  TopologyNodeSchema,
  TopologyProcessSchema,
  TopologyServiceSchema,
} from './nodes.cap.js'
export {
  type INotificationAnswersProvider,
  isNotificationAnswersCaller,
  NOTIFICATION_ANSWERS_CALLER,
  type NotificationAnswerDeliverInput,
  NotificationAnswerDeliverInputSchema,
  type NotificationAnswerDeliverOutput,
  NotificationAnswerDeliverOutputSchema,
  notificationAnswersCapability,
} from './notification-answers.cap.js'
export {
  type INotificationAudienceProvider,
  isNotificationAudienceCaller,
  NOTIFICATION_AUDIENCE_CALLER,
  NOTIFICATION_AUDIENCE_MAX_IDS,
  NOTIFICATION_AUDIENCE_MAX_USERS,
  NOTIFICATION_AUDIENCE_TIMEOUT_MS,
  type NotificationAudienceInput,
  NotificationAudienceInputSchema,
  type NotificationAudienceOutput,
  NotificationAudienceOutputSchema,
  notificationAudienceCapability,
} from './notification-audience.cap.js'
export {
  type INotificationGroupsProvider,
  NotificationGroupHistoryInputSchema,
  NotificationGroupImageTargetSchema,
  type NotificationGroupPostInput,
  NotificationGroupPostInputSchema,
  notificationGroupsCapability,
} from './notification-groups.cap.js'
export {
  type INotificationOwnHistoryProvider,
  NC_OWN_INBOX_IDS_MAX,
  NC_OWN_TRACK_TEXTS_MAX,
  type NotificationDeleteOwnInput,
  type NotificationDeleteOwnResult,
  type NotificationGetOwnEntryInput,
  type NotificationGetOwnEntryResult,
  type NotificationGetOwnTrackTextsInput,
  NotificationGetOwnTrackTextsInputSchema,
  type NotificationGetOwnTrackTextsResult,
  NotificationGetOwnTrackTextsResultSchema,
  type NotificationMarkOwnReadInput,
  type NotificationMarkOwnReadResult,
  type NotificationOwnHistoryInput,
  NotificationOwnHistoryInputSchema,
  NotificationOwnTrackTextSchema,
  type NotificationOwnUnreadResult,
  notificationOwnHistoryCapability,
} from './notification-own-history.cap.js'
export {
  type INotificationSendProvider,
  NOTIFICATION_CHOICE_CODE_PREFIX,
  NOTIFICATION_RAISE_MAX_CHOICES,
  NOTIFICATION_RAISE_MAX_SUBJECT_IDS,
  type NotificationCancelInput,
  NotificationCancelInputSchema,
  type NotificationCancelOutput,
  NotificationCancelOutputSchema,
  type NotificationCancelStatus,
  NotificationCancelStatusSchema,
  type NotificationKeepContentInput,
  NotificationKeepContentInputSchema,
  type NotificationKeepContentOutput,
  NotificationKeepContentOutputSchema,
  type NotificationRaiseChoice,
  NotificationRaiseChoiceSchema,
  type NotificationRaiseContentRefusal,
  NotificationRaiseContentRefusalSchema,
  type NotificationRaiseInput,
  NotificationRaiseInputSchema,
  type NotificationRaiseOutput,
  NotificationRaiseOutputSchema,
  type NotificationRaiseRefusedReason,
  NotificationRaiseRefusedReasonSchema,
  type NotificationRaiseResult,
  NotificationRaiseResultSchema,
  type NotificationRaiseSubject,
  NotificationRaiseSubjectSchema,
  NotificationSendCategorySchema,
  NotificationSendMediaSchema,
  NotificationSendMediaTypeSchema,
  NotificationSendOpenSchema,
  type NotificationSendRecipient,
  NotificationSendRecipientSchema,
  type NotificationSendSupport,
  NotificationSendSupportSchema,
  NotificationSendTranslationSchema,
  notificationSendCapability,
} from './notification-send.cap.js'
export {
  type INotifierProvider,
  type NotifierAction,
  type NotifierPriority,
  type NotifierSendInput,
  type NotifierSendResult,
  type NotifierStatus,
  NotifierStatusSchema,
  type NotifierSupports,
  notifierCapability,
} from './notifier.cap.js'
export {
  type INumericSensorProvider,
  type NumericSensorStatus,
  NumericSensorStatusSchema,
  numericSensorCapability,
} from './numeric-sensor.cap.js'
export {
  type IOsdProvider,
  type OsdOverlay,
  type OsdOverlayKind,
  OsdOverlayKindEnum,
  OsdOverlayPatchSchema,
  OsdOverlaySchema,
  type OsdPosition,
  OsdPositionEnum,
  type OsdStatus,
  OsdStatusSchema,
  osdCapability,
} from './osd.cap.js'
export {
  type IOsdManagerProvider,
  OSD_TEMPLATE_TEXT_MAX,
  type OsdNamedTemplate,
  OsdNamedTemplateSchema,
  type OsdRenderOutcome,
  OsdRenderOutcomeEnum,
  type OsdRenderResult,
  OsdRenderResultSchema,
  type OsdSlotBinding,
  OsdSlotBindingSchema,
  type OsdSlotView,
  OsdSlotViewSchema,
  type OsdSource,
  OsdSourceSchema,
  type OsdTemplatePreview,
  OsdTemplatePreviewSchema,
  type OsdVirtualAnchor,
  OsdVirtualAnchorEnum,
  type OsdVirtualLayer,
  OsdVirtualLayerSchema,
  type OsdVirtualLine,
  OsdVirtualLineSchema,
  osdManagerCapability,
} from './osd-manager.cap.js'
export {
  type IPermissionsProvider,
  type PermissionsCatalog,
  PermissionsCatalogSchema,
  type PermissionsRoleOverrides,
  PermissionsRoleOverridesSchema,
  permissionsCapability,
} from './permissions.cap.js'
export {
  type IPersonalDeviceAppProvider,
  PERSONAL_DEVICE_APP_STATES,
  PERSONAL_DEVICE_ERROR_CODES,
  PERSONAL_DEVICE_KINDS,
  PERSONAL_DEVICE_LINK_TYPES,
  PERSONAL_DEVICE_LIVE_PROTOCOLS,
  PERSONAL_DEVICE_MAX_LOCATIONS_PER_REPORT,
  PERSONAL_DEVICE_MIN_REPORT_SPACING_MS,
  PERSONAL_DEVICE_POSITION_PERMISSIONS,
  PERSONAL_DEVICE_PUSH_ENVIRONMENTS,
  PERSONAL_DEVICE_PUSH_PLATFORMS,
  PERSONAL_DEVICE_REPORT_DROP_REASONS,
  PERSONAL_DEVICE_STAY_ADDRESS_STATES,
  PERSONAL_DEVICE_STAYS_MAX_WINDOW_MS,
  PERSONAL_DEVICE_TEST_CALL_DELAYS,
  PERSONAL_DEVICE_TEST_CALL_END_KINDS,
  PERSONAL_DEVICE_TEST_CALL_MAX_RING_SECONDS,
  PERSONAL_DEVICE_TEST_CALL_MIN_RING_SECONDS,
  PERSONAL_DEVICE_TEST_CALL_REFUSALS,
  PERSONAL_DEVICE_TEST_PUSH_MEDIA_REASONS,
  PERSONAL_DEVICE_WIDGET_RELOAD_DROPS,
  PERSONAL_DEVICE_WIDGET_RELOAD_UNREACHABLE,
  type PersonalDeviceAdoptInput,
  PersonalDeviceAdoptInputSchema,
  type PersonalDeviceAppState,
  PersonalDeviceAppStateSchema,
  type PersonalDeviceBatteryReport,
  PersonalDeviceBatteryReportSchema,
  type PersonalDeviceCancelWatchPairingInput,
  PersonalDeviceCancelWatchPairingInputSchema,
  type PersonalDeviceCreateWatchPairingInput,
  PersonalDeviceCreateWatchPairingInputSchema,
  type PersonalDeviceErrorCode,
  type PersonalDeviceExtensionCredential,
  PersonalDeviceExtensionCredentialSchema,
  type PersonalDeviceGetMovementInput,
  PersonalDeviceGetMovementInputSchema,
  type PersonalDeviceKind,
  PersonalDeviceKindSchema,
  type PersonalDeviceLinkType,
  PersonalDeviceLinkTypeSchema,
  type PersonalDeviceListStaysInput,
  PersonalDeviceListStaysInputSchema,
  type PersonalDeviceListStaysResult,
  PersonalDeviceListStaysResultSchema,
  type PersonalDeviceLiveProtocol,
  type PersonalDeviceLocationReport,
  PersonalDeviceLocationReportSchema,
  type PersonalDeviceMovement,
  PersonalDeviceMovementSchema,
  type PersonalDeviceMuteScope,
  PersonalDeviceMuteScopeKindSchema,
  PersonalDeviceMuteScopeSchema,
  type PersonalDeviceNetworkReport,
  PersonalDeviceNetworkReportSchema,
  type PersonalDevicePositionAccess,
  PersonalDevicePositionAccessSchema,
  type PersonalDevicePositionPermission,
  PersonalDevicePositionPermissionSchema,
  type PersonalDevicePushRelay,
  type PersonalDevicePushRelayInfo,
  PersonalDevicePushRelayInfoSchema,
  PersonalDevicePushRelaySchema,
  type PersonalDevicePushResult,
  PersonalDevicePushResultSchema,
  type PersonalDeviceReadings,
  PersonalDeviceReadingsSchema,
  type PersonalDeviceRef,
  PersonalDeviceRefSchema,
  type PersonalDeviceRegisterInput,
  PersonalDeviceRegisterInputSchema,
  type PersonalDeviceRegisterPushInput,
  PersonalDeviceRegisterPushInputSchema,
  type PersonalDeviceReloadWidgetsResult,
  PersonalDeviceReloadWidgetsResultSchema,
  type PersonalDeviceReportInput,
  PersonalDeviceReportInputSchema,
  type PersonalDeviceReportResult,
  PersonalDeviceReportResultSchema,
  type PersonalDeviceSendSelfTestCallInput,
  PersonalDeviceSendSelfTestCallInputSchema,
  type PersonalDeviceSendSelfTestCallResult,
  PersonalDeviceSendSelfTestCallResultSchema,
  type PersonalDeviceSendSelfTestPushInput,
  PersonalDeviceSendSelfTestPushInputSchema,
  type PersonalDeviceSendTestPushInput,
  PersonalDeviceSendTestPushInputSchema,
  type PersonalDeviceSendTestPushResult,
  PersonalDeviceSendTestPushResultSchema,
  type PersonalDeviceSetGroupMuteInput,
  PersonalDeviceSetGroupMuteInputSchema,
  type PersonalDeviceStayAddressState,
  PersonalDeviceStayAddressStateSchema,
  type PersonalDeviceSummary,
  PersonalDeviceSummarySchema,
  PersonalDeviceTestCallDelaySchema,
  PersonalDeviceTestCallEndKindSchema,
  type PersonalDeviceTestCallRefusal,
  PersonalDeviceTestCallRefusalSchema,
  type PersonalDeviceTestPushMedia,
  type PersonalDeviceTestPushMediaReason,
  PersonalDeviceTestPushMediaReasonSchema,
  PersonalDeviceTestPushMediaSchema,
  type PersonalDeviceUnregisterPushResult,
  PersonalDeviceUnregisterPushResultSchema,
  type PersonalDeviceUpdatePushInput,
  PersonalDeviceUpdatePushInputSchema,
  type PersonalDeviceWatchPairing,
  PersonalDeviceWatchPairingSchema,
  type PersonalDeviceWidgetReloadDrop,
  personalDeviceAppCapability,
  type Stay,
  StaySchema,
  WATCH_PAIRING_GRANT_PREFIX,
  WATCH_PAIRING_MAX_LIVE,
  WATCH_PAIRING_TTL_MS,
  type WatchCredential,
  WatchCredentialSchema,
  type WatchPairRedeemBody,
  WatchPairRedeemBodySchema,
  type WatchPairResult,
  WatchPairResultSchema,
} from './personal-device-app.cap.js'
export {
  type IPersonalDeviceSelfProvider,
  PersonalDeviceCallIdSchema,
  type PersonalDeviceCallPassRefusal,
  PersonalDeviceCallPassRefusalSchema,
  type PersonalDeviceCallPassResult,
  PersonalDeviceCallPassResultSchema,
  type PersonalDeviceCallReplyInput,
  PersonalDeviceCallReplyInputSchema,
  type PersonalDeviceCallReplyResult,
  PersonalDeviceCallReplyResultSchema,
  personalDeviceSelfCapability,
} from './personal-device-self.cap.js'
export {
  type IPetFeederProvider,
  PET_FEEDER_MANUAL_FEED_MAX,
  PET_FEEDER_MANUAL_FEED_MIN,
  type PetFeederStatus,
  PetFeederStatusSchema,
  petFeederCapability,
} from './pet-feeder.cap.js'
export {
  type IPetFountainProvider,
  PET_FOUNTAIN_WATER_KEY,
  type PetFountainStatus,
  PetFountainStatusSchema,
  petFountainCapability,
  petFountainWaterItem,
} from './pet-fountain.cap.js'
export {
  type IPickableEntitiesProvider,
  type PickableEntitiesListInput,
  PickableEntitiesListInputSchema,
  type PickableEntitiesListOutput,
  PickableEntitiesListOutputSchema,
  type PickableEntity,
  PickableEntitySchema,
  type PickableKind,
  PickableKindSchema,
  type PickableSource,
  pickableEntitiesCapability,
} from './pickable-entities.cap.js'
export {
  type IPlacesProvider,
  PLACE_DEFAULT_RADIUS_M,
  PLACE_DUPLICATE_NAME_CODE,
  PLACE_INVALID_CODE,
  PLACE_MIN_RADIUS_M,
  type Place,
  type PlaceInput,
  PlaceInputSchema,
  type PlaceMembership,
  PlaceMembershipSchema,
  PlaceSchema,
  placesCapability,
} from './places.cap.js'
export {
  type IPlateGalleryProvider,
  type PlateInfo,
  plateGalleryCapability,
  type Vehicle,
  type VehicleSampleInfo,
} from './plate-gallery.cap.js'
// ── Platform probe (per-node hardware + inference backend scoring) ─
export {
  type AcceleratorRescan,
  type HardwareDecodeAccels,
  type HardwareEncoderId,
  type HardwareEncoderProbe,
  type HardwareEncoders,
  type IPlatformProbeProvider,
  platformProbeCapability,
} from './platform-probe.cap.js'
// HA-targeted multi-metric + generic sensor caps (Phase B3)
export {
  type IPowerMeterProvider,
  netPowerOf,
  type PowerMeterStatus,
  PowerMeterStatusSchema,
  powerMeterCapability,
} from './power-meter.cap.js'
export {
  type IPowerSourceProvider,
  POWER_SOURCE_OFF_SECONDS_DEFAULT,
  POWER_SOURCE_OFF_SECONDS_MAX,
  POWER_SOURCE_OFF_SECONDS_MIN,
  type PowerSourceActionResult,
  PowerSourceActionResultSchema,
  type PowerSourceInfo,
  PowerSourceInfoSchema,
  type PowerSourceRefusalReason,
  PowerSourceRefusalReasonSchema,
  type PowerSourceState,
  PowerSourceStateSchema,
  powerSourceCapability,
} from './power-source.cap.js'
export {
  type GpsLocation,
  type IPresenceProvider,
  type PresenceStatus,
  PresenceStatusSchema,
  presenceCapability,
} from './presence.cap.js'
export {
  type IPressureSensorProvider,
  type PressureSensorStatus,
  PressureSensorStatusSchema,
  pressureSensorCapability,
} from './pressure-sensor.cap.js'
export {
  type IPrivacyMaskProvider,
  type PrivacyMaskOptions,
  PrivacyMaskOptionsSchema,
  type PrivacyMaskPatch,
  PrivacyMaskPatchSchema,
  type PrivacyMaskRegion,
  PrivacyMaskRegionSchema,
  type PrivacyMaskShape,
  PrivacyMaskShapeSchema,
  type PrivacyMaskStatus,
  PrivacyMaskStatusSchema,
  privacyMaskCapability,
  summarisePrivacyAudio,
} from './privacy-mask.cap.js'
// ── Device-Scoped Camera Caps ───────────────────────────────────────
export {
  type IPtzProvider,
  type PtzHomePreset,
  PtzHomePresetSchema,
  type PtzHomeReturn,
  PtzHomeReturnSchema,
  PtzMoveCommandSchema,
  type PtzOptions,
  PtzOptionsSchema,
  PtzPositionSchema,
  type PtzPreset,
  type PtzPresetFunction,
  PtzPresetFunctionSchema,
  PtzPresetSchema,
  type PtzStatus,
  PtzStatusSchema,
  ptzCapability,
} from './ptz.cap.js'
export {
  type IPtzAutotrackProvider,
  type PtzAutotrackRuntimeState,
  PtzAutotrackRuntimeStateSchema,
  type PtzAutotrackSettings,
  PtzAutotrackSettingsSchema,
  type PtzAutotrackStatus,
  PtzAutotrackStatusSchema,
  type PtzAutotrackTargetOption,
  PtzAutotrackTargetOptionSchema,
  ptzAutotrackCapability,
} from './ptz-autotrack.cap.js'
export {
  type IPumpCycleProvider,
  type PumpCycleStatus,
  PumpCycleStatusSchema,
  pumpCycleCapability,
} from './pump-cycle.cap.js'
export { type IRebootProvider, rebootCapability } from './reboot.cap.js'
export {
  type IRecordingProvider,
  RECORDING_SOURCE_DOMINEVO,
  RECORDING_SOURCE_DOMINEVO_ADDON,
  type RecordingAvailability,
  RecordingAvailabilitySchema,
  type RecordingDays,
  RecordingDaysSchema,
  type RecordingManifest,
  RecordingManifestSchema,
  type RecordingPlayback,
  RecordingPlaybackSchema,
  RecordingRangeSchema,
  type RecordingRead,
  RecordingReadSchema,
  type RecordingSource,
  type RecordingSourceAvailability,
  RecordingSourceAvailabilitySchema,
  type RecordingSourceOptions,
  RecordingSourceOptionsSchema,
  RecordingSourceSchema,
  recordingCapability,
} from './recording.cap.js'
export {
  type IRecordingArchiveProvider,
  type LocateSegmentResult,
  LocateSegmentResultSchema,
  RECORDING_TIMELINE_BATCH_MAX,
  type ReadGopBytesResult,
  ReadGopBytesResultSchema,
  type ReadSegmentBytesResult,
  ReadSegmentBytesResultSchema,
  type ReadWindowBytesResult,
  ReadWindowBytesResultSchema,
  type RecordingAvailabilityForDevice,
  RecordingAvailabilityForDeviceSchema,
  type RecordingDaysForDevice,
  RecordingDaysForDeviceSchema,
  type RecordingDeviceUsage,
  RecordingDeviceUsageSchema,
  type RecordingFleetCamera,
  RecordingFleetCameraSchema,
  type RecordingFleetState,
  RecordingFleetStateSchema,
  type RecordingLocationUsage,
  RecordingLocationUsageSchema,
  type RecordingRebalanceInput,
  RecordingRebalanceInputSchema,
  type RecordingRebalanceMove,
  RecordingRebalanceMoveSchema,
  type RecordingRebalancePlan,
  RecordingRebalancePlanSchema,
  type RecordingRebalanceSkip,
  type RecordingRebalanceSkipReason,
  RecordingRebalanceSkipReasonSchema,
  RecordingRebalanceSkipSchema,
  type RecordingStatus,
  RecordingStatusSchema,
  type RecordingStorageUsage,
  RecordingStorageUsageSchema,
  recordingArchiveCapability,
} from './recording-archive.cap.js'
export {
  type ClipExportFailure,
  ClipExportFailureSchema,
  clipExportFailure,
  clipExportFailureOf,
  EXPORT_DENSE_MAX_RANGES,
  type ExportBytes,
  ExportBytesSchema,
  type ExportClipSubject,
  ExportClipSubjectSchema,
  type ExportDense,
  type ExportDenseRange,
  ExportDenseRangeSchema,
  ExportDenseSchema,
  type ExportDownload,
  ExportDownloadSchema,
  type ExportFootageSubject,
  ExportFootageSubjectSchema,
  type ExportOptions,
  ExportOptionsSchema,
  type ExportRecord,
  ExportRecordSchema,
  ExportSpeedSchema,
  type ExportState,
  ExportStateSchema,
  type ExportSubject,
  ExportSubjectSchema,
  ExportTimelapseSchema,
  exportSubjectOf,
  type IRecordingExportProvider,
  RECORDING_EXPORT_MAX_READ_BYTES,
  recordingExportCapability,
  resolveCreateExportSubject,
  resolveExportProfiles,
} from './recording-export.cap.js'
export {
  type IRecordingOnboardProvider,
  type OnboardAllowedValues,
  type OnboardFieldSupport,
  OnboardFieldSupportSchema,
  type OnboardRecordTrack,
  OnboardRecordTrackSchema,
  type OnboardScheduleSupport,
  OnboardScheduleSupportSchema,
  type OnboardStorage,
  OnboardStorageSchema,
  type OnboardStorageVolume,
  OnboardStorageVolumeSchema,
  type RecordingOnboardOptions,
  RecordingOnboardOptionsSchema,
  type RecordingOnboardPatch,
  RecordingOnboardPatchSchema,
  type RecordingOnboardStatus,
  RecordingOnboardStatusSchema,
  type RecordTrigger,
  RecordTriggerSchema,
  type RecordWindow,
  RecordWindowSchema,
  recordingOnboardCapability,
} from './recording-onboard.cap.js'
export {
  DAY_NAMES,
  DAYS_PER_WEEK,
  dayOfWeekToIndex,
  describeOnboardClamp,
  describeOnboardRefusal,
  formatMinutes,
  HOURS_PER_DAY,
  MINUTES_PER_DAY,
  minutesToTimeOfDay,
  timeOfDayToMinutes,
  WEEKLY_MASK_LENGTH,
  weeklyMaskIndex,
  weeklyMaskIsUniform,
  weeklyMaskToWindows,
  windowsToWeeklyMask,
} from './recording-onboard-rules.js'
export {
  type IRecordingSignalProvider,
  type RecordingSignalRuntimeState,
  RecordingSignalRuntimeStateSchema,
  type RecordingSignalStatus,
  RecordingSignalStatusSchema,
  recordingSignalCapability,
} from './recording-signal.cap.js'
// Infrared: the command map (remote); the transport (ir-transmitter) is exported below
export {
  type IRemoteProvider,
  REMOTE_CONFIG_REFUSALS,
  REMOTE_HOLD_REFUSAL_REASONS,
  REMOTE_MAX_REPEAT,
  REMOTE_MEDIA_COMMANDS,
  REMOTE_REFUSAL_REASONS,
  type RemoteHoldStartResult,
  RemoteHoldStartResultSchema,
  type RemoteMediaCommand,
  type RemoteMediaCommandResult,
  RemoteMediaCommandResultSchema,
  RemoteMediaCommandSchema,
  type RemoteRefusalReason,
  RemoteRefusalReasonSchema,
  type RemoteSendResult,
  RemoteSendResultSchema,
  type RemoteSetConfigResult,
  RemoteSetConfigResultSchema,
  remoteCapability,
} from './remote.cap.js'
export {
  type IRemoteLayoutComponentsProvider,
  remoteLayoutComponentsCapability,
} from './remote-layout-components.cap.js'
export {
  RESERVED_COLLECTION_SOURCES,
  type ReservedCollectionSource,
  reservedSourceOwner,
} from './reserved-collection-sources.js'
export { type IResyncProvider, ResyncDeviceInputSchema, resyncCapability } from './resync.cap.js'
export type {
  IRetentionSourceProvider,
  RetentionKnob,
  RetentionScope,
  RetentionUnit,
  RetentionWrite,
} from './retention-source.cap.js'
export {
  RetentionKnobSchema,
  RetentionScopeSchema,
  RetentionUnitSchema,
  RetentionWriteSchema,
  retentionSourceCapability,
} from './retention-source.cap.js'
export {
  type IRunningStateProvider,
  type RunningStateSource,
  RunningStateSourceSchema,
  type RunningStateStatus,
  RunningStateStatusSchema,
  runningStateCapability,
} from './running-state.cap.js'
export {
  type ISceneMonitorProvider,
  SCENE_CONDITIONS,
  SCENE_CONFIRM_DEFAULT_MAX_IMAGE_PX,
  SCENE_CONFIRM_DEFAULT_TIMEOUT_MS,
  SCENE_DEFAULT_ANCHOR_THRESHOLD,
  SCENE_DEFAULT_CHECK_INTERVAL_SEC,
  SCENE_DEFAULT_OBSERVATION_SPACING_SEC,
  SCENE_DEFAULT_QUIET_SECONDS,
  SCENE_DEFAULT_UNCOVERED_POLICY,
  SCENE_DIVERGED,
  SCENE_RESET_RECAPTURES,
  type SceneCheck,
  SceneCheckSchema,
  type SceneCondition,
  SceneConditionSchema,
  type SceneConfirm,
  SceneConfirmSchema,
  type SceneMonitor,
  SceneMonitorSchema,
  type SceneMonitorState,
  SceneMonitorStateSchema,
  type SceneMonitorStatus,
  type SceneMonitorStatusForDevice,
  SceneMonitorStatusForDeviceSchema,
  SceneMonitorStatusSchema,
  type SceneReference,
  SceneReferenceSchema,
  type SceneUnavailable,
  SceneUnavailableSchema,
  type SceneUncoveredPolicy,
  SceneUncoveredPolicySchema,
  type SceneVerdict,
  SceneVerdictSchema,
  sceneMonitorCapability,
} from './scene-monitor.cap.js'
export { type ISchedulersProvider, schedulersCapability } from './schedulers.cap.js'
export { type AudioHeard, type AudioHeardOrigin, AudioHeardSchema } from './schemas/audio-heard.js'
export {
  type DiscoveryAddedAs,
  DiscoveryAddedAsSchema,
  type DiscoveryObservation,
  DiscoveryObservationSchema,
  type DiscoveryProposal,
  type DiscoveryProposalBody,
  DiscoveryProposalBodySchema,
  DiscoveryProposalSchema,
  type DiscoveryTarget,
  DiscoveryTargetSchema,
  type OfferedCandidate,
  OfferedCandidateSchema,
  type OfferedProposal,
  OfferedProposalSchema,
} from './schemas/discovery-proposals.js'
export {
  type PackageLlmVerdict,
  PackageLlmVerdictSchema,
} from './schemas/package-llm-verdict.js'
export { type PackageSeen, PackageSeenSchema } from './schemas/package-seen.js'
export {
  type AddFoundTvRefusal,
  AddFoundTvRefusalSchema,
  type AddFoundTvResult,
  AddFoundTvResultSchema,
  type FoundTv,
  FoundTvSchema,
  type TvProviderAvailability,
  TvProviderAvailabilitySchema,
  type TvSearch,
  TvSearchSchema,
  type TvSearchState,
  TvSearchStateSchema,
} from './schemas/tv-search.js'
export {
  type ZoneRule,
  type ZoneRuleMode,
  ZoneRuleModeEnum,
  ZoneRuleSchema,
  type ZoneRules,
  ZoneRulesArraySchema,
} from './schemas/zone-rule.js'
export {
  type IScriptRunnerProvider,
  type ScriptRunnerStatus,
  ScriptRunnerStatusSchema,
  scriptRunnerCapability,
} from './script-runner.cap.js'
// ── Sharing ─────────────────────────────────────────────────────────
export {
  type ISharingProvider,
  SHARE_RESOURCE_KINDS,
  type ShareGrant,
  ShareGrantSchema,
  type ShareLevel,
  ShareLevelSchema,
  type ShareResource,
  type ShareResourceKind,
  ShareResourceKindSchema,
  ShareResourceSchema,
  sharingCapability,
} from './sharing.cap.js'
export {
  type ISirenProvider,
  type SirenDurationRange,
  SirenDurationRangeSchema,
  SirenDurationUnit,
  type SirenDurationUnitValue,
  type SirenOptions,
  SirenOptionsSchema,
  SirenOptionsSource,
  type SirenOptionsSourceValue,
  type SirenRuntimeState,
  SirenRuntimeStateSchema,
  type SirenStatus,
  SirenStatusSchema,
  type SirenTriggerInput,
  SirenTriggerInputSchema,
  sirenCapability,
} from './siren.cap.js'
export type {
  SirenPlaysActivation,
  SirenTriggerPlan,
  SirenTriggerRequest,
} from './siren-duration.js'
export {
  planSirenTrigger,
  resolveSirenPlays,
  resolveSirenSeconds,
  sirenIdleStatus,
  sirenPlayChoices,
  sirenTriggeredStatus,
} from './siren-duration.js'
export {
  type ISiteModesProvider,
  type SiteModesOverrideInput,
  SiteModesOverrideInputSchema,
  siteModesCapability,
} from './site-modes.cap.js'
export {
  type ISmokeProvider,
  type SmokeStatus,
  SmokeStatusSchema,
  smokeCapability,
} from './smoke.cap.js'
export {
  type CamStreamDescriptor,
  CamStreamDescriptorSchema,
  type IStreamCatalogProvider,
  type StreamCatalogState,
  streamCatalogCapability,
} from './stream-catalog.cap.js'
export {
  type IStreamParamsProvider,
  type StreamParamsOptions,
  StreamParamsOptionsSchema,
  type StreamParamsStatus,
  StreamParamsStatusSchema,
  type StreamProfile,
  StreamProfileConfigSchema,
  StreamProfileOptionsSchema,
  type StreamProfilePatch,
  StreamProfilePatchSchema,
  StreamProfileSchema,
  streamParamsCapability,
} from './stream-params.cap.js'
export {
  buildStreamParamsConfigSchema,
  parseStreamParamsFormPatch,
  STREAM_PROFILE_META,
  type StreamProfileMeta,
} from './stream-params-config-schema.js'
export {
  type ISwitchProvider,
  SWITCH_DEFAULT_OPTIONS,
  SWITCH_SETTABLE_GATE,
  type SwitchOptions,
  SwitchOptionsSchema,
  type SwitchStatus,
  SwitchStatusSchema,
  switchCapability,
  switchRefusesSetState,
} from './switch.cap.js'
// ── Core/Server Caps (Phase E — formerly hand-written core routers) ─
export {
  type DebugWatchInput,
  type DebugWatchResult,
  type DiagnosticId,
  DiagnosticIdSchema,
  type DiagnosticWindow,
  type DiagnosticWindowPatch,
  DiagnosticWindowPatchSchema,
  DiagnosticWindowSchema,
  FeatureManifestSchema,
  type GetLoggingSettingsInput,
  GetLoggingSettingsInputSchema,
  HealthStatusSchema,
  type ISystemProvider,
  type LogChannelWindowPatch,
  LogChannelWindowPatchSchema,
  type LogChannelWindowState,
  LogChannelWindowStateSchema,
  type LoggingEffective,
  LoggingEffectiveSchema,
  type LoggingExplicit,
  LoggingExplicitSchema,
  type LoggingLevelLayer,
  LoggingLevelLayerSchema,
  type LoggingLevelSource,
  LoggingLevelSourceSchema,
  type LoggingScopeKind,
  LoggingScopeKindSchema,
  type LoggingSettingsPatch,
  LoggingSettingsPatchSchema,
  type LoggingSettingsState,
  LoggingSettingsStateSchema,
  NetworkAddressSchema,
  type ReportedFailureContribution,
  ReportedFailureContributionSchema,
  type ReportedLoadContribution,
  ReportedLoadContributionSchema,
  type RequestCensusGroup,
  RequestCensusGroupSchema,
  type RequestCensusProcedure,
  RequestCensusProcedureSchema,
  type RequestCensusSnapshot,
  RequestCensusSnapshotSchema,
  type RequestCensusStatus,
  RequestCensusStatusSchema,
  type SetLoggingSettingsInput,
  SetLoggingSettingsInputSchema,
  type SetSiteLocationInput,
  SetSiteLocationInputSchema,
  type SiteLocation,
  SiteLocationSchema,
  type SiteLocationSource,
  SiteLocationSourceSchema,
  type SiteLocationStatus,
  SiteLocationStatusSchema,
  systemCapability,
  type TransportPlane,
  type TransportPlaneCounts,
  TransportPlaneCountsSchema,
  TransportPlaneSchema,
} from './system.cap.js'
export {
  type ITagsProvider,
  type TagEntry,
  TagEntrySchema,
  type TagListCounts,
  TagListCountsSchema,
  type TagUsageCounts,
  TagUsageCountsSchema,
  tagsCapability,
} from './tags.cap.js'
export {
  type ITamperProvider,
  type TamperStatus,
  TamperStatusSchema,
  tamperCapability,
} from './tamper.cap.js'
// HA-targeted numeric single-metric sensor caps (Phase B2)
export {
  type ITemperatureSensorProvider,
  type TemperatureSensorStatus,
  TemperatureSensorStatusSchema,
  temperatureSensorCapability,
} from './temperature-sensor.cap.js'
export {
  type ITemplateProvider,
  TEMPLATE_WRITE_REFUSALS,
  type TemplateAutomationUser,
  TemplateAutomationUserSchema,
  type TemplateDeleteResult,
  TemplateDeleteResultSchema,
  type TemplateRecord,
  TemplateRecordSchema,
  type TemplateUser,
  TemplateUserSchema,
  type TemplateWriteResult,
  TemplateWriteResultSchema,
  templateCapability,
} from './template.cap.js'
export { type IToastProvider, ToastSchema, toastCapability } from './toast.cap.js'
export type {
  ITrainingOrchestrator,
  TrainingAcceleratorRef,
  TrainingBaseModel,
  TrainingCanary,
  TrainingCanaryTarget,
  TrainingCorpusSelection,
  TrainingFailureReason,
  TrainingJob,
  TrainingJobPlan,
  TrainingJobRequest,
  TrainingJobState,
  TrainingPreset,
  TrainingProgressPoint,
  TrainingRefusalReason,
  TrainingSplitPlan,
} from './training.cap.js'
export {
  TrainingAcceleratorRefSchema,
  TrainingBaseModelSchema,
  TrainingCanarySchema,
  TrainingCanaryTargetSchema,
  TrainingCorpusSelectionSchema,
  TrainingFailureReasonSchema,
  TrainingJobPlanSchema,
  TrainingJobRequestSchema,
  TrainingJobSchema,
  TrainingJobStateSchema,
  TrainingPresetSchema,
  TrainingProgressPointSchema,
  TrainingRefusalReasonSchema,
  TrainingSplitPlanSchema,
  trainingCapability,
} from './training.cap.js'
export type {
  ITrainingCloudProvider,
  ProviderJobState,
  ProviderJobStatus,
  TrainerSourceRef,
  TrainingGpuOption,
  TrainingLogLine,
  TrainingProviderDefaults,
  TrainingProviderDescriptor,
  TrainingProviderEntry,
  TrainingProviderType,
  TrainingRegionOption,
} from './training-provider.cap.js'
export {
  ProviderJobStateSchema,
  ProviderJobStatusSchema,
  TrainerSourceRefSchema,
  TrainingGpuOptionSchema,
  TrainingLogLineSchema,
  TrainingProviderDefaultsSchema,
  TrainingProviderDescriptorSchema,
  TrainingProviderEntrySchema,
  TrainingProviderTypeSchema,
  TrainingRegionOptionSchema,
  trainingProviderCapability,
} from './training-provider.cap.js'
export {
  hasFirmwareUpdate,
  type IUpdateProvider,
  type UpdateStatus,
  UpdateStatusSchema,
  updateCapability,
} from './update.cap.js'
// ── User Management ─────────────────────────────────────────────────
export {
  CreateUserInputSchema,
  ExternalIdentityKeySchema,
  ExternalIdentitySchema,
  type IUserManagementProvider,
  UpdateUserInputSchema,
  UsernameSchema,
  UserSummarySchema,
  userManagementCapability,
} from './user-management.cap.js'
export {
  type IVacuumControlProvider,
  type VacuumControlStatus,
  VacuumControlStatusSchema,
  type VacuumState,
  VacuumStateSchema,
  vacuumControlCapability,
} from './vacuum-control.cap.js'
export {
  type IValveProvider,
  type ValveState,
  ValveStateSchema,
  type ValveStatus,
  ValveStatusSchema,
  valveCapability,
} from './valve.cap.js'
export {
  emptyVehicleStatus,
  type IVehicleProvider,
  VEHICLE_REFRESH_REFUSALS,
  type VehicleRefreshRefusal,
  VehicleRefreshRefusalSchema,
  type VehicleRefreshResult,
  VehicleRefreshResultSchema,
  type VehicleStatus,
  VehicleStatusSchema,
  type VehicleTyreWarnings,
  VehicleTyreWarningsSchema,
  type VehicleWheelOpenings,
  VehicleWheelOpeningsSchema,
  vehicleCapability,
} from './vehicle.cap.js'
export {
  type IVibrationProvider,
  type VibrationStatus,
  VibrationStatusSchema,
  vibrationCapability,
} from './vibration.cap.js'
export {
  type IWaterHeaterProvider,
  type WaterHeaterStatus,
  WaterHeaterStatusSchema,
  waterHeaterCapability,
} from './water-heater.cap.js'
// Read-only display caps (HA weather / image)
export {
  type IWeatherProvider,
  type WeatherStatus,
  WeatherStatusSchema,
  weatherCapability,
} from './weather.cap.js'
export {
  type IWeatherForecastProvider,
  WEATHER_BELIEVED_MS,
  WEATHER_HOME_PLACE_ID,
  WEATHER_HOUSE_PLACES_MAX,
  WEATHER_MAX_DAYS,
  WEATHER_MAX_HOURS,
  WEATHER_PLACE_NAME_MAX_LENGTH,
  WEATHER_PLACES_PER_PERSON,
  WEATHER_PLACES_TOTAL,
  WEATHER_VIEW_FEATURE,
  type WeatherAddPlaceInput,
  WeatherAddPlaceInputSchema,
  type WeatherForecastAnswer,
  WeatherForecastAnswerSchema,
  type WeatherForecastInput,
  WeatherForecastInputSchema,
  type WeatherNextPrecipitation,
  WeatherNextPrecipitationSchema,
  type WeatherPlace,
  type WeatherPlaceRefusal,
  WeatherPlaceRefusalSchema,
  type WeatherPlaceResult,
  WeatherPlaceResultSchema,
  WeatherPlaceSchema,
  type WeatherPlaceSearchAnswer,
  WeatherPlaceSearchAnswerSchema,
  type WeatherRefreshFailure,
  WeatherRefreshFailureSchema,
  type WeatherRemovePlaceResult,
  WeatherRemovePlaceResultSchema,
  type WeatherSourceRef,
  WeatherSourceRefSchema,
  weatherForecastCapability,
} from './weather-forecast.cap.js'
export {
  type IWeatherForecastAdminProvider,
  type WeatherSetSourceResult,
  WeatherSetSourceResultSchema,
  type WeatherSourceEntry,
  WeatherSourceEntrySchema,
  type WeatherSourcesAnswer,
  WeatherSourcesAnswerSchema,
  weatherForecastAdminCapability,
} from './weather-forecast-admin.cap.js'
export {
  type IWeatherForecastSourceProvider,
  WEATHER_COORDINATE_DECIMALS,
  WEATHER_PLACE_QUERY_MAX_LENGTH,
  WEATHER_PLACE_SEARCH_MAX_RESULTS,
  type WeatherAlert,
  WeatherAlertSchema,
  type WeatherAlertSeverity,
  WeatherAlertSeveritySchema,
  type WeatherCondition,
  WeatherConditionSchema,
  type WeatherCredit,
  WeatherCreditSchema,
  type WeatherCurrent,
  WeatherCurrentSchema,
  WeatherDateSchema,
  type WeatherDay,
  WeatherDaySchema,
  type WeatherFailureReason,
  WeatherFailureReasonSchema,
  type WeatherForecastData,
  WeatherForecastDataSchema,
  type WeatherHour,
  WeatherHourSchema,
  type WeatherPlaceHit,
  WeatherPlaceHitSchema,
  type WeatherPlaceSearchInput,
  WeatherPlaceSearchInputSchema,
  type WeatherPosition,
  WeatherPositionSchema,
  type WeatherSourceBlockedReason,
  WeatherSourceBlockedReasonSchema,
  type WeatherSourceForecastInput,
  WeatherSourceForecastInputSchema,
  type WeatherSourceForecastResult,
  WeatherSourceForecastResultSchema,
  type WeatherSourceInfo,
  WeatherSourceInfoSchema,
  type WeatherSourceSearchResult,
  WeatherSourceSearchResultSchema,
  weatherForecastSourceCapability,
} from './weather-forecast-source.cap.js'
export {
  type IWeatherStationProvider,
  type WeatherStationStatus,
  WeatherStationStatusSchema,
  weatherStationCapability,
} from './weather-station.cap.js'
export {
  deriveWorkloadControls,
  type IWorkloadProvider,
  isWorkloadSettled,
  WORKLOAD_ACTIONS,
  WORKLOAD_ROLES,
  WORKLOAD_STATES,
  WORKLOAD_TRANSITION_CATEGORY,
  type WorkloadAction,
  type WorkloadControl,
  type WorkloadControls,
  type WorkloadOptions,
  WorkloadOptionsSchema,
  type WorkloadPort,
  type WorkloadPortProtocol,
  WorkloadPortProtocolSchema,
  WorkloadPortSchema,
  type WorkloadResources,
  WorkloadResourcesSchema,
  type WorkloadSections,
  type WorkloadSettledState,
  type WorkloadState,
  WorkloadStateSchema,
  type WorkloadStatus,
  WorkloadStatusSchema,
  type WorkloadTransitionEventData,
  type WorkloadTransitionKind,
  workloadCapability,
  workloadTransition,
} from './workload.cap.js'
export {
  type CameraOccupancySnapshot,
  type CameraOccupancySnapshotForDevice,
  CameraOccupancySnapshotForDeviceSchema,
  type HistoryPoint,
  HistoryPointSchema,
  type HistoryResolution,
  HistoryResolutionEnum,
  type IZoneAnalyticsProvider,
  type PerScopeBreakdown,
  PerScopeBreakdownSchema,
  type StationaryObject,
  StationaryObjectSchema,
  type ZoneScopeBreakdown,
  ZoneScopeBreakdownSchema,
  zoneAnalyticsCapability,
} from './zone-analytics.cap.js'
export {
  type IZoneRulesProvider,
  type ZoneRuleStage,
  ZoneRuleStageEnum,
  zoneRulesCapability,
} from './zone-rules.cap.js'
export {
  type IZonesProvider,
  type PolygonPoint,
  PolygonPointSchema,
  type Zone,
  type ZoneKind,
  ZoneKindEnum,
  ZoneSchema,
  zonesCapability,
} from './zones.cap.js'

import type { IReadinessRegistry } from '../interfaces/readiness.js'
import type { accessoriesCapability } from './accessories.cap.js'
import type { actionSourceCapability } from './action-source.cap.js'
import type { actionsCapability } from './actions.cap.js'
import type { addonPagesCapability } from './addon-pages.cap.js'
import type { addonPagesSourceCapability } from './addon-pages-source.cap.js'
import type { addonRoutesCapability } from './addon-routes.cap.js'
// ── Strongly-typed readiness registry ───────────────────────────────
//
// `CapabilityName` is the exhaustive union of every registered capability's
// `.name` literal. Passing it to `IReadinessRegistry<CapabilityName>` means
// the compiler rejects any unknown string (e.g. a stale 'detection-pipeline'
// instead of 'pipeline-executor') at call sites.
import type { addonSettingsCapability } from './addon-settings.cap.js'
import type { addonWidgetsCapability } from './addon-widgets.cap.js'
import type { addonWidgetsSourceCapability } from './addon-widgets-source.cap.js'
import type { addonsCapability } from './addons.cap.js'
import type { addressRoleSourceCapability } from './address-role-source.cap.js'
import type { adminUiCapability } from './admin-ui.cap.js'
import type { aiActionsCapability } from './ai-actions.cap.js'
import type { aiAssistCapability } from './ai-assist.cap.js'
import type { aiEngineRuntimeCapability } from './ai-engine-runtime.cap.js'
import type { aiEnginesCapability } from './ai-engines.cap.js'
import type { airQualitySensorCapability } from './air-quality-sensor.cap.js'
import type { alarmPanelCapability } from './alarm-panel.cap.js'
import type { alertsCapability } from './alerts.cap.js'
import type { ambientLightSensorCapability } from './ambient-light-sensor.cap.js'
import type { appRulesCapability } from './app-rules.cap.js'
import type { appSourceCapability } from './app-source.cap.js'
import type { appsCapability } from './apps.cap.js'
import type { artifactsCapability } from './artifacts.cap.js'
import type { audioAnalysisCapability } from './audio-analysis.cap.js'
import type { audioAnalyzerCapability } from './audio-analyzer.cap.js'
import type { audioCodecCapability } from './audio-codec.cap.js'
import type { audioMetricsCapability } from './audio-metrics.cap.js'
import type { auditCapability } from './audit.cap.js'
import type { auditSourceCapability } from './audit-source.cap.js'
import type { authProviderCapability } from './auth-provider.cap.js'
import type { automationControlCapability } from './automation-control.cap.js'
import type { backupCapability } from './backup.cap.js'
import type { batteryCapability } from './battery.cap.js'
import type { binaryCapability } from './binary.cap.js'
import type { boardKeySourceCapability } from './board-key-source.cap.js'
import type { brightnessCapability } from './brightness.cap.js'
import type { brokerCapability } from './broker.cap.js'
import type { buttonCapability } from './button.cap.js'
import type { calendarDigestAdoptionCapability } from './calendar-digest-adoption.cap.js'
import type { calendarSourceCapability } from './calendar-source.cap.js'
import type { calendarsCapability } from './calendars.cap.js'
import type { calendarsEditCapability } from './calendars-edit.cap.js'
import type { calendarsReadCapability } from './calendars-read.cap.js'
import type { cameraControlsCapability } from './camera-controls.cap.js'
import type { cameraCredentialsCapability } from './camera-credentials.cap.js'
import type { cameraGridLayoutCapability } from './camera-grid-layout.cap.js'
import type { cameraPipelineConfigCapability } from './camera-pipeline-config.cap.js'
import type { cameraStreamsCapability } from './camera-streams.cap.js'
import type { carbonMonoxideCapability } from './carbon-monoxide.cap.js'
import type { climateControlCapability } from './climate-control.cap.js'
import type { climateWindowCapability } from './climate-window.cap.js'
import type { clusterUpdateCapability } from './cluster-update.cap.js'
import type { colorCapability } from './color.cap.js'
import type { composerCapability } from './composer.cap.js'
import type { automationHostCapability } from './automation-host.cap.js'
import type { connectivityCapability } from './connectivity.cap.js'
import type { consumablesCapability } from './consumables.cap.js'
import type { contactCapability } from './contact.cap.js'
import type { controlCapability } from './control.cap.js'
import type { coreBlocksCapability } from './core-blocks.cap.js'
import type { coverCapability } from './cover.cap.js'
import type { customModelRegistryCapability } from './custom-model-registry.cap.js'
import type { dashboardsCapability } from './dashboards.cap.js'
import type { dataStoreProviderCapability } from './data-store-provider.cap.js'
import type { databaseSnapshotCapability } from './database-snapshot.cap.js'
import type { dayNightCapability } from './day-night.cap.js'
import type { daylightPhaseCapability } from './daylight-phase.cap.js'
import type { decoderCapability } from './decoder.cap.js'
import type { detectionPipelineCapability } from './detection-pipeline.cap.js'
import type { deviceAdminLinkCapability } from './device-admin-link.cap.js'
import type { deviceAdoptionCapability } from './device-adoption.cap.js'
import type { deviceCredentialsCapability } from './device-credentials.cap.js'
import type { deviceExportCapability } from './device-export.cap.js'
import type { deviceExtensionCapability } from './device-extension.cap.js'
import type { deviceHistoryCapability } from './device-history.cap.js'
import type { deviceManagerCapability } from './device-manager.cap.js'
import type { deviceOpsCapability } from './device-ops.cap.js'
import type { deviceProviderCapability } from './device-provider.cap.js'
import type { deviceRemovalHookCapability } from './device-removal-hook.cap.js'
import type { deviceRunsCapability } from './device-runs.cap.js'
import type { deviceStateCapability } from './device-state.cap.js'
import type { deviceStateRefreshCapability } from './device-state-refresh.cap.js'
import type { deviceStatusCapability } from './device-status.cap.js'
import type { deviceTilesCapability } from './device-tiles.cap.js'
import type { deviceTransitionsCapability } from './device-transitions.cap.js'
import type { dishwasherCapability } from './dishwasher.cap.js'
import type { displayPaletteCapability } from './display-palette.cap.js'
import type { doNotDisturbCapability } from './do-not-disturb.cap.js'
import type { doorbellCapability } from './doorbell.cap.js'
import type { doorbellCallCapability } from './doorbell-call.cap.js'
import type { egressRoutesCapability } from './egress-routes.cap.js'
import type { embeddingEncoderCapability } from './embedding-encoder.cap.js'
import type { energySystemCapability } from './energy-system.cap.js'
import type { enumSensorCapability } from './enum-sensor.cap.js'
import type { errorCapability } from './error.cap.js'
import type { eventEmitterCapability } from './event-emitter.cap.js'
import type { faceGalleryCapability } from './face-gallery.cap.js'
import type { failureContributionCapability } from './failure-contribution.cap.js'
import type { fanControlCapability } from './fan-control.cap.js'
import type { fanPresetsCapability } from './fan-presets.cap.js'
import type { featureProbeCapability } from './feature-probe.cap.js'
import type { filesystemBrowseCapability } from './filesystem-browse.cap.js'
import type { floodCapability } from './flood.cap.js'
import type { gasCapability } from './gas.cap.js'
import type { geocoderCapability } from './geocoder.cap.js'
import type { groupActiveCapability } from './group-active.cap.js'
import type { groupCommandsCapability } from './group-commands.cap.js'
import type { groupStatusCapability } from './group-status.cap.js'
import type { heatPumpControlCapability } from './heat-pump-control.cap.js'
import type { heatPumpStatusCapability } from './heat-pump-status.cap.js'
import type { heatingValveCapability } from './heating-valve.cap.js'
import type { heroLayoutCapability } from './hero-layout.cap.js'
import type { homeChangeCapability } from './home-change.cap.js'
import type { homeReadCapability } from './home-read.cap.js'
import type { humidifierCapability } from './humidifier.cap.js'
import type { humiditySensorCapability } from './humidity-sensor.cap.js'
import type { imageCapability } from './image.cap.js'
import type { imageSettingsCapability } from './image-settings.cap.js'
import type { integrationInstancesCapability } from './integration-instances.cap.js'
import type { integrationsCapability } from './integrations.cap.js'
import type { intercomCapability } from './intercom.cap.js'
import type { irLibraryCapability } from './ir-library.cap.js'
import type { irTransmitterCapability } from './ir-transmitter.cap.js'
import type { jobSourceCapability } from './job-source.cap.js'
import type { jobsCapability } from './jobs.cap.js'
import type { keychainCapability } from './keychain.cap.js'
import type { keychainAdminCapability } from './keychain-admin.cap.js'
import type { lawnMowerControlCapability } from './lawn-mower-control.cap.js'
import type { liveViewLinkCapability } from './live-view-link.cap.js'
import type { llmCapability } from './llm.cap.js'
import type { loadContributionCapability } from './load-contribution.cap.js'
import type { localNetworkCapability } from './local-network.cap.js'
import type { locationCapability } from './location.cap.js'
import type { lockControlCapability } from './lock-control.cap.js'
import type { lockCredentialsCapability } from './lock-credentials.cap.js'
import type { lockGuestAccessCapability } from './lock-guest-access.cap.js'
import type { logChannelsCapability } from './log-channels.cap.js'
import type { logDestinationCapability } from './log-destination.cap.js'
import type { loginMethodCapability } from './login-method.cap.js'
import type { lowPowerSleepCapability } from './low-power-sleep.cap.js'
import type { mapProviderCapability } from './map-provider.cap.js'
import type { mediaCastCapability } from './media-cast.cap.js'
import type { mediaLinkSaveCapability } from './media-link-save.cap.js'
import type { mediaYoutubeCapability } from './media-youtube.cap.js'
import type { mediaLibraryCapability } from './media-library.cap.js'
import type { mediaPlayerCapability } from './media-player.cap.js'
import type { mediaPlayerCommandsCapability } from './media-player-commands.cap.js'
import type { mediaTranscodeCapability } from './media-transcode.cap.js'
import type { meshNetworkCapability } from './mesh-network.cap.js'
import type { meterCapability } from './meter.cap.js'
import type { metricsProviderCapability } from './metrics-provider.cap.js'
import type { migrationsCapability } from './migrations.cap.js'
import type { modelConvertCapability } from './model-convert.cap.js'
import type { modelDistributorCapability } from './model-distributor.cap.js'
import type { motionCapability } from './motion.cap.js'
import type { motionDetectionCapability } from './motion-detection.cap.js'
import type { motionTriggerCapability } from './motion-trigger.cap.js'
import type { motionZonesCapability } from './motion-zones.cap.js'
import type { mqttBrokerCapability } from './mqtt-broker.cap.js'
import type { nativeObjectDetectionCapability } from './native-object-detection.cap.js'
import type { navigationCapability } from './navigation.cap.js'
import type { netFilesCapability } from './net-files.cap.js'
import type { netHostsCapability } from './net-hosts.cap.js'
import type { netReachCapability } from './net-reach.cap.js'
import type { networkAccessCapability } from './network-access.cap.js'
import type { networkLinkCapability } from './network-link.cap.js'
import type { networkQualityCapability } from './network-quality.cap.js'
import type { nodeCertificatesCapability } from './node-certificates.cap.js'
import type { nodeRemovalHookCapability } from './node-removal-hook.cap.js'
import type { nodeStreamsCapability } from './node-streams.cap.js'
import type { nodesCapability } from './nodes.cap.js'
import type { notificationAnswersCapability } from './notification-answers.cap.js'
import type { notificationAudienceCapability } from './notification-audience.cap.js'
import type { notificationGroupsCapability } from './notification-groups.cap.js'
import type { notificationOutputCapability } from './notification-output.cap.js'
import type { notificationOwnHistoryCapability } from './notification-own-history.cap.js'
import type { notificationRulesCapability } from './notification-rules.cap.js'
import type { notificationSendCapability } from './notification-send.cap.js'
import type { notificationSourceCapability } from './notification-source.cap.js'
import type { notifierCapability } from './notifier.cap.js'
import type { numericSensorCapability } from './numeric-sensor.cap.js'
import type { oauthIntegrationCapability } from './oauth-integration.cap.js'
import type { osdCapability } from './osd.cap.js'
import type { osdManagerCapability } from './osd-manager.cap.js'
import type { permissionsCapability } from './permissions.cap.js'
import type { personalDeviceAppCapability } from './personal-device-app.cap.js'
import type { personalDeviceSelfCapability } from './personal-device-self.cap.js'
import type { petFeederCapability } from './pet-feeder.cap.js'
import type { petFountainCapability } from './pet-fountain.cap.js'
import type { pickableEntitiesCapability } from './pickable-entities.cap.js'
import type { pipelineAnalyticsCapability } from './pipeline-analytics.cap.js'
import type { pipelineExecutorCapability } from './pipeline-executor.cap.js'
import type { pipelineOrchestratorCapability } from './pipeline-orchestrator.cap.js'
import type { pipelineRunnerCapability } from './pipeline-runner.cap.js'
import type { placesCapability } from './places.cap.js'
import type { plateGalleryCapability } from './plate-gallery.cap.js'
import type { platformProbeCapability } from './platform-probe.cap.js'
import type { powerMeterCapability } from './power-meter.cap.js'
import type { powerSourceCapability } from './power-source.cap.js'
import type { presenceCapability } from './presence.cap.js'
import type { pressureSensorCapability } from './pressure-sensor.cap.js'
import type { privacyMaskCapability } from './privacy-mask.cap.js'
import type { ptzCapability } from './ptz.cap.js'
import type { ptzAutotrackCapability } from './ptz-autotrack.cap.js'
import type { pumpCycleCapability } from './pump-cycle.cap.js'
import type { rebootCapability } from './reboot.cap.js'
import type { recordEntriesCapability } from './record-entries.cap.js'
import type { recordingCapability } from './recording.cap.js'
import type { recordingArchiveCapability } from './recording-archive.cap.js'
import type { recordingExportCapability } from './recording-export.cap.js'
import type { recordingOnboardCapability } from './recording-onboard.cap.js'
import type { recordingSignalCapability } from './recording-signal.cap.js'
import type { recordsCapability } from './records.cap.js'
import type { remoteCapability } from './remote.cap.js'
import type { remoteLayoutComponentsCapability } from './remote-layout-components.cap.js'
import type { resyncCapability } from './resync.cap.js'
import type { retentionSourceCapability } from './retention-source.cap.js'
import type { runningStateCapability } from './running-state.cap.js'
import type { sceneMonitorCapability } from './scene-monitor.cap.js'
import type { schedulersCapability } from './schedulers.cap.js'
import type { scriptRunnerCapability } from './script-runner.cap.js'
import type { serverManagementCapability } from './server-management.cap.js'
import type { serviceSourceCapability } from './service-source.cap.js'
import type { servicesCapability } from './services.cap.js'
import type { settingsStoreCapability } from './settings-store.cap.js'
import type { sharingCapability } from './sharing.cap.js'
import type { sirenCapability } from './siren.cap.js'
import type { siteModesCapability } from './site-modes.cap.js'
import type { smokeCapability } from './smoke.cap.js'
import type { smtpProviderCapability } from './smtp-provider.cap.js'
import type { snapshotCapability } from './snapshot.cap.js'
import type { ssoBridgeCapability } from './sso-bridge.cap.js'
import type { storageCapability } from './storage.cap.js'
import type { storageAdminCapability } from './storage-admin.cap.js'
import type { storageEvictableCapability } from './storage-evictable.cap.js'
import type { storageMigrationCapability } from './storage-migration.cap.js'
import type { storageOccupancyCapability } from './storage-occupancy.cap.js'
import type { storageProviderCapability } from './storage-provider.cap.js'
import type { streamBrokerCapability } from './stream-broker.cap.js'
import type { streamCatalogCapability } from './stream-catalog.cap.js'
import type { streamParamsCapability } from './stream-params.cap.js'
import type { streamSignalsCapability } from './stream-signals.cap.js'
import type { switchCapability } from './switch.cap.js'
import type { systemCapability } from './system.cap.js'
import type { tagsCapability } from './tags.cap.js'
import type { tamperCapability } from './tamper.cap.js'
import type { temperatureSensorCapability } from './temperature-sensor.cap.js'
import type { templateCapability } from './template.cap.js'
import type { terminalSessionCapability } from './terminal-session.cap.js'
import type { timedRunCapability } from './timed-run.cap.js'
import type { toastCapability } from './toast.cap.js'
import type { trainingCapability } from './training.cap.js'
import type { trainingProviderCapability } from './training-provider.cap.js'
import type { turnProviderCapability } from './turn-provider.cap.js'
import type { updateCapability } from './update.cap.js'
import type { userManagementCapability } from './user-management.cap.js'
import type { userPasskeysCapability } from './user-passkeys.cap.js'
import type { vacuumControlCapability } from './vacuum-control.cap.js'
import type { valveCapability } from './valve.cap.js'
import type { vectorStoreCapability } from './vector-store.cap.js'
import type { vehicleCapability } from './vehicle.cap.js'
import type { vibrationCapability } from './vibration.cap.js'
import type { videoclipsCapability } from './videoclips.cap.js'
import type { viewerUiCapability } from './viewer-ui.cap.js'
import type { waterHeaterCapability } from './water-heater.cap.js'
import type { weatherCapability } from './weather.cap.js'
import type { weatherForecastCapability } from './weather-forecast.cap.js'
import type { weatherForecastAdminCapability } from './weather-forecast-admin.cap.js'
import type { weatherForecastSourceCapability } from './weather-forecast-source.cap.js'
import type { weatherStationCapability } from './weather-station.cap.js'
import type { webrtcSessionCapability } from './webrtc-session.cap.js'
import type { workloadCapability } from './workload.cap.js'
import type { zoneAnalyticsCapability } from './zone-analytics.cap.js'
import type { zoneRulesCapability } from './zone-rules.cap.js'
import type { zonesCapability } from './zones.cap.js'

type AnyCapability =
  | typeof streamSignalsCapability
  | typeof addonSettingsCapability
  | typeof alertsCapability
  | typeof storageCapability
  | typeof storageMigrationCapability
  | typeof storageProviderCapability
  | typeof storageEvictableCapability
  | typeof storageOccupancyCapability
  | typeof filesystemBrowseCapability
  | typeof backupCapability
  | typeof terminalSessionCapability
  | typeof settingsStoreCapability
  | typeof dataStoreProviderCapability
  | typeof databaseSnapshotCapability
  | typeof migrationsCapability
  | typeof storageAdminCapability
  | typeof recordsCapability
  | typeof recordEntriesCapability
  | typeof deviceHistoryCapability
  | typeof deviceRunsCapability
  | typeof deviceTransitionsCapability
  | typeof timedRunCapability
  | typeof doorbellCallCapability
  | typeof doNotDisturbCapability
  | typeof keychainCapability
  | typeof keychainAdminCapability
  | typeof deviceCredentialsCapability
  | typeof nodeCertificatesCapability
  | typeof logChannelsCapability
  | typeof logDestinationCapability
  | typeof loadContributionCapability
  | typeof failureContributionCapability
  | typeof deviceRemovalHookCapability
  | typeof nodeRemovalHookCapability
  | typeof adminUiCapability
  | typeof viewerUiCapability
  | typeof ssoBridgeCapability
  | typeof liveViewLinkCapability
  | typeof cameraControlsCapability
  | typeof deviceTilesCapability
  | typeof nodeStreamsCapability
  | typeof userPasskeysCapability
  | typeof smtpProviderCapability
  | typeof mqttBrokerCapability
  | typeof brokerCapability
  | typeof deviceAdoptionCapability
  | typeof deviceAdminLinkCapability
  | typeof deviceExportCapability
  | typeof addonPagesCapability
  | typeof addonPagesSourceCapability
  | typeof appRulesCapability
  | typeof serviceSourceCapability
  | typeof servicesCapability
  | typeof appSourceCapability
  | typeof appsCapability
  | typeof jobSourceCapability
  | typeof jobsCapability
  | typeof addonWidgetsCapability
  | typeof addonWidgetsSourceCapability
  | typeof customModelRegistryCapability
  | typeof modelDistributorCapability
  | typeof modelConvertCapability
  | typeof addonRoutesCapability
  | typeof streamBrokerCapability
  | typeof decoderCapability
  | typeof webrtcSessionCapability
  | typeof cameraStreamsCapability
  | typeof calendarSourceCapability
  | typeof retentionSourceCapability
  | typeof addressRoleSourceCapability
  | typeof calendarsCapability
  | typeof calendarsEditCapability
  | typeof calendarsReadCapability
  | typeof weatherForecastSourceCapability
  | typeof weatherForecastCapability
  | typeof weatherForecastAdminCapability
  | typeof aiAssistCapability
  | typeof homeReadCapability
  | typeof homeChangeCapability
  | typeof mediaLibraryCapability
  | typeof mediaCastCapability
  | typeof mediaLinkSaveCapability
  | typeof mediaYoutubeCapability
  | typeof mediaTranscodeCapability
  | typeof motionDetectionCapability
  | typeof pipelineExecutorCapability
  | typeof detectionPipelineCapability
  | typeof cameraPipelineConfigCapability
  | typeof pipelineRunnerCapability
  | typeof pipelineOrchestratorCapability
  | typeof audioAnalyzerCapability
  | typeof audioAnalysisCapability
  | typeof audioCodecCapability
  | typeof embeddingEncoderCapability
  | typeof vectorStoreCapability
  | typeof deviceProviderCapability
  | typeof deviceManagerCapability
  | typeof deviceStateCapability
  | typeof authProviderCapability
  | typeof loginMethodCapability
  | typeof netFilesCapability
  | typeof netHostsCapability
  | typeof netReachCapability
  | typeof networkAccessCapability
  | typeof boardKeySourceCapability
  | typeof turnProviderCapability
  | typeof snapshotCapability
  | typeof llmCapability
  | typeof aiEngineRuntimeCapability
  | typeof aiEnginesCapability
  | typeof egressRoutesCapability
  | typeof notificationOutputCapability
  | typeof composerCapability
  | typeof automationHostCapability
  | typeof coreBlocksCapability
  | typeof notificationRulesCapability
  | typeof pipelineAnalyticsCapability
  | typeof metricsProviderCapability
  | typeof ptzCapability
  | typeof ptzAutotrackCapability
  | typeof navigationCapability
  | typeof consumablesCapability
  | typeof locationCapability
  | typeof vehicleCapability
  | typeof runningStateCapability
  | typeof rebootCapability
  | typeof lowPowerSleepCapability
  | typeof resyncCapability
  | typeof deviceStateRefreshCapability
  | typeof brightnessCapability
  | typeof colorCapability
  | typeof climateControlCapability
  | typeof coverCapability
  | typeof valveCapability
  | typeof humidifierCapability
  | typeof waterHeaterCapability
  | typeof weatherCapability
  | typeof weatherStationCapability
  | typeof imageCapability
  | typeof lockControlCapability
  | typeof lockCredentialsCapability
  | typeof lockGuestAccessCapability
  | typeof artifactsCapability
  | typeof notificationGroupsCapability
  | typeof notificationSendCapability
  | typeof calendarDigestAdoptionCapability
  | typeof notificationAnswersCapability
  | typeof notificationAudienceCapability
  | typeof notificationSourceCapability
  | typeof powerSourceCapability
  | typeof vacuumControlCapability
  | typeof petFeederCapability
  | typeof petFountainCapability
  | typeof pumpCycleCapability
  | typeof lawnMowerControlCapability
  | typeof fanControlCapability
  | typeof controlCapability
  | typeof notifierCapability
  | typeof mediaPlayerCapability
  | typeof meterCapability
  | typeof alarmPanelCapability
  | typeof presenceCapability
  | typeof scriptRunnerCapability
  | typeof actionSourceCapability
  | typeof aiActionsCapability
  | typeof actionsCapability
  | typeof pickableEntitiesCapability
  | typeof schedulersCapability
  | typeof daylightPhaseCapability
  | typeof siteModesCapability
  | typeof automationControlCapability
  | typeof motionTriggerCapability
  | typeof sirenCapability
  | typeof zonesCapability
  | typeof zoneRulesCapability
  | typeof trainingCapability
  | typeof trainingProviderCapability
  | typeof zoneAnalyticsCapability
  | typeof audioMetricsCapability
  | typeof motionCapability
  | typeof contactCapability
  | typeof floodCapability
  | typeof smokeCapability
  | typeof carbonMonoxideCapability
  | typeof gasCapability
  | typeof groupActiveCapability
  | typeof groupCommandsCapability
  | typeof groupStatusCapability
  | typeof tamperCapability
  | typeof vibrationCapability
  | typeof connectivityCapability
  | typeof binaryCapability
  | typeof temperatureSensorCapability
  | typeof heatingValveCapability
  | typeof heatPumpStatusCapability
  | typeof energySystemCapability
  | typeof workloadCapability
  | typeof heatPumpControlCapability
  | typeof humiditySensorCapability
  | typeof ambientLightSensorCapability
  | typeof pressureSensorCapability
  | typeof powerMeterCapability
  | typeof airQualitySensorCapability
  | typeof numericSensorCapability
  | typeof enumSensorCapability
  | typeof recordingCapability
  | typeof recordingArchiveCapability
  | typeof recordingExportCapability
  | typeof recordingSignalCapability
  | typeof deviceOpsCapability
  | typeof displayPaletteCapability
  | typeof permissionsCapability
  | typeof platformProbeCapability
  | typeof localNetworkCapability
  | typeof meshNetworkCapability
  | typeof placesCapability
  | typeof geocoderCapability
  | typeof mapProviderCapability
  | typeof dashboardsCapability
  | typeof sharingCapability
  | typeof auditCapability
  | typeof auditSourceCapability
  | typeof personalDeviceAppCapability
  | typeof personalDeviceSelfCapability
  | typeof notificationOwnHistoryCapability
  | typeof userManagementCapability
  | typeof systemCapability
  | typeof networkQualityCapability
  | typeof toastCapability
  | typeof nodesCapability
  | typeof serverManagementCapability
  | typeof clusterUpdateCapability
  | typeof integrationsCapability
  | typeof integrationInstancesCapability
  | typeof addonsCapability
  | typeof oauthIntegrationCapability
  | typeof streamParamsCapability
  | typeof streamCatalogCapability
  | typeof motionZonesCapability
  | typeof cameraGridLayoutCapability
  | typeof sceneMonitorCapability
  | typeof privacyMaskCapability
  | typeof dayNightCapability
  | typeof recordingOnboardCapability
  | typeof imageSettingsCapability
  | typeof osdCapability
  | typeof osdManagerCapability
  | typeof accessoriesCapability
  | typeof batteryCapability
  | typeof errorCapability
  | typeof networkLinkCapability
  | typeof buttonCapability
  | typeof irTransmitterCapability
  | typeof remoteCapability
  | typeof mediaPlayerCommandsCapability
  | typeof heroLayoutCapability
  | typeof fanPresetsCapability
  | typeof climateWindowCapability
  | typeof templateCapability
  | typeof tagsCapability
  | typeof remoteLayoutComponentsCapability
  | typeof irLibraryCapability
  | typeof cameraCredentialsCapability
  | typeof deviceStatusCapability
  | typeof doorbellCapability
  | typeof eventEmitterCapability
  | typeof faceGalleryCapability
  | typeof featureProbeCapability
  | typeof intercomCapability
  | typeof nativeObjectDetectionCapability
  | typeof plateGalleryCapability
  | typeof switchCapability
  | typeof updateCapability
  | typeof videoclipsCapability
  | typeof deviceExtensionCapability
  | typeof dishwasherCapability

export type CapabilityName = AnyCapability['name']

export type ITypedReadinessRegistry = IReadinessRegistry<CapabilityName>

export { callerMayView, searchableDevices } from './caller-reach.js'
export {
  type IntegrationTestConnectionResult,
  type IntegrationTestConnectionStatus,
  TestConnectionResultSchema,
  TestConnectionStatusEnum,
} from './schemas/test-connection-result.js'
