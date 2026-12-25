/**
 * media-settings-tabs — the tabs of the Media settings and which sections of the addon's settings form
 * each one holds. Everybody has "You"; the other three are an administrator's.
 */
export type MediaSettingsTab = 'you' | 'library' | 'services' | 'people'

export const MEDIA_SETTINGS_TABS: readonly {
  readonly id: MediaSettingsTab
  readonly labelKey: string
}[] = [
  { id: 'you', labelKey: 'media.settings.tabYou' },
  { id: 'library', labelKey: 'media.settings.tabLibrary' },
  { id: 'services', labelKey: 'media.settings.tabServices' },
  { id: 'people', labelKey: 'media.settings.tabPeople' },
]

/** Section ids of `MEDIA_LIBRARY_CLUSTER_SCHEMA`: one that is in neither list would be on no screen. */
export const LIBRARY_SECTIONS: readonly string[] = ['folders', 'metadata', 'streaming', 'subtitles']
export const SERVICES_SECTIONS: readonly string[] = ['series', 'movies', 'plex', 'arrimport']
