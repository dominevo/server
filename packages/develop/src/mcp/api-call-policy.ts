/**
 * The reviewed classification of every catalogue MUTATION, for the public MCP's
 * generic `api_call`. It is a source file on purpose: the live catalogue is a
 * remote document and can add or rename a method, but it can never make one
 * callable. A mutation absent from this table is `unclassified`, and
 * `unclassified` is refused (default deny). `scripts/check-api-catalogue-classified.ts`
 * fails when a catalogue mutation resolves to nothing, and when a `callable`
 * entry matches {@link DESTRUCTIVE_NAME}.
 *
 * Resolution order (first hit wins): exact path (curated / callable / blocked),
 * then a method rule (a router plus a name pattern), then the router default.
 *
 * Classes
 * - `callable`      reversible configuration; runs through the confirm-token gate.
 * - `curated`       a public MCP tool already owns it; the refusal names the tool.
 * - `operator-only` not callable by an assistant (admin UI or CLI).
 * - `blocked`       never callable: physical actuation, credentials, remote
 *                   code, certificates, storage and footage, software lifecycle.
 */

export type ApiCallClass =
  | { readonly kind: 'callable' }
  | { readonly kind: 'curated'; readonly tool: string }
  | { readonly kind: 'operator-only' }
  | { readonly kind: 'blocked'; readonly reason: string }
  | { readonly kind: 'unclassified' }

export const CALLABLE: ApiCallClass = { kind: 'callable' }
const OPERATOR_ONLY: ApiCallClass = { kind: 'operator-only' }

/** A destructive verb at the start of a method name: a second belt over `callable`. */
export const DESTRUCTIVE_NAME =
  /^(delete|remove|purge|wipe|erase|destroy|uninstall|restore|installUpdate|applyServerUpdate|factoryReset|truncate|drop)/

/**
 * A refusal that must say more than "use <tool>": the method has more than one owner, by kind.
 * `createInstance` also creates a notification target and an export instance, and everything
 * else (an account, a broker) is the admin UI's: naming one tool for all of it misled.
 */
export const CURATED_REASONS: ReadonlyMap<string, string> = new Map([
  // These calls stay operator-only as they are; the tool changes the part a person asks for.
  [
    'pipelineOrchestrator.setAgentInferenceDevices',
    'pipelineOrchestrator.setAgentInferenceDevices is operator-only: it replaces the whole device map of a node. Use configure_node_detection to switch inference devices on or off, which previews it and asks for a confirmation.',
  ],
  [
    'pipelineOrchestrator.setAgentCapabilities',
    'pipelineOrchestrator.setAgentCapabilities is operator-only. Use configure_node_detection to switch the detection role of a node, which previews it and asks for a confirmation; the audio and ingest roles are set in the admin UI.',
  ],
  ...(
    [
      ['deviceManager.setWrapperActive', 'binds any wrapper to any device'],
      ['deviceManager.setDisabled', 'switches any device off'],
      ['privacyMask.setMask', 'also draws the zones'],
      ['privacyMask.setAudioEnabled', 'has no preview'],
      ['streamBroker.setDeviceAudioMute', 'has no preview'],
    ] as const
  ).map(([path, why]): [string, string] => [
    path,
    `${path} is operator-only: it ${why}. Use configure_camera_functions to switch a function of a camera on or off, which previews it and asks for a confirmation.`,
  ]),
  [
    'integrationInstances.createInstance',
    'integrationInstances.createInstance has curated tools by kind: configure_create_exporter creates an export instance (Alexa, Google Home, ONVIF, HomeKit) and configure_notification_target_upsert a notification target. Any other instance (an account, a broker, an integration) is created in the admin UI, which also handles its secrets and its sign-in.',
  ],
])

