/**
 * What the code does not say of a dashboard widget: its name in English, and the limit cases worth a
 * picture. Which widgets, styles and sizes there are is never written here (`dashboard-manifest.json`).
 */

export const WIDGET_NAMES: Readonly<Record<string, string>> = {
  'device-tile': 'Device',
  camera: 'Camera',
  'sensor-chart': 'Sensor chart',
  'scene-button': 'Scene',
  'media-player': 'Media player',
  'device-card': 'Device card',
  'camera-events': 'Camera events',
  agenda: 'Agenda',
  clock: 'Clock',
  note: 'Note',
  'auto-list': 'Automatic list',
  'computed-value': 'Computed value',
  battery: 'Battery',
  weather: 'Weather',
  energy: 'Energy',
  room: 'Room',
  'room-lights': 'Room lights',
  people: 'People',
  attention: 'What needs a hand',
  system: 'System',
}

export const STYLE_NAMES: Readonly<Record<string, string>> = {
  simple: 'Simple',
  control: 'Control',
  chart: 'Chart',
  image: 'Image',
  remote: 'Remote',
  full: 'Full',
}

export const KIND_NAMES: Readonly<Record<string, string>> = {
  light: 'Light',
  lamp: 'Light that only turns on and off',
  fan: 'Fan',
  cover: 'Blind',
  climate: 'Climate',
  lock: 'Lock',
  buttons: 'Device with buttons',
  scene: 'Scene',
  alarm: 'Alarm',
  'alarm-many-modes': 'Alarm with more than four modes',
  player: 'Player',
  playing: 'Player this person may only look at',
  reading: 'Reading',
  sensor: 'Sensor of two states',
  battery: 'Battery',
  other: 'Device with nothing to command',
}

export interface LimitCase {
  readonly widget: string
  readonly style: string | null
  readonly size: string
  /** Its place in the address of the entry, and what chooses its sample (`dashboard-samples.ts`). */
  readonly state: string
  readonly name: string
}

const styled = (
  widget: string,
  style: string,
  size: string,
  state: string,
  name: string,
): LimitCase => ({ widget, style, size, state, name })
const control = (size: string, state: string, name: string): LimitCase => ({
  widget: 'device-tile',
  style: 'control',
  size,
  state,
  name,
})
const plain = (widget: string, size: string, state: string, name: string): LimitCase => ({
  widget,
  style: null,
  size,
  state,
  name,
})

export const LIMIT_CASES: readonly LimitCase[] = [
  control('2x3', 'light-off', 'Light that is off'),
  control('2x1', 'light-off-strip', 'Light that is off, one row'),
  control('2x3', 'climate-waiting', 'Climate that waits'),
  control('2x3', 'climate-off', 'Climate that is off'),
  control('2x1', 'lock-unknown', 'Lock whose state is not known'),
  control('4x2', 'alarm-off', 'Alarm that is off'),
  control('2x2', 'alarm-code', 'Alarm that asks for a code'),
  control('4x2', 'player-off', 'Player that is off'),
  control('1x1', 'offline-cell', 'Device that does not answer, one cell'),
  control('2x1', 'offline', 'Device that does not answer'),
  control('2x2', 'offline-square', 'Device that does not answer, large'),
  control('2x1', 'not-shared', 'Device this person may not see'),
  styled('device-tile', 'image', '2x3', 'player-off', 'Player that is off'),
  styled('camera', 'image', '4x2', 'not-shared', 'Camera this person may not see'),
  styled('sensor-chart', 'chart', '2x2', 'no-value', 'No value'),
  styled('sensor-chart', 'chart', '4x2', 'gaps', 'A day with a gap'),
  styled('sensor-chart', 'chart', '4x2', 'nothing-kept', 'Nothing kept of it'),
  styled('battery', 'chart', '2x2', 'low', 'Nearly empty'),
  styled('battery', 'chart', '2x2', 'charging', 'Charging from the sun'),
  styled('battery', 'chart', '2x2', 'no-value', 'No level'),
  styled('energy', 'chart', '4x2', 'heat-pump', 'With a heat pump and no reading of the grid'),
  styled('weather', 'chart', '4x2', 'old', 'A forecast of some hours ago'),
  styled('weather', 'chart', '4x2', 'place-removed', 'Its place was removed'),
  styled('room', 'control', '4x2', 'offline', 'Nothing in it answers'),
  styled('room', 'control', '4x2', 'removed', 'The room was removed'),
  styled('room-lights', 'control', '4x2', 'no-lights', 'A room without lights'),
  plain('camera', '4x2', 'not-shared', 'Camera this person may not see'),
  plain('sensor-chart', '2x2', 'no-value', 'No value'),
  plain('sensor-chart', '4x2', 'gaps', 'A day with a gap'),
  plain('sensor-chart', '4x2', 'nothing-kept', 'Nothing kept of it'),
  plain('battery', '2x2', 'low', 'Nearly empty'),
  plain('battery', '2x2', 'charging', 'Charging from the sun'),
  plain('battery', '2x2', 'no-value', 'No level'),
  plain('energy', '4x2', 'heat-pump', 'With a heat pump and no reading of the grid'),
  plain('weather', '4x2', 'old', 'A forecast of some hours ago'),
  plain('weather', '4x2', 'place-removed', 'Its place was removed'),
  plain('room', '4x2', 'offline', 'Nothing in it answers'),
  plain('room', '4x2', 'removed', 'The room was removed'),
  plain('room-lights', '4x2', 'no-lights', 'A room without lights'),
  plain('people', '4x1', 'elsewhere', 'Out, somewhere else and not known'),
  plain('people', '4x1', 'nobody', 'Nobody this person may see'),
  plain('auto-list', '4x3', 'empty', 'Nothing to list'),
  plain('computed-value', '2x1', 'no-value', 'No value'),
]
