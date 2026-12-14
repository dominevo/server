/**
 * glyphs — every glyph NAME the Admin app draws, in one place, pure. A name is a key of the host's icon
 * catalog (lucide names); the host draws nothing for a name it does not know, so a spec holds every
 * name here against the catalog.
 *
 * Which names a host knows depends on where the name is drawn and on the host's API:
 * - `GLYPH` is drawn through the kit's `Icon`, a row's `thumbnail.glyph` or its `statusGlyph`: the
 *   whole catalog, on every host.
 * - `BAR_GLYPH` is for a toolbar action, an empty state, a badge and a row-menu item. A host of API 5
 *   resolves only the bar glyphs and the app glyph set there (any other name is its neutral glyph), so
 *   these names stay inside that set and draw the same on every host.
 * - `TAB_GLYPH`, `STAT_GLYPH` and `FIELD_GLYPH` go to props a host of API 6 added (`icon` on a tab, a
 *   stat tile, a key-value row): the whole catalog. An older host ignores the prop.
 * - `WIDE_GLYPH` is for a badge or an empty state whose right glyph is outside the bar set: the whole
 *   catalog on a host of API 6, the neutral glyph on an older one.
 */

export const GLYPH = {
  integration: 'plug',
  addon: 'puzzle',
  node: 'server',
  hub: 'house',
  runner: 'cpu',
  storage: 'hard-drive',
  serverUpdate: 'circle-arrow-up',
  addonUpdate: 'package',
  user: 'user',
  admin: 'shield-check',
  session: 'monitor-smartphone',
  permissionOn: 'circle-check',
  permissionOff: 'ban',
  problem: 'triangle-alert',
  status: 'info',
  restart: 'rotate-cw',
  update: 'circle-arrow-up',
  test: 'plug-zap',
  edit: 'sliders-horizontal',
  retry: 'refresh-cw',
  makeAdmin: 'shield-check',
  makeViewer: 'user',
  logSource: 'puzzle',
  logFollow: 'radio',
} as const

export type GlyphName = (typeof GLYPH)[keyof typeof GLYPH]

export const BAR_GLYPH = {
  refresh: 'refresh',
  add: 'plus',
  remove: 'trash',
  integrations: 'plug',
  devices: 'monitor',
  nodes: 'network',
  runners: 'cpu',
  addons: 'puzzle',
  logs: 'scroll-text',
  locked: 'lock',
  search: 'search',
  current: 'check',
  update: 'download',
  admin: 'lock',
  state: 'database',
  hub: 'home',
  building: 'hammer',
  network: 'network',
  settings: 'settings',
} as const

/** The glyph of each tab of the app's tab strips. */
export const TAB_GLYPH = {
  overview: 'layout-dashboard',
  logs: 'scroll-text',
  events: 'bell',
  state: 'database',
  config: 'settings',
  nodes: 'server',
  addons: 'puzzle',
  access: 'users',
} as const

/** The glyph before a stat tile's label. */
export const STAT_GLYPH = {
  phase: 'activity',
  fps: 'gauge',
  inference: 'brain',
  audio: 'audio-lines',
  mode: 'scan-search',
  targetFps: 'target',
  queue: 'layers',
  dropped: 'circle-slash',
  bitrate: 'activity',
  nominalBitrate: 'gauge',
  peakBitrate: 'trending-up',
  packetLoss: 'triangle-alert',
  nodes: 'server',
  runners: 'cpu',
  storage: 'hard-drive',
  updates: 'package',
  cpu: 'cpu',
  memory: 'memory-stick',
  cores: 'microchip',
} as const

/** The glyph before a key-value row's label. */
export const FIELD_GLYPH = {
  kind: 'shapes',
  provider: 'plug',
  integration: 'cable',
  addon: 'puzzle',
  node: 'server',
  location: 'map-pin',
  id: 'hash',
  stableId: 'key-round',
  alias: 'tag',
  devices: 'monitor-smartphone',
  checked: 'clock',
  version: 'tag',
  latestVersion: 'circle-arrow-up',
  stagedVersion: 'package',
  hostname: 'server',
  platform: 'monitor',
  cpu: 'cpu',
  addresses: 'network',
} as const

export const WIDE_GLYPH = {
  people: 'users',
  person: 'user',
  battery: 'battery',
  batteryLow: 'battery-low',
  batteryCharging: 'battery-charging',
} as const

/** The names `BAR_GLYPH` may use: the host bar's own glyphs, then its app glyph set. */
export const BAR_GLYPH_NAMES: readonly string[] = [
  'search',
  'settings',
  'filter',
  'refresh',
  'heart',
  'star',
  'plus',
  'pencil',
  'share',
  'download',
  'trash',
  'info',
  'check',
  'close',
  'more',
  'archive',
  'bell',
  'calendar',
  'camera',
  'chart-line',
  'clapperboard',
  'cpu',
  'database',
  'git-branch',
  'globe',
  'hammer',
  'home',
  'library',
  'lock',
  'map-pin',
  'monitor',
  'network',
  'plug',
  'puzzle',
  'scroll-text',
  'sparkles',
  'terminal',
  'video',
]

const GENERIC_DEVICE_GLYPH = 'box'

/**
 * The glyph of each device type the hub names: the shared device-icon table of `@dominevo/types`,
 * restated because this bundle carries no schema library. A spec holds the two equal for every type.
 */
export const DEVICE_KIND_GLYPH: Readonly<Record<string, string>> = {
  camera: 'camera',
  light: 'lightbulb',
  siren: 'siren',
  switch: 'toggle-left',
  sensor: 'activity',
  climate: 'thermometer',
  'heat-pump': 'flame',
  vehicle: 'car',
  'personal-device': 'smartphone',
  'energy-system': 'solar-panel',
  workload: 'server',
  button: 'circle-dot',
  'event-emitter': 'zap',
  update: 'refresh-cw',
  generic: GENERIC_DEVICE_GLYPH,
  notifier: 'bell',
  script: 'scroll-text',
  automation: 'workflow',
  lock: 'lock',
  cover: 'blinds',
  valve: 'pipette',
  humidifier: 'waves',
  'water-heater': 'bath',
  fan: 'fan',
  'media-player': 'monitor-play',
  'alarm-panel': 'shield-alert',
  control: 'sliders-horizontal',
  presence: 'map-pin',
  weather: 'cloud-sun',
  'weather-station': 'cloud-sun',
  vacuum: 'bot',
  'lawn-mower': 'tractor',
  container: GENERIC_DEVICE_GLYPH,
  image: 'image',
  'pet-feeder': 'bone',
  'pet-fountain': 'droplets',
  dishwasher: 'waves',
  washer: 'washing-machine',
  dryer: 'wind',
  gateway: 'router',
}

/** The glyph of a device type; a type this build does not know draws the generic one. */
export function deviceKindGlyph(type: string): string {
  return DEVICE_KIND_GLYPH[type] ?? GENERIC_DEVICE_GLYPH
}