/** Mutations a curated public tool owns: the refusal sends the assistant there. */
export const CURATED_OWNERS: ReadonlyMap<string, string> = new Map([
  ['addons.installPackage', 'configure_addon_install'],
  ['addons.updatePackage', 'configure_addon_update'],
  ['addons.uninstallPackage', 'configure_addon_uninstall'],
  ['addons.custom', 'support_benchmark_run'],
  ['addonSettings.updateScopedSettings', 'configure_remote_access_set'],
  ['alarmPanel.arm', 'configure_alarm_set'],
  ['alarmPanel.disarm', 'configure_alarm_set'],
  ['backup.upsertSchedule', 'configure_backup_schedule_set'],
  ['clusterUpdate.startClusterUpdate', 'ops_update_apply'],
  ['serverManagement.applyServerUpdate', 'ops_update_apply'],
  ['coreBlocks.create', 'configure_automation_save'],
  ['deviceExport.exposeDevice', 'configure_export_set'],
  ['deviceExport.unexposeDevice', 'configure_export_set'],
  ['deviceManager.adoptDevice', 'configure_camera_adopt'],
  ['deviceManager.createDevice', 'configure_camera_add'],
  ['deviceManager.discoverAllProviders', 'configure_camera_scan'],
  ['deviceManager.discoverProvider', 'configure_camera_add'],
  ['deviceManager.probeStreams', 'configure_camera_probe'],
  ['deviceManager.testCreationField', 'configure_camera_probe'],
  ['deviceManager.setDisabled', 'configure_camera_functions'],
  ['deviceManager.setName', 'configure_rename_device'],
  ['deviceManager.setWrapperActive', 'configure_camera_functions'],
  ['deviceManager.adoptionAdoptPicked', 'configure_adopt_devices'],
  ['deviceManager.placeDeviceInArea', 'configure_place_device'],
  ['deviceManager.placeAreaUnder', 'configure_place_area'],
  ['deviceManager.linkDevices', 'configure_link_devices'],
  ['deviceManager.adoptionRefresh', 'configure_refresh_adoption_candidates'],
  ['deviceManager.adoptionRefreshCandidates', 'configure_refresh_adoption_candidates'],
  ['integrations.createExportInstance', 'configure_create_exporter'],
  ['integrationInstances.createInstance', 'configure_notification_target_upsert'],
  ['integrationInstances.updateInstance', 'configure_notification_target_upsert'],
  ['integrationInstances.setInstanceEnabled', 'configure_notification_target_upsert'],
  ['integrationInstances.testInstance', 'configure_setup_location_create'],
  ['localNetwork.addCustomAddress', 'configure_network_set'],
  ['localNetwork.removeCustomAddress', 'configure_network_set'],
  ['localNetwork.setAddressRole', 'configure_network_set'],
  ['nodes.restartAddon', 'support_benchmark_run'],
  ['notificationOutput.testTarget', 'configure_notification_target_test'],
  ['notificationRules.createRule', 'configure_notification_rule_save'],
  ['notificationRules.updateRule', 'configure_notification_rule_save'],
  ['pipelineExecutor.downloadModel', 'support_benchmark_run'],
  ['pipelineExecutor.rearmInferenceDevice', 'support_benchmark_run'],
  ['pipelineOrchestrator.applyAutoTune', 'configure_setup_pipeline'],
  ['pipelineOrchestrator.setAgentCapabilities', 'configure_node_detection'],
  ['pipelineOrchestrator.setAgentInferenceDevices', 'configure_node_detection'],
  ['pipelineOrchestrator.startNodeBenchmark', 'support_node_benchmark_start'],
  ['privacyMask.setAudioEnabled', 'configure_camera_functions'],
  ['privacyMask.setMask', 'configure_camera_functions'],
  ['recordingArchive.setDeviceConfig', 'configure_setup_recording'],
  ['streamBroker.assignProfile', 'configure_setup_streams'],
  ['streamBroker.setDeviceAudioMute', 'configure_camera_functions'],
  ['streamBroker.unassignProfile', 'configure_setup_streams'],
  ['zones.addZone', 'configure_zone_upsert'],
  ['zones.updateZone', 'configure_zone_upsert'],
])

