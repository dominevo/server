/**
 * The event-category catalogue: what an operator-facing surface (a picker, the
 * Logs → Events section, the automation `device-event` row) needs to know about
 * each {@link EventCategory}.
 *
 * `EVENT_CATEGORY_CATALOG` is a `Record<EventCategory, …>`, so it is TOTAL over
 * the enum: a category without an entry here does not compile. That is the
 * whole point — a new category cannot ship unlabelled, ungrouped and unclassified
 * as noise. The kernel's ring-buffer deny list is derived from `noise`, so the
 * broker's "do not retain" set cannot drift from the catalogue.
 *
 * Descriptions are not catalogued yet; a label is the shortest thing a picker
 * can show next to the raw id.
 */
import type { Phrase } from '../i18n/phrase.js'
import { EventCategory, isOwnerOnlyEventCategory } from './event-category.js'

export type EventCategoryGroup =
  | 'system'
  | 'addons'
  | 'devices'
  | 'integrations'
  | 'recording'
  | 'storage'
  | 'detection'
  | 'pipeline'
  | 'enrichment'
  | 'streams'
  | 'network'
  | 'agents'
  | 'notifications'
  | 'backup'
  | 'metrics'

/** Display order of the groups in a picker. */
export const EVENT_CATEGORY_GROUPS: readonly EventCategoryGroup[] = [
  'devices',
  'detection',
  'recording',
  'storage',
  'streams',
  'pipeline',
  'enrichment',
  'notifications',
  'integrations',
  'addons',
  'agents',
  'network',
  'backup',
  'system',
  'metrics',
]

/** The label is a catalog phrase, `vocab:eventCategory.<category id>`; read it through `vocabTextFor`. */
export type EventCategoryLabel = Phrase

export interface EventCategoryEntry {
  readonly group: EventCategoryGroup
  readonly label: EventCategoryLabel
  /** High-frequency telemetry: hidden from live views by default and never retained in the event ring. */
  readonly noise: boolean
  /** Superseded by another category; still emitted or kept as an alias, never offered for new use. */
  readonly deprecated: boolean
}

interface EntryFlags {
  readonly noise?: true
  readonly deprecated?: true
}

function e(
  id: EventCategory,
  group: EventCategoryGroup,
  en: string,
  flags: EntryFlags = {},
): EventCategoryEntry {
  return {
    group,
    label: { key: `vocab:eventCategory.${id}`, en },
    noise: flags.noise === true,
    deprecated: flags.deprecated === true,
  }
}

const N: EntryFlags = { noise: true }

