/**
 * glyphs — every glyph NAME the Admin app draws, in one place, pure. A name is a key of the host's icon
 * catalog (lucide names); the host draws nothing for a name it does not know, so a spec holds every
 * name here against the catalog.
 *
 * Two host resolvers exist and they do not know the same names:
 * - `GLYPH` is drawn through the kit's `Icon`, a row's `thumbnail.glyph` or its `statusGlyph`: the
 *   whole catalog.
 * - `BAR_GLYPH` is for a toolbar action, an empty state, a badge and a row-menu item: only the bar
 *   glyphs and the app glyph set. A name outside that set draws the host's neutral glyph there.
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