/** Every cap's device-settings patch is applied by the calibrate tool. */
const DEVICE_SETTINGS_PATCH = 'applyDeviceSettingsPatch'
const DEVICE_SETTINGS_OWNER = 'configure_calibrate_apply'

/**
 * The small reviewed set of reversible configuration an assistant may change
 * behind a confirm token. One reason per group.
 */
export const CALLABLE_PATHS: ReadonlySet<string> = new Set([
  // Notification rules: toggling, tagging, muting and snoozing undo with the same call.
  // Alarm profiles and alarm config are left out on purpose (they arm a siren chain).
  'notificationRules.setRuleEnabled',
  'notificationRules.setRuleTags',
  'notificationRules.setDeviceMuted',
  'notificationRules.createSnooze',
  'notificationRules.cancelSnooze',
  // Previews and dry-runs: declared as mutations, they change nothing durable.
  'notificationRules.testRule',
  'notificationRules.previewStateSummary',
  'notificationRules.previewTemplate',
  // Automations: switching one on or off is reversible; trigger and run are not offered.
  'automationControl.enable',
  'automationControl.disable',
  // Organisation metadata: tags, places, device labels. Deleting any is operator-only.
  'tags.ensureTag',
  'tags.updateTag',
  'tags.setStyle',
  'tags.rename',
  'places.upsert',
  'deviceManager.setAlias',
  'deviceManager.setLocation',
  'deviceManager.setTags',
  // UI-only state: the camera grid layout, the read marker of alerts, hidden children.
  'cameraGridLayout.saveLayout',
  'alerts.markRead',
  'alerts.markAllRead',
  'accessories.setChildHidden',
  // Do-not-disturb: one flag, owned by the notification mute authority (D62).
  'doNotDisturb.setEnabled',
])

interface MethodRule {
  readonly router: string
  readonly name: RegExp
  readonly reason: string
}

const REASON_ACTUATION = 'it actuates a physical device, which an assistant must not do'
const REASON_CREDENTIALS = 'it handles credentials, sessions, accounts or permissions'
const REASON_CODE = 'it runs code or a shell on a node'
const REASON_STORAGE = 'it writes, moves or evicts stored data'
const REASON_LIFECYCLE = 'it installs, updates, restarts or rolls back software or the cluster'
const REASON_MESH = 'it changes the mesh membership or a node certificate'
const REASON_POSITION = "it handles a person's or a home's position"
const REASON_VOICE = "it opens, answers or steers a voice call on a person's own device"

/** Blocked by method name inside a router that is otherwise operator-only. */
const BLOCKED_METHOD_RULES: readonly MethodRule[] = [
  {
    router: 'localNetwork',
    name: /certificate|Ca$/i,
    reason: 'it replaces the hub certificate or the local CA',
  },
  {
    router: 'pipelineAnalytics',
    name: /^(clear|prune|wipe|delete|reconcile|relocate|reclaim|startStorage|cancelStorage|pauseFor|resumeFor|refreshStorage)/,
    reason: 'it prunes, clears or moves recorded tracks and events',
  },
  {
    router: 'recordingArchive',
    name: /^(prune|delete|reconcile|relocate|startStorage|cancelStorage|pauseFor|resumeFor|refreshStorage)/,
    reason: 'it prunes, deletes or moves recorded footage',
  },
  {
    router: 'streamBroker',
    name: /^regenerateRtspToken$/,
    reason: 'it mints a stream credential',
  },
  {
    router: 'nodes',
    name: /^executeQuery$/,
    reason: 'it runs an arbitrary query on a node',
  },
  {
    router: 'system',
    name: /^setLoggingSettings$/,
    reason: 'it changes the hub-wide logging',
  },
  {
    router: 'deviceManager',
    name: /^runDeviceAction$/,
    reason: 'it actuates a device without a typed preview',
  },
  { router: 'deviceTiles', name: /^run/, reason: REASON_ACTUATION },
  { router: 'artifacts', name: /^mintLink$/, reason: REASON_CREDENTIALS },
  {
    router: 'personalDeviceApp',
    name: /^(adopt|register|registerPush|updatePush|createWatchPairing|cancelWatchPairing)$/,
    reason: REASON_CREDENTIALS,
  },
  { router: 'personalDeviceApp', name: /^report$/, reason: REASON_POSITION },
  { router: 'personalDeviceApp', name: /Call$/, reason: REASON_VOICE },
]