export const EVENT_CATEGORY_CATALOG: Readonly<Record<EventCategory, EventCategoryEntry>> = {
  [EventCategory.SystemBoot]: e(EventCategory.SystemBoot, 'system', 'System booted'),
  [EventCategory.SystemAddonsReady]: e(EventCategory.SystemAddonsReady, 'system', 'Addons ready'),
  [EventCategory.SystemRestarting]: e(
    EventCategory.SystemRestarting,
    'system',
    'System restarting',
  ),
  [EventCategory.SystemRestartCompleted]: e(
    EventCategory.SystemRestartCompleted,
    'system',
    'Restart completed',
  ),
  [EventCategory.SystemTlsCertChanged]: e(
    EventCategory.SystemTlsCertChanged,
    'system',
    'TLS certificate changed',
  ),
  [EventCategory.UpdateAvailable]: e(EventCategory.UpdateAvailable, 'system', 'Update available'),
  [EventCategory.UpdateSnapshot]: e(
    EventCategory.UpdateSnapshot,
    'system',
    'Updates of a node checked',
  ),
  [EventCategory.SystemReadyState]: e(
    EventCategory.SystemReadyState,
    'system',
    'Readiness changed',
  ),
  [EventCategory.AddonStarted]: e(EventCategory.AddonStarted, 'addons', 'Addon started'),
  [EventCategory.AddonStopped]: e(EventCategory.AddonStopped, 'addons', 'Addon stopped'),
  [EventCategory.AddonRestarted]: e(EventCategory.AddonRestarted, 'addons', 'Addon restarted'),
  [EventCategory.AddonUpdated]: e(EventCategory.AddonUpdated, 'addons', 'Addon updated'),
  [EventCategory.AddonInstalled]: e(EventCategory.AddonInstalled, 'addons', 'Addon installed'),
  [EventCategory.AddonUninstalled]: e(
    EventCategory.AddonUninstalled,
    'addons',
    'Addon uninstalled',
  ),
  [EventCategory.AddonCrashed]: e(EventCategory.AddonCrashed, 'addons', 'Addon crashed'),
  [EventCategory.AddonRunnerFailed]: e(
    EventCategory.AddonRunnerFailed,
    'addons',
    'Runner failed for good',
  ),
  [EventCategory.AddonRunnerRefused]: e(
    EventCategory.AddonRunnerRefused,
    'addons',
    'Runner refused',
  ),
  [EventCategory.ProcessStateChanged]: e(
    EventCategory.ProcessStateChanged,
    'addons',
    'Process state changed',
  ),
  [EventCategory.SystemRunnerCheck]: e(EventCategory.SystemRunnerCheck, 'system', 'Runner check'),
  [EventCategory.AlertEpisode]: e(EventCategory.AlertEpisode, 'system', 'Alert episode'),
  [EventCategory.AddonError]: e(EventCategory.AddonError, 'addons', 'Addon error'),
  [EventCategory.AddonEvent]: e(EventCategory.AddonEvent, 'addons', 'Addon event'),
  [EventCategory.AddonPageReady]: e(EventCategory.AddonPageReady, 'addons', 'Addon page ready'),
  [EventCategory.AddonWidgetReady]: e(
    EventCategory.AddonWidgetReady,
    'addons',
    'Addon widget ready',
  ),
  [EventCategory.AddonLoadFailed]: e(
    EventCategory.AddonLoadFailed,
    'addons',
    'Addon failed to load',
  ),
  [EventCategory.KeychainChanged]: e(EventCategory.KeychainChanged, 'system', 'Keychain changed'),
  [EventCategory.AddonLoadRecovered]: e(
    EventCategory.AddonLoadRecovered,
    'addons',
    'Addon load recovered',
  ),
  [EventCategory.AddonUnsupportedVersion]: e(
    EventCategory.AddonUnsupportedVersion,
    'addons',
    'Addon version unsupported',
  ),
  [EventCategory.AddonUnsupportedResolved]: e(
    EventCategory.AddonUnsupportedResolved,
    'addons',
    'Unsupported addon resolved',
  ),
  [EventCategory.AddonRetryScheduled]: e(
    EventCategory.AddonRetryScheduled,
    'addons',
    'Addon retry scheduled',
  ),
  [EventCategory.SystemLivenessFailed]: e(
    EventCategory.SystemLivenessFailed,
    'system',
    'Liveness check failed',
  ),
  [EventCategory.SystemLivenessRecovered]: e(
    EventCategory.SystemLivenessRecovered,
    'system',
    'Liveness recovered',
  ),
  [EventCategory.AddonRetryAttempting]: e(
    EventCategory.AddonRetryAttempting,
    'addons',
    'Addon retry running',
  ),
  [EventCategory.DeviceRegistered]: e(
    EventCategory.DeviceRegistered,
    'devices',
    'Device registered',
  ),
  [EventCategory.DeviceUnregistered]: e(
    EventCategory.DeviceUnregistered,
    'devices',
    'Device removed',
  ),
  [EventCategory.DeviceEnabled]: e(EventCategory.DeviceEnabled, 'devices', 'Device enabled'),
  [EventCategory.DeviceDisabled]: e(EventCategory.DeviceDisabled, 'devices', 'Device disabled'),
  [EventCategory.DeviceSettingsUpdated]: e(
    EventCategory.DeviceSettingsUpdated,
    'devices',
    'Device settings updated',
  ),
  [EventCategory.DeviceBindingsChanged]: e(
    EventCategory.DeviceBindingsChanged,
    'devices',
    'Device bindings changed',
  ),
  [EventCategory.DeviceMetaChanged]: e(
    EventCategory.DeviceMetaChanged,
    'devices',
    'Device details changed',
  ),
  [EventCategory.DeviceSourceInfoChanged]: e(
    EventCategory.DeviceSourceInfoChanged,
    'devices',
    'Device source info changed',
  ),
  [EventCategory.DeviceStreamsRegistered]: e(
    EventCategory.DeviceStreamsRegistered,
    'streams',
    'Device streams registered',
  ),
  [EventCategory.DeviceProvisioned]: e(
    EventCategory.DeviceProvisioned,
    'devices',
    'Device provisioned',
  ),
  [EventCategory.DeviceReady]: e(EventCategory.DeviceReady, 'devices', 'Device ready'),
  [EventCategory.IdentityLinkCreated]: e(
    EventCategory.IdentityLinkCreated,
    'integrations',
    'Identity linked',
  ),
  [EventCategory.IdentityLinkLost]: e(
    EventCategory.IdentityLinkLost,
    'integrations',
    'Identity link lost',
  ),
  [EventCategory.IntegrationEnabled]: e(
    EventCategory.IntegrationEnabled,
    'integrations',
    'Integration enabled',
  ),
  [EventCategory.IntegrationDisabled]: e(
    EventCategory.IntegrationDisabled,
    'integrations',
    'Integration disabled',
  ),
  [EventCategory.IntegrationDeleted]: e(
    EventCategory.IntegrationDeleted,
    'integrations',
    'Integration deleted',
  ),
  [EventCategory.IntegrationInstancesChanged]: e(
    EventCategory.IntegrationInstancesChanged,
    'integrations',
    'Integration instances changed',
  ),
  [EventCategory.BrokerStatusChanged]: e(
    EventCategory.BrokerStatusChanged,
    'integrations',
    'Broker status changed',
  ),
  [EventCategory.BrokerMessage]: e(
    EventCategory.BrokerMessage,
    'integrations',
    'Broker message',
    N,
  ),
  [EventCategory.ProviderStarted]: e(
    EventCategory.ProviderStarted,
    'integrations',
    'Provider started',
  ),
  [EventCategory.ProviderStopped]: e(
    EventCategory.ProviderStopped,
    'integrations',
    'Provider stopped',
  ),
  [EventCategory.ProcessCrashed]: e(EventCategory.ProcessCrashed, 'addons', 'Process crashed'),
  [EventCategory.ProcessRestartScheduled]: e(
    EventCategory.ProcessRestartScheduled,
    'addons',
    'Process restart scheduled',
  ),
  [EventCategory.ProcessRestarted]: e(
    EventCategory.ProcessRestarted,
    'addons',
    'Process restarted',
  ),
  [EventCategory.StorageLocationsChanged]: e(
    EventCategory.StorageLocationsChanged,
    'storage',
    'Storage locations changed',
  ),
  [EventCategory.RecordingStarted]: e(
    EventCategory.RecordingStarted,
    'recording',
    'Recording started',
  ),
  [EventCategory.RecordingStopped]: e(
    EventCategory.RecordingStopped,
    'recording',
    'Recording stopped',
  ),
  [EventCategory.RecordingError]: e(EventCategory.RecordingError, 'recording', 'Recording error'),
  [EventCategory.RecordingHealthDegraded]: e(
    EventCategory.RecordingHealthDegraded,
    'recording',
    'Recording degraded',
  ),
  [EventCategory.RecordingHealthStalled]: e(
    EventCategory.RecordingHealthStalled,
    'recording',
    'Recording stalled',
  ),
  [EventCategory.RecordingHealthOk]: e(
    EventCategory.RecordingHealthOk,
    'recording',
    'Recording healthy',
  ),
  [EventCategory.RecordingStorageCritical]: e(
    EventCategory.RecordingStorageCritical,
    'recording',
    'Recording storage critical',
  ),
  [EventCategory.StorageLocationLow]: e(
    EventCategory.StorageLocationLow,
    'storage',
    'Storage location low',
  ),
  [EventCategory.StorageLocationCritical]: e(
    EventCategory.StorageLocationCritical,
    'storage',
    'Storage location critical',
  ),
  [EventCategory.StorageLocationOk]: e(
    EventCategory.StorageLocationOk,
    'storage',
    'Storage location recovered',
  ),
  [EventCategory.StorageDrainProgress]: e(
    EventCategory.StorageDrainProgress,
    'storage',
    'Drain progress',
  ),
  [EventCategory.StorageDrainComplete]: e(
    EventCategory.StorageDrainComplete,
    'storage',
    'Drain complete',
  ),
  [EventCategory.RecordingSegmentWritten]: e(
    EventCategory.RecordingSegmentWritten,
    'recording',
    'Segment written',
  ),
  [EventCategory.RecordingPolicyFallback]: e(
    EventCategory.RecordingPolicyFallback,
    'recording',
    'Recording policy fallback',
  ),
  [EventCategory.RecordingRetentionCompleted]: e(
    EventCategory.RecordingRetentionCompleted,
    'recording',
    'Retention completed',
  ),
  [EventCategory.RecordingExportProgress]: e(
    EventCategory.RecordingExportProgress,
    'recording',
    'Export progress',
  ),
  [EventCategory.RecordingExportCompleted]: e(
    EventCategory.RecordingExportCompleted,
    'recording',
    'Export completed',
  ),
  [EventCategory.RecordingExportFailed]: e(
    EventCategory.RecordingExportFailed,
    'recording',
    'Export failed',
  ),
  [EventCategory.DetectionEvent]: e(EventCategory.DetectionEvent, 'detection', 'Detection'),
  [EventCategory.SessionTrackNew]: e(
    EventCategory.SessionTrackNew,
    'detection',
    'Session track started',
  ),
  [EventCategory.SessionTrackExpired]: e(
    EventCategory.SessionTrackExpired,
    'detection',
    'Session track expired',
  ),
  [EventCategory.BenchmarkProgress]: e(
    EventCategory.BenchmarkProgress,
    'metrics',
    'Benchmark progress',
    N,
  ),
  [EventCategory.PlatformProbePhase]: e(
    EventCategory.PlatformProbePhase,
    'metrics',
    'Platform probe phase',
    N,
  ),
  [EventCategory.PipelineProgress]: e(
    EventCategory.PipelineProgress,
    'pipeline',
    'Pipeline progress',
    N,
  ),
  [EventCategory.PipelineTrace]: e(EventCategory.PipelineTrace, 'pipeline', 'Pipeline trace', N),
  [EventCategory.PipelineInferenceResult]: e(
    EventCategory.PipelineInferenceResult,
    'pipeline',
    'Inference result',
    N,
  ),
  [EventCategory.PipelineCameraAssigned]: e(
    EventCategory.PipelineCameraAssigned,
    'pipeline',
    'Camera assigned to pipeline',
  ),
  [EventCategory.PipelineCameraUnassigned]: e(
    EventCategory.PipelineCameraUnassigned,
    'pipeline',
    'Camera unassigned from pipeline',
  ),
  [EventCategory.PipelineNodeInferenceUnavailable]: e(
    EventCategory.PipelineNodeInferenceUnavailable,
    'pipeline',
    'Node inference unavailable',
  ),
  [EventCategory.PipelineNodeDecodeFailed]: e(
    EventCategory.PipelineNodeDecodeFailed,
    'pipeline',
    'Node video decode failed',
  ),
  [EventCategory.PipelineDetectionBlind]: e(
    EventCategory.PipelineDetectionBlind,
    'pipeline',
    'Detection blind',
  ),
  [EventCategory.PipelineMotionNoisy]: e(
    EventCategory.PipelineMotionNoisy,
    'pipeline',
    'Motion too noisy',
  ),
  [EventCategory.PipelineMotionCalm]: e(
    EventCategory.PipelineMotionCalm,
    'pipeline',
    'Motion calm again',
  ),
  [EventCategory.PipelinePackageLlmSilent]: e(
    EventCategory.PipelinePackageLlmSilent,
    'pipeline',
    'Package check silent',
  ),
  [EventCategory.PipelinePackageLlmAnswered]: e(
    EventCategory.PipelinePackageLlmAnswered,
    'pipeline',
    'Package check answered',
  ),
  [EventCategory.PipelineCameraUpdated]: e(
    EventCategory.PipelineCameraUpdated,
    'pipeline',
    'Pipeline camera updated',
  ),
  [EventCategory.PipelineIngestOwnerChanged]: e(
    EventCategory.PipelineIngestOwnerChanged,
    'pipeline',
    'Ingest owner changed',
  ),
  [EventCategory.PipelineRunnerLoadSnapshot]: e(
    EventCategory.PipelineRunnerLoadSnapshot,
    'metrics',
    'Runner load snapshot',
    N,
  ),
  [EventCategory.PipelineCameraMetricsSnapshot]: e(
    EventCategory.PipelineCameraMetricsSnapshot,
    'metrics',
    'Camera metrics snapshot',
    N,
  ),
  [EventCategory.StreamBrokerMetricsSnapshot]: e(
    EventCategory.StreamBrokerMetricsSnapshot,
    'metrics',
    'Stream broker metrics',
    N,
  ),
  [EventCategory.StreamBrokerOnCamStreamDemand]: e(
    EventCategory.StreamBrokerOnCamStreamDemand,
    'streams',
    'Stream requested',
  ),
  [EventCategory.StreamBrokerOnCamStreamIdle]: e(
    EventCategory.StreamBrokerOnCamStreamIdle,
    'streams',
    'Stream idle',
  ),
  [EventCategory.StreamBrokerOnRequestStreamSourceRefresh]: e(
    EventCategory.StreamBrokerOnRequestStreamSourceRefresh,
    'streams',
    'Stream source refresh requested',
  ),
  [EventCategory.StreamBrokerOnSourceRestart]: e(
    EventCategory.StreamBrokerOnSourceRestart,
    'streams',
    'Stream source restarted',
  ),
  [EventCategory.StreamParamsChanged]: e(
    EventCategory.StreamParamsChanged,
    'streams',
    'Stream parameters changed',
  ),
  [EventCategory.DeviceStateChanged]: e(
    EventCategory.DeviceStateChanged,
    'devices',
    'Device state changed',
  ),
  [EventCategory.DaylightPhaseChanged]: e(
    EventCategory.DaylightPhaseChanged,
    'system',
    'Day or night began',
  ),
  [EventCategory.SiteModesChanged]: e(
    EventCategory.SiteModesChanged,
    'system',
    'Season or holiday changed',
  ),
  [EventCategory.MediaOfflineCopyChanged]: e(
    EventCategory.MediaOfflineCopyChanged,
    'system',
    'Offline copy of a film changed',
    { noise: true },
  ),
  [EventCategory.ServiceChanged]: e(EventCategory.ServiceChanged, 'system', 'Service data changed'),
  [EventCategory.AutomationRunRequested]: e(
    EventCategory.AutomationRunRequested,
    'system',
    'Automation run requested',
  ),
  [EventCategory.DeviceCommandSettled]: e(
    EventCategory.DeviceCommandSettled,
    'devices',
    'Device command settled',
  ),
  [EventCategory.ClimateWindowOpenWhileRunning]: e(
    EventCategory.ClimateWindowOpenWhileRunning,
    'devices',
    'Window open while the climate runs',
  ),
  [EventCategory.DeviceNativeShadowChanged]: e(
    EventCategory.DeviceNativeShadowChanged,
    'devices',
    'Device native state changed',
  ),
  [EventCategory.ZoneAnalyticsOccupancyChanged]: e(
    EventCategory.ZoneAnalyticsOccupancyChanged,
    'detection',
    'Zone occupancy changed',
  ),
  [EventCategory.BatteryOnStatusChanged]: e(
    EventCategory.BatteryOnStatusChanged,
    'devices',
    'Battery status changed',
  ),
  [EventCategory.NetworkLinkOnStatusChanged]: e(
    EventCategory.NetworkLinkOnStatusChanged,
    'devices',
    'Network link status changed',
  ),
  [EventCategory.BatteryOnWakeStarted]: e(
    EventCategory.BatteryOnWakeStarted,
    'devices',
    'Battery device woke up',
  ),
  [EventCategory.DoorbellOnPressed]: e(
    EventCategory.DoorbellOnPressed,
    'devices',
    'Doorbell pressed',
  ),
  [EventCategory.RunningStarted]: e(EventCategory.RunningStarted, 'devices', 'Run started'),
  [EventCategory.RunningFinished]: e(EventCategory.RunningFinished, 'devices', 'Run finished'),
  [EventCategory.WorkloadStarted]: e(EventCategory.WorkloadStarted, 'devices', 'Workload started'),
  [EventCategory.WorkloadStopped]: e(EventCategory.WorkloadStopped, 'devices', 'Workload stopped'),
  [EventCategory.WorkloadCrashed]: e(EventCategory.WorkloadCrashed, 'devices', 'Workload crashed'),
  [EventCategory.WorkloadRecovered]: e(
    EventCategory.WorkloadRecovered,
    'devices',
    'Workload recovered',
  ),
  [EventCategory.DeviceRunOpened]: e(EventCategory.DeviceRunOpened, 'devices', 'Device run opened'),
  [EventCategory.DeviceRunClosed]: e(EventCategory.DeviceRunClosed, 'devices', 'Device run closed'),
  [EventCategory.EventEmitted]: e(EventCategory.EventEmitted, 'devices', 'Device event'),
  [EventCategory.PipelineEngineMetricsSnapshot]: e(
    EventCategory.PipelineEngineMetricsSnapshot,
    'metrics',
    'Engine metrics snapshot',
    N,
  ),
  [EventCategory.PipelineEngineProvisioning]: e(
    EventCategory.PipelineEngineProvisioning,
    'pipeline',
    'Engine provisioning',
  ),
  [EventCategory.ClusterTopologySnapshot]: e(
    EventCategory.ClusterTopologySnapshot,
    'metrics',
    'Cluster topology snapshot',
    N,
  ),
  [EventCategory.MetricsNodeResourcesSnapshot]: e(
    EventCategory.MetricsNodeResourcesSnapshot,
    'metrics',
    'Node resources snapshot',
    N,
  ),
  [EventCategory.MetricsNodeProcessesSnapshot]: e(
    EventCategory.MetricsNodeProcessesSnapshot,
    'metrics',
    'Node processes snapshot',
    N,
  ),
  [EventCategory.CapabilityBindingChanged]: e(
    EventCategory.CapabilityBindingChanged,
    'system',
    'Capability binding changed',
    N,
  ),
  [EventCategory.ModelDownloadProgress]: e(
    EventCategory.ModelDownloadProgress,
    'pipeline',
    'Model download progress',
    N,
  ),
  [EventCategory.AgentRegistered]: e(EventCategory.AgentRegistered, 'agents', 'Agent registered'),
  [EventCategory.AgentUnregistered]: e(EventCategory.AgentUnregistered, 'agents', 'Agent removed'),
  [EventCategory.AgentOnline]: e(EventCategory.AgentOnline, 'agents', 'Agent online'),
  [EventCategory.AgentOffline]: e(EventCategory.AgentOffline, 'agents', 'Agent offline'),
  [EventCategory.WorkerOnline]: e(EventCategory.WorkerOnline, 'agents', 'Worker online'),
  [EventCategory.WorkerOffline]: e(EventCategory.WorkerOffline, 'agents', 'Worker offline'),
  [EventCategory.AgentTaskDispatched]: e(
    EventCategory.AgentTaskDispatched,
    'agents',
    'Agent task dispatched',
  ),
  [EventCategory.AgentTaskAssigned]: e(
    EventCategory.AgentTaskAssigned,
    'agents',
    'Agent task assigned',
  ),
  [EventCategory.AgentTrpcConnected]: e(
    EventCategory.AgentTrpcConnected,
    'agents',
    'Agent API connected',
  ),
  [EventCategory.AgentWsConnected]: e(
    EventCategory.AgentWsConnected,
    'agents',
    'Agent socket connected',
  ),
  [EventCategory.AgentWsDisconnected]: e(
    EventCategory.AgentWsDisconnected,
    'agents',
    'Agent socket disconnected',
  ),
  [EventCategory.AgentBackupActivated]: e(
    EventCategory.AgentBackupActivated,
    'agents',
    'Agent backup activated',
  ),
  [EventCategory.OrchestrationSettingsUpdated]: e(
    EventCategory.OrchestrationSettingsUpdated,
    'pipeline',
    'Orchestration settings updated',
  ),
  [EventCategory.MotionAnalysis]: e(
    EventCategory.MotionAnalysis,
    'detection',
    'Motion analysis',
    N,
  ),
  [EventCategory.MotionZonesRaw]: e(
    EventCategory.MotionZonesRaw,
    'detection',
    'Raw motion zones',
    N,
  ),
  [EventCategory.MotionOnMotionChanged]: e(
    EventCategory.MotionOnMotionChanged,
    'detection',
    'Motion changed',
    N,
  ),
  [EventCategory.DetectionResult]: e(
    EventCategory.DetectionResult,
    'detection',
    'Detection result',
    N,
  ),
  [EventCategory.DetectionRaw]: e(EventCategory.DetectionRaw, 'detection', 'Raw detection'),
  [EventCategory.DetectionCameraNative]: e(
    EventCategory.DetectionCameraNative,
    'detection',
    'Camera native detection',
  ),
  [EventCategory.PipelineAudioInferenceResult]: e(
    EventCategory.PipelineAudioInferenceResult,
    'pipeline',
    'Audio inference result',
    N,
  ),
  [EventCategory.DetectionPhaseTransition]: e(
    EventCategory.DetectionPhaseTransition,
    'detection',
    'Detection phase changed',
  ),
  [EventCategory.ProviderMotion]: e(
    EventCategory.ProviderMotion,
    'detection',
    'Camera raw motion',
    N,
  ),
  [EventCategory.ProviderDetection]: e(
    EventCategory.ProviderDetection,
    'detection',
    'Camera onboard detection',
  ),
  [EventCategory.EnrichmentEmbeddingStored]: e(
    EventCategory.EnrichmentEmbeddingStored,
    'enrichment',
    'Embedding stored',
  ),
  [EventCategory.EnrichmentSceneStateChanged]: e(
    EventCategory.EnrichmentSceneStateChanged,
    'enrichment',
    'Scene state changed',
  ),
  [EventCategory.EnrichmentActivitySummary]: e(
    EventCategory.EnrichmentActivitySummary,
    'enrichment',
    'Activity summary',
  ),
  [EventCategory.PipelineAnalyticsTrackLifecycle]: e(
    EventCategory.PipelineAnalyticsTrackLifecycle,
    'detection',
    'Track lifecycle',
  ),
  [EventCategory.PipelineAnalyticsTrackStarted]: e(
    EventCategory.PipelineAnalyticsTrackStarted,
    'detection',
    'Track started',
    {
      noise: true,
      deprecated: true,
    },
  ),
  [EventCategory.PipelineAnalyticsTrackEnded]: e(
    EventCategory.PipelineAnalyticsTrackEnded,
    'detection',
    'Track ended',
    {
      noise: true,
      deprecated: true,
    },
  ),
  [EventCategory.PipelineAnalyticsDetectionEvent]: e(
    EventCategory.PipelineAnalyticsDetectionEvent,
    'detection',
    'Analytics detection',
    N,
  ),
  [EventCategory.PipelineAnalyticsFrameTracked]: e(
    EventCategory.PipelineAnalyticsFrameTracked,
    'detection',
    'Frame tracked',
    N,
  ),
  [EventCategory.PipelineAnalyticsStationaryChanged]: e(
    EventCategory.PipelineAnalyticsStationaryChanged,
    'detection',
    'Stationary object changed',
  ),
  [EventCategory.PipelineAnalyticsAudioHeard]: e(
    EventCategory.PipelineAnalyticsAudioHeard,
    'detection',
    'Audio heard',
  ),
  [EventCategory.PipelineAnalyticsPackageDelivered]: e(
    EventCategory.PipelineAnalyticsPackageDelivered,
    'detection',
    'Package delivered',
  ),
  [EventCategory.PipelineAnalyticsPackagePickedUp]: e(
    EventCategory.PipelineAnalyticsPackagePickedUp,
    'detection',
    'Package picked up',
  ),
  [EventCategory.PipelineAnalyticsFaceGalleryChanged]: e(
    EventCategory.PipelineAnalyticsFaceGalleryChanged,
    'enrichment',
    'Face gallery changed',
  ),
  [EventCategory.PipelineAnalyticsPlateGalleryChanged]: e(
    EventCategory.PipelineAnalyticsPlateGalleryChanged,
    'enrichment',
    'Plate gallery changed',
  ),
  [EventCategory.OsdVirtualChanged]: e(
    EventCategory.OsdVirtualChanged,
    'devices',
    'Virtual OSD changed',
  ),
  [EventCategory.CameraStreamsProfileSlotsChanged]: e(
    EventCategory.CameraStreamsProfileSlotsChanged,
    'streams',
    'Stream profile slots changed',
  ),
  [EventCategory.StreamOnline]: e(EventCategory.StreamOnline, 'streams', 'Stream online'),
  [EventCategory.StreamOffline]: e(EventCategory.StreamOffline, 'streams', 'Stream offline'),
  [EventCategory.NetworkTunnelStarted]: e(
    EventCategory.NetworkTunnelStarted,
    'network',
    'Tunnel started',
  ),
  [EventCategory.NetworkTunnelStopped]: e(
    EventCategory.NetworkTunnelStopped,
    'network',
    'Tunnel stopped',
  ),
  [EventCategory.LocalNetworkChanged]: e(
    EventCategory.LocalNetworkChanged,
    'network',
    'Local network changed',
  ),
  [EventCategory.MeshNetworkChanged]: e(
    EventCategory.MeshNetworkChanged,
    'network',
    'Mesh network changed',
  ),
  [EventCategory.BackupCompleted]: e(EventCategory.BackupCompleted, 'backup', 'Backup completed'),
  [EventCategory.BackupRunCompleted]: e(
    EventCategory.BackupRunCompleted,
    'backup',
    'Backup run completed',
  ),
  [EventCategory.BackupRestored]: e(EventCategory.BackupRestored, 'backup', 'Backup restored'),
  [EventCategory.NotificationDispatched]: e(
    EventCategory.NotificationDispatched,
    'notifications',
    'Notification sent',
  ),
  [EventCategory.NotificationFailed]: e(
    EventCategory.NotificationFailed,
    'notifications',
    'Notification failed',
  ),
  [EventCategory.NotificationRuleBroken]: e(
    EventCategory.NotificationRuleBroken,
    'notifications',
    'Notification rule broken',
  ),
  [EventCategory.NotificationRuleRepaired]: e(
    EventCategory.NotificationRuleRepaired,
    'notifications',
    'Notification rule repaired',
  ),
  [EventCategory.PersonalDevicePushChanged]: e(
    EventCategory.PersonalDevicePushChanged,
    'notifications',
    'Personal device push changed',
  ),
  [EventCategory.MigrationFailed]: e(EventCategory.MigrationFailed, 'system', 'Migration failed'),
  [EventCategory.MigrationApplied]: e(
    EventCategory.MigrationApplied,
    'system',
    'Migration applied',
  ),
  [EventCategory.DashboardsChanged]: e(
    EventCategory.DashboardsChanged,
    'system',
    'Dashboard changed',
  ),
  [EventCategory.JobChanged]: e(EventCategory.JobChanged, 'system', 'Job changed'),
  [EventCategory.DeviceUpdated]: e(EventCategory.DeviceUpdated, 'devices', 'Device updated'),
  [EventCategory.DeviceOnline]: e(EventCategory.DeviceOnline, 'devices', 'Device online'),
  [EventCategory.DeviceOffline]: e(EventCategory.DeviceOffline, 'devices', 'Device offline'),
  [EventCategory.DeviceAwake]: e(EventCategory.DeviceAwake, 'devices', 'Device awake'),
  [EventCategory.DeviceSleeping]: e(EventCategory.DeviceSleeping, 'devices', 'Device sleeping'),
  [EventCategory.RetentionCleanup]: e(
    EventCategory.RetentionCleanup,
    'storage',
    'Retention cleanup',
  ),
  [EventCategory.AddonsBulkUpdateProgress]: e(
    EventCategory.AddonsBulkUpdateProgress,
    'addons',
    'Bulk update progress',
  ),
  [EventCategory.AddonsJobProgress]: e(
    EventCategory.AddonsJobProgress,
    'addons',
    'Addon job progress',
  ),
  [EventCategory.AddonsJobLog]: e(EventCategory.AddonsJobLog, 'addons', 'Addon job log'),
  [EventCategory.AccessoriesChildVisibilityChanged]: e(
    EventCategory.AccessoriesChildVisibilityChanged,
    'devices',
    'Child visibility changed',
  ),
  [EventCategory.AccessoriesChanged]: e(
    EventCategory.AccessoriesChanged,
    'devices',
    'Accessories changed',
  ),
  [EventCategory.ActionsRunChanged]: e(
    EventCategory.ActionsRunChanged,
    'system',
    'Action run changed',
  ),
  [EventCategory.ModelConvertProgress]: e(
    EventCategory.ModelConvertProgress,
    'pipeline',
    'Model conversion progress',
  ),
  [EventCategory.NetTransferChanged]: e(
    EventCategory.NetTransferChanged,
    'addons',
    'File transfer changed',
    { noise: true },
  ),
}

/** Every distinct category value of the enum. */
export function catalogedEventCategories(): readonly EventCategory[] {
  const all = Object.values(EventCategory).filter(
    (value): value is EventCategory => typeof value === 'string',
  )
  return [...new Set<EventCategory>(all)]
}

/** The raw ids a picker may offer: public (not owner-only), not deprecated. Sorted. */
export function offerableEventCategories(): readonly EventCategory[] {
  return catalogedEventCategories()
    .filter((c) => !isOwnerOnlyEventCategory(c) && !EVENT_CATEGORY_CATALOG[c].deprecated)
    .toSorted()
}

/** Categories marked `noise`: what the ring-buffer deny list and live views consume. Sorted. */
export function noiseEventCategories(): readonly EventCategory[] {
  return catalogedEventCategories()
    .filter((c) => EVENT_CATEGORY_CATALOG[c].noise)
    .toSorted()
}
