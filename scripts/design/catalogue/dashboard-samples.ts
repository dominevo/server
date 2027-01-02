/**
 * What each picture of a dashboard widget is of: devices and settings of the sample home the screenshots
 * already use (`packages/addon-admin-ui/src/dashboards/__fixtures__`). Invented; nothing of a real home.
 */
import type { DashboardWidget } from '../../../packages/types/src/schemas/dashboard.js'
import type { DashboardVariant } from './dashboard-entries.js'

export interface Sample {
  readonly devices: readonly number[]
  readonly config?: DashboardWidget['config']
}

/** The light of `scripts/ui/shots/fixtures/dashboards-catalogue.ts`: the one with a whole card. */
export const CARD_DEVICE = 972
/** A device that is all a battery, of the same fixtures. */
export const BATTERY_DEVICE = 255

const of = (...devices: readonly number[]): Sample => ({ devices })
const set = (config: DashboardWidget['config']): Sample => ({ devices: [], config })

const BY_KIND: Readonly<Record<string, Sample>> = {
  light: of(240),
  lamp: of(203),
  fan: of(242),
  cover: of(241),
  climate: of(243),
  lock: of(244),
  buttons: of(245),
  scene: of(246),
  alarm: of(247),
  'alarm-many-modes': of(248),
  player: of(249),
  playing: of(261),
  reading: of(250),
  // A window that is open or closed.
  sensor: of(273),
  battery: of(BATTERY_DEVICE),
  // A camera without its picture is a tile, and there is nothing to press on it.
  other: of(259),
}

const power = (name: string, deviceId: number) => ({
  name,
  deviceId,
  cap: 'power-meter',
  path: 'power',
})

const BY_WIDGET: Readonly<Record<string, Sample>> = {
  'device-tile': of(240),
  camera: of(101),
  'sensor-chart': of(170),
  'scene-button': of(246),
  'media-player': of(249),
  'device-card': of(CARD_DEVICE),
  'camera-events': of(101),
  agenda: set({}),
  clock: set({}),
  note: set({ text: 'The bins go out on Thursday evening.' }),
  'auto-list': set({
    title: 'Lights that are on',
    rule: { kind: 'light', test: 'active' },
    sort: 'room',
    limit: 10,
    empty: 'say',
  }),
  'computed-value': set({
    title: 'House power',
    op: 'sum',
    inputs: [power('a', 161), power('b', 162), power('c', 163), power('d', 164)],
    decimals: 2,
  }),
  battery: of(183),
  weather: set({}),
  energy: of(173),
  room: set({ roomId: 'living' }),
  'room-lights': set({ roomId: 'living' }),
  people: of(231, 232, 233),
  // Both read the hub and no device of the page: the invented hub of the fixtures answers them.
  attention: set({}),
  system: set({}),
}

/** A device and a camera this person may not see. */
const HIDDEN_DEVICE = 199
const HIDDEN_CAMERA = 198

/** By widget and state, as the limit cases of `dashboard-names.ts` call them. */
const BY_STATE: Readonly<Record<string, Sample>> = {
  'device-tile/light-off': of(253),
  'device-tile/light-off-strip': of(253),
  'device-tile/climate-waiting': of(152),
  'device-tile/climate-off': of(153),
  'device-tile/lock-unknown': of(254),
  'device-tile/alarm-off': of(155),
  'device-tile/alarm-code': of(161),
  'device-tile/player-off': of(156),
  'device-tile/offline-cell': of(252),
  'device-tile/offline': of(252),
  'device-tile/offline-square': of(252),
  'device-tile/not-shared': of(HIDDEN_DEVICE),
  'camera/not-shared': of(HIDDEN_CAMERA),
  'sensor-chart/no-value': of(178),
  'sensor-chart/gaps': of(179),
  'sensor-chart/nothing-kept': of(182),
  'battery/low': of(175),
  'battery/charging': of(174),
  'battery/no-value': of(176),
  'energy/heat-pump': of(177),
  'weather/old': set({ placeId: 'p-lake' }),
  'weather/place-removed': set({ placeId: 'p-gone' }),
  'room/offline': set({ roomId: 'cellar' }),
  'room/removed': set({ roomId: 'attic' }),
  'room-lights/no-lights': set({ roomId: 'garage' }),
  'people/elsewhere': of(231, 233, 234, 235),
  'people/nobody': of(299),
  'auto-list/empty': set({
    title: 'Doors that are not locked',
    rule: { kind: 'lock', test: 'inactive' },
    sort: 'room',
    limit: 10,
    empty: 'say',
  }),
  'computed-value/no-value': set({
    title: 'House power',
    op: 'max',
    inputs: [power('a', 161), power('b', 162)],
  }),
}

/** `null` where nobody chose one: the picture run names the variant and stops. */
export function sampleOf({ widget, kind, state }: DashboardVariant): Sample | null {
  if (state !== null) return BY_STATE[`${widget}/${state}`] ?? null
  return (kind === null ? BY_WIDGET[widget] : BY_KIND[kind]) ?? null
}