/** Router-level `blocked`, grouped by why. */
const BLOCKED_ROUTERS: ReadonlyMap<string, string> = new Map([
  ...[
    'lockControl',
    'cover',
    'valve',
    'siren',
    'intercom',
    'switch',
    'climateControl',
    'fanControl',
    'vacuumControl',
    'powerSource',
    'reboot',
    'irTransmitter',
    'ptz',
    'humidifier',
    'waterHeater',
    'dishwasher',
    'heatPumpControl',
    'lawnMowerControl',
    'mediaPlayer',
    'petFeeder',
    'petFountain',
    'pumpCycle',
    'timedRun',
    'navigation',
    'button',
    'brightness',
    'color',
    'remote',
    'mediaPlayerCommands',
    'fanPresets',
    'deviceOps',
    'actionSource',
    'actions',
    'alarmPanel',
    'cameraControls',
    'homeChange',
    'mediaCast',
  ].map((router): [string, string] => [router, REASON_ACTUATION]),
  ...['terminalSession', 'scriptRunner'].map((router): [string, string] => [router, REASON_CODE]),
  ...[
    'settingsStore',
    'keychain',
    'keychainAdmin',
    'userManagement',
    'userPasskeys',
    'permissions',
    'authProvider',
    'sharing',
    'deviceCredentials',
    'liveViewLink',
    'lockCredentials',
    'lockGuestAccess',
  ].map((router): [string, string] => [router, REASON_CREDENTIALS]),
  ['mapProvider', REASON_POSITION],
  ['personalDeviceSelf', REASON_VOICE],
  ...['nodeCertificates', 'meshNetwork'].map((router): [string, string] => [router, REASON_MESH]),
  ...[
    'backup',
    'storage',
    'storageProvider',
    'storageMigration',
    'storageEvictable',
    'storageAdmin',
  ].map((router): [string, string] => [router, REASON_STORAGE]),
  ...['addons', 'serverManagement', 'clusterUpdate', 'coreBlocks', 'update'].map(
    (router): [string, string] => [router, REASON_LIFECYCLE],
  ),
])

/**
 * Routers whose mutations are `operator-only` unless an exact path says
 * otherwise. Listed one by one so that a router the catalogue gains later is
 * `unclassified` (refused) until somebody reads it.
 */
