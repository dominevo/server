/**
 * media-settings-tabs — the tabs of the Media settings and which sections of the addon's settings form
 * each one holds on a viewer that cannot draw the settings as pages. Everybody has "You" and
 * "Notifications"; the other three are an administrator's.
 */
export type MediaSettingsTab = 'you' | 'notify' | 'library' | 'services' | 'people'

export const MEDIA_SETTINGS_TABS: readonly {
  readonly id: MediaSettingsTab
  readonly labelKey: string
  readonly adminOnly?: true
}[] = [
  { id: 'you', labelKey: 'media.settings.tabYou' },
  { id: 'notify', labelKey: 'media.settings.tabNotify' },
  { id: 'library', labelKey: 'media.settings.tabLibrary', adminOnly: true },
  { id: 'services', labelKey: 'media.settings.tabServices', adminOnly: true },
  { id: 'people', labelKey: 'media.settings.tabPeople', adminOnly: true },
]

/** Section ids of `MEDIA_LIBRARY_CLUSTER_SCHEMA`: one that is in neither list would be on no screen. */
export const LIBRARY_SECTIONS: readonly string[] = [
  'folders',
  'videos',
  'updates',
  'analysis',
  'analysisWhen',
  'metadata',
  'streaming',
  'subtitles',
]
export const SERVICES_SECTIONS: readonly string[] = [
  'series',
  'seriesConnection',
  'seriesFolders',
  'seriesImport',
  'movies',
  'moviesConnection',
  'moviesFolders',
  'moviesImport',
  'plex',
  'plexFolders',
  'plexUsers',
  'plexImport',
  'arrimport',
]
