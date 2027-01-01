/**
 * media-settings-model — the Media settings as pages, pure: which sections of the addon's form each
 * page draws, what a row says about the stored values, and the order and the change of the sources.
 * The values are read from the form the hub serves; a secret is only ever known to be set or not.
 */

/** A page drawn by the kit's settings form. */
export type SettingsPageId =
  | 'folders'
  | 'analysis'
  | 'subtitles'
  | 'watch'
  | 'sonarr'
  | 'radarr'
  | 'plex'

export interface SettingsPage {
  readonly titleKey: string
  readonly sectionIds: readonly string[]
}

export const SETTINGS_PAGES: Readonly<Record<SettingsPageId | 'sources', SettingsPage>> = {
  folders: {
    titleKey: 'media.settings.page.folders',
    sectionIds: ['folders', 'videos', 'updates', 'arrimport'],
  },
  analysis: {
    titleKey: 'media.settings.page.analysis',
    sectionIds: ['analysis', 'analysisWhen'],
  },
  // drawn by the app itself: a list to put in order, and a page for each source
  sources: { titleKey: 'media.settings.page.sources', sectionIds: ['metadata'] },
  subtitles: { titleKey: 'media.player.onlineTitle', sectionIds: ['subtitles'] },
  watch: { titleKey: 'media.settings.page.watch', sectionIds: ['streaming'] },
  sonarr: {
    titleKey: 'media.settings.page.sonarr',
    sectionIds: ['series', 'seriesConnection', 'seriesFolders', 'seriesImport'],
  },
  radarr: {
    titleKey: 'media.settings.page.radarr',
    sectionIds: ['movies', 'moviesConnection', 'moviesFolders', 'moviesImport'],
  },
  plex: {
    titleKey: 'media.settings.page.plex',
    sectionIds: ['plex', 'plexFolders', 'plexUsers', 'plexImport'],
  },
}

export function isSettingsPageId(id: string): id is SettingsPageId {
  return id !== 'sources' && id in SETTINGS_PAGES
}

export type SettingsValues = Readonly<Record<string, unknown>>

const isRecord = (raw: unknown): raw is Readonly<Record<string, unknown>> =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw)

/** Each field of the served form by its key: its value, else its default. `null`: not a form. */
export function parseSettingsValues(raw: unknown): SettingsValues | null {
  if (!isRecord(raw) || !Array.isArray(raw['sections'])) return null
  const fields = raw['sections'].flatMap((section: unknown) =>
    isRecord(section) && Array.isArray(section['fields']) ? section['fields'] : [],
  )
  return Object.fromEntries(
    fields.flatMap((field: unknown) =>
      isRecord(field) && typeof field['key'] === 'string'
        ? [[field['key'], field['value'] ?? field['default']]]
        : [],
    ),
  )
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** A stored secret reads as its view; an older hub may serve the text itself. */
export function isSecretSet(value: unknown): boolean {
  return isRecord(value) ? value['set'] === true : text(value) !== ''
}

const lines = (value: unknown): number =>
  text(value)
    .split('\n')
    .filter((line) => line.trim() !== '').length

export function folderCount(values: SettingsValues): number {
  return lines(values['folderRoots']) + lines(values['videoRoots'])
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/
/** What the hub uses for an end of the window that is empty or not a time. */
const WINDOW = { from: '01:00', to: '07:00' }

export function analysisWindow(
  values: SettingsValues,
): 'always' | { readonly from: string; readonly to: string } {
  const from = text(values['analysisWindowStart'])
  const to = text(values['analysisWindowEnd'])
  const window = CLOCK.test(from) && CLOCK.test(to) ? { from, to } : WINDOW
  return window.from === window.to ? 'always' : window
}

/** One row of the metadata chain, as served: its key is a secret view, or empty. */
export interface ProviderRow {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly apiKey: unknown
}

const isProviderRow = (raw: unknown): raw is ProviderRow =>
  isRecord(raw) &&
  typeof raw['id'] === 'string' &&
  typeof raw['name'] === 'string' &&
  typeof raw['enabled'] === 'boolean'

/** The stored list, each row as it was served so a write gives it back whole. */
export function parseProviderRows(raw: unknown): readonly ProviderRow[] | null {
  return Array.isArray(raw) && raw.every(isProviderRow) ? raw : null
}

/** The sources that answer only with the installation's own key. */
export const KEYED_SOURCES: readonly string[] = ['tmdb', 'tvdb', 'omdb', 'fanart']
/** The sources that ask nobody outside the house. */
const HOME_SOURCES: readonly string[] = ['local', 'arr']
const NAMED_SOURCES = 2

export type SourceState = 'on' | 'off' | 'no-key'

export function sourceState(row: ProviderRow): SourceState {
  if (!row.enabled) return 'off'
  return KEYED_SOURCES.includes(row.id) && !isSecretSet(row.apiKey) ? 'no-key' : 'on'
}

export function answeringSources(rows: readonly ProviderRow[]): readonly string[] {
  return rows
    .filter((row) => !HOME_SOURCES.includes(row.id) && sourceState(row) === 'on')
    .slice(0, NAMED_SOURCES)
    .map((row) => row.name)
}

/** The rows in the order of `ids`; a row it does not name keeps its place after them. */
export function orderedRows(
  rows: readonly ProviderRow[],
  ids: readonly string[],
): readonly ProviderRow[] {
  const named = ids.flatMap((id) => rows.filter((row) => row.id === id))
  return [...named, ...rows.filter((row) => !ids.includes(row.id))]
}

export function replaceProvider(
  rows: readonly ProviderRow[],
  id: string,
  patch: Partial<Pick<ProviderRow, 'enabled' | 'apiKey'>>,
): readonly ProviderRow[] {
  return rows.map((row) => (row.id === id ? { ...row, ...patch } : row))
}

export type ServiceId = 'series' | 'movies' | 'plex'
/** `active` is scanned, `off` is set but switched off, `ready` is read only when asked. */
export type ServiceState = 'active' | 'off' | 'ready' | 'none'

export function serviceState(values: SettingsValues, service: ServiceId): ServiceState {
  if (service === 'plex')
    return text(values['plexUrl']) !== '' && isSecretSet(values['plexToken']) ? 'ready' : 'none'
  if (text(values[`${service}ArrUrl`]) === '' || !isSecretSet(values[`${service}ArrKey`]))
    return 'none'
  return values[`${service}ArrSourceEnabled`] === false ? 'off' : 'active'
}