const OPERATOR_ONLY_ROUTERS: ReadonlySet<string> = new Set([
  'accessories',
  'addonRoutes',
  'addonSettings',
  'aiActions',
  'aiAssist',
  'aiEngineRuntime',
  'aiEngines',
  'alerts',
  'appRules',
  'artifacts',
  'audioAnalysis',
  'audioAnalyzer',
  'audioCodec',
  'automationControl',
  'broker',
  'calendarSource',
  'calendars',
  'calendarsEdit',
  'cameraGridLayout',
  'cameraPipelineConfig',
  'climateWindow',
  'composer',
  'consumables',
  'control',
  'customModelRegistry',
  'dataStoreProvider',
  'databaseSnapshot',
  'dayNight',
  'daylightPhase',
  'dashboards',
  'decoder',
  'detectionPipeline',
  'deviceAdoption',
  'deviceExport',
  'deviceExtension',
  'deviceHistory',
  'deviceManager',
  'deviceProvider',
  'deviceRemovalHook',
  'deviceState',
  'deviceStateRefresh',
  'deviceTiles',
  'deviceTransitions',
  'displayPalette',
  'doNotDisturb',
  'doorbellCall',
  'egressRoutes',
  'embeddingEncoder',
  'error',
  'eventEmitter',
  'faceGallery',
  'filesystemBrowse',
  'imageSettings',
  'integrationInstances',
  'integrations',
  'jobSource',
  'jobs',
  'llm',
  'localNetwork',
  'logChannels',
  'logDestination',
  'lowPowerSleep',
  'mediaLibrary',
  'mediaLinkSave',
  'mediaTranscode',
  'mediaYoutube',
  'migrations',
  'modelConvert',
  'modelDistributor',
  'motionDetection',
  'motionTrigger',
  'motionZones',
  'mqttBroker',
  'nativeObjectDetection',
  'netFiles',
  'netHosts',
  'netReach',
  'networkAccess',
  'networkQuality',
  'nodeRemovalHook',
  'nodeStreams',
  'nodes',
  'calendarDigestAdoption',
  'notificationAnswers',
  'notificationAudience',
  'notificationGroups',
  'notificationOutput',
  'notificationOwnHistory',
  'notificationRules',
  'notificationSend',
  'notificationSource',
  'notifier',
  'osd',
  'osdManager',
  'personalDeviceApp',
  'pipelineAnalytics',
  'pipelineExecutor',
  'pipelineOrchestrator',
  'pipelineRunner',
  'places',
  'plateGallery',
  'platformProbe',
  'privacyMask',
  'ptzAutotrack',
  'recordEntries',
  'recordingArchive',
  'recordingExport',
  'recordingOnboard',
  'records',
  'resync',
  'sceneMonitor',
  'schedulers',
  'serviceSource',
  'services',
  'siteModes',
  'smtpProvider',
  'snapshot',
  'streamBroker',
  'streamParams',
  'system',
  'tags',
  'template',
  'training',
  'trainingProvider',
  'vectorStore',
  'vehicle',
  'weatherForecast',
  'weatherForecastAdmin',
  'webrtcSession',
  'workload',
  'zoneRules',
  'zones',
])

/** Classify one catalogue mutation. Pure; the only source of truth for api_call. */
export function classifyMutation(path: string): ApiCallClass {
  const [router = '', ...rest] = path.split('.')
  const name = rest.join('.')
  const tool = CURATED_OWNERS.get(path)
  if (tool !== undefined) return { kind: 'curated', tool }
  if (name === DEVICE_SETTINGS_PATCH) return { kind: 'curated', tool: DEVICE_SETTINGS_OWNER }
  if (CALLABLE_PATHS.has(path)) return CALLABLE
  const rule = BLOCKED_METHOD_RULES.find((r) => r.router === router && r.name.test(name))
  if (rule) return { kind: 'blocked', reason: rule.reason }
  const blocked = BLOCKED_ROUTERS.get(router)
  if (blocked !== undefined) return { kind: 'blocked', reason: blocked }
  if (OPERATOR_ONLY_ROUTERS.has(router)) return OPERATOR_ONLY
  return { kind: 'unclassified' }
}

/** `callable` entries that a destructive verb names: the guard fails on any. */
export function callableThatLookDestructive(): readonly string[] {
  return [...CALLABLE_PATHS].filter((p) => DESTRUCTIVE_NAME.test(p.split('.').slice(1).join('.')))
}

/** `callable` entries that a block rule (router or method) would refuse: a contradiction the guard fails on. */
export function callableThatAreBlocked(): readonly string[] {
  return [...CALLABLE_PATHS].filter((p) => {
    const [router = '', ...rest] = p.split('.')
    const name = rest.join('.')
    return (
      BLOCKED_ROUTERS.has(router) ||
      BLOCKED_METHOD_RULES.some((r) => r.router === router && r.name.test(name))
    )
  })
}

/** Table entries (callable and curated) whose path is not in the catalogue: a renamed or removed method. */
export function staleEntries(cataloguePaths: ReadonlySet<string>): readonly string[] {
  return [...CALLABLE_PATHS, ...CURATED_OWNERS.keys()]
    .filter((p) => !cataloguePaths.has(p))
    .toSorted()
}
