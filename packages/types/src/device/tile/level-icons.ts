/**
 * The icons a device LEVEL (S / M / L / Row, planning#1417) may draw. A renderer ships a glyph for
 * each of these and nothing else: a level spec that names an icon outside this list fails its
 * spec, and a control icon the hero model picks that is not here falls back to
 * {@link LEVEL_FALLBACK_ICON}, so a widget never meets a glyph it does not own.
 */
import type { IconKey } from '../icon-catalog.js'
import type { TileActionId } from './tile-vocabulary.js'

/** The icon of a tile action in a level. */
export const LEVEL_ACTION_ICONS = {
  turnOn: 'power',
  turnOff: 'power',
  lock: 'lock',
  unlock: 'lock-open',
  retry: 'refresh-cw',
  open: 'arrow-up',
  close: 'arrow-down',
  stop: 'square',
  silence: 'bell-off',
  sound: 'bell-ring',
  feed: 'utensils',
  armAway: 'shield',
  armHome: 'house',
  armNight: 'moon',
  disarm: 'shield-off',
  cancel: 'x',
  run: 'play',
  start: 'play',
  pause: 'pause',
  resume: 'play',
  dock: 'house',
  play: 'play',
  snapshot: 'camera',
} as const satisfies Readonly<Record<TileActionId, IconKey>>

/** What a control icon outside {@link DEVICE_LEVEL_ICONS} is drawn as. */
export const LEVEL_FALLBACK_ICON = 'sliders-horizontal' as const satisfies IconKey

/** The control glyphs besides the actions (a stepper, the open-the-device button). */
const LEVEL_CONTROL_ICONS = [
  'plus',
  'minus',
  'chevron-right',
  'external-link',
  LEVEL_FALLBACK_ICON,
  'check',
  // The row of a device list (planning#1422): the latch, mute, previous and next, a timed run and a mode.
  'door-open',
  'volume-x',
  'skip-back',
  'skip-forward',
  'timer',
  'timer-off',
  'thermometer',
  // A fan's oscillation axes (planning#1407).
  'move-horizontal',
  'move-vertical',
] as const satisfies readonly IconKey[]

/** Every icon a level may reference, the one list a renderer has to cover. */
export const DEVICE_LEVEL_ICONS: readonly IconKey[] = [
  ...new Set<IconKey>([...Object.values(LEVEL_ACTION_ICONS), ...LEVEL_CONTROL_ICONS]),
]

/** `icon` when a level may draw it, else the fallback. */
export function levelIcon(icon: IconKey): IconKey {
  return DEVICE_LEVEL_ICONS.includes(icon) ? icon : LEVEL_FALLBACK_ICON
}
