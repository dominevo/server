/**
 * The tRPC methods whose answer carries a settings schema (`ConfigUISchema`
 * or `ConfigUISchemaWithValues`), addon and widget rows with
 * keyed names, or phrases `{ key, fallback }` - the ONLY places the hub swaps a `labelKey`
 * or a phrase for the catalog text (D863). Walking every answer would charge every call
 * for a feature one in a hundred uses; an explicit list keeps the cost where
 * the schemas are.
 *
 * A new cap method that returns a schema is added HERE (and nowhere else): a
 * schema served from a path not listed simply stays English.
 */
export const LOCALIZED_SCHEMA_PATHS: ReadonlySet<string> = new Set([
  'addonSettings.getScopedSettings',
  'integrationInstances.instanceFormSchema',
  'addonSettings.getDeviceSettings',
  // The settings search index: label / description / section title keys (planning#810).
  'addonSettings.listSettingsIndex',
  'deviceManager.getDeviceSettingsAggregate',
  'deviceManager.getDeviceLiveInfoAggregate',
  'deviceManager.getSettingsSchema',
  'deviceManager.getConfigSchema',
  'deviceManager.getCreationSchema',
  'deviceManager.providerDiscoveryParamsSchema',
  'storage.listProviders',
  'notificationOutput.listTargetKinds',
  'terminalSession.listProfiles',
  'streamParams.getConfigSchema',
  'pipelineExecutor.getOrchestratorConfigSchema',
  'pipelineExecutor.getDetectionConfigSchema',
  // The addon roster: each row's manifest carries `nameKey` / `descriptionKey`.
  'addons.list',
  // The widgets of addons: their names, and the settings schema of each.
  'addonWidgets.listWidgets',
  // The apps the shell offers: the phrases of each app, its sections and groups.
  'apps.listApps',
  // The permissions: an app root is named as its app.
  'permissions.getCatalog',
])
