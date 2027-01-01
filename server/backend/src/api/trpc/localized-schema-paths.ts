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
 *
 * Each path names whose language goes first. `asked-first` is for texts drawn inside the app: they
 * follow the language the app is drawn in, which it sends with the request.
 */
export type LanguageOrder = 'profile-first' | 'asked-first'

export const LOCALIZED_SCHEMA_PATHS: ReadonlyMap<string, LanguageOrder> = new Map([
  ['addonSettings.getScopedSettings', 'profile-first'],
  // The settings an addon's own app draws, and the form a person's save answers with.
  ['addonSettings.getAppSettings', 'asked-first'],
  ['addonSettings.updatePersonSettings', 'asked-first'],
  ['integrationInstances.instanceFormSchema', 'profile-first'],
  ['addonSettings.getDeviceSettings', 'profile-first'],
  // The settings search index: label / description / section title keys (planning#810).
  ['addonSettings.listSettingsIndex', 'profile-first'],
  ['deviceManager.getDeviceSettingsAggregate', 'profile-first'],
  ['deviceManager.getDeviceLiveInfoAggregate', 'profile-first'],
  ['deviceManager.getSettingsSchema', 'profile-first'],
  ['deviceManager.getConfigSchema', 'profile-first'],
  ['deviceManager.getCreationSchema', 'profile-first'],
  ['deviceManager.providerDiscoveryParamsSchema', 'profile-first'],
  ['storage.listProviders', 'profile-first'],
  ['notificationOutput.listTargetKinds', 'profile-first'],
  ['terminalSession.listProfiles', 'profile-first'],
  ['streamParams.getConfigSchema', 'profile-first'],
  ['pipelineExecutor.getOrchestratorConfigSchema', 'profile-first'],
  ['pipelineExecutor.getDetectionConfigSchema', 'profile-first'],
  // The addon roster: each row's manifest carries `nameKey` / `descriptionKey`.
  ['addons.list', 'profile-first'],
  // The widgets of addons: their names, and the settings schema of each.
  ['addonWidgets.listWidgets', 'profile-first'],
  // The same widgets as a dashboard offers and draws them, inside the app.
  ['addonWidgets.getDashboardCatalog', 'asked-first'],
  // The apps the shell offers: the phrases of each app, its sections and groups.
  ['apps.listApps', 'asked-first'],
  // The permissions: an app root is named as its app.
  ['permissions.getCatalog', 'profile-first'],
])
