/**
 * The styles a widget can have, by what its device is, and the sizes each is drawn at
 * (planning#1695). Pure, and without the device: what a device is, is read off its tile in
 * `widgets/style/style-subject.ts`.
 */
import {
  type DashboardWidget,
  type DashboardWidgetStyle,
  widgetStyleOf,
} from '@dominevo/types/client'
import { CARD_SIZES } from './card-scales'
import type { GridSize } from './layout'
import type { StyleScale } from './size-scale'

/** The styles this version draws. A widget with another one is drawn as one without. */
const DRAWN_STYLES = [
  'simple',
  'control',
  'chart',
  'image',
  'full',
  'remote',
] as const satisfies readonly DashboardWidgetStyle[]
export type DrawnStyle = (typeof DRAWN_STYLES)[number]

/** The widgets that can have a style. */
const STYLED_WIDGETS: ReadonlySet<string> = new Set([
  'device-tile',
  'scene-button',
  'media-player',
  'sensor-chart',
  'battery',
  'camera',
  'energy',
  'weather',
  'room',
  'room-lights',
])

export const canHaveStyle = ({ source, widgetId }: DashboardWidget): boolean =>
  source === 'core' && STYLED_WIDGETS.has(widgetId)

/** A widget of one side of its device, or of none, is never the whole card of one. */
export const canBeCard = (widget: DashboardWidget): boolean =>
  canHaveStyle(widget) && ownSubjectOf(widget) === null

/** `null` = drawn as before there were styles. */
export function drawnStyleOf(widget: DashboardWidget): DrawnStyle | null {
  if (!canHaveStyle(widget)) return null
  const style = widgetStyleOf(widget.look)
  if (style === 'full' && !canBeCard(widget)) return null
  return DRAWN_STYLES.find((one) => one === style) ?? null
}

/** What a widget with a style is of. */
export type StyleSubject =
  | 'light'
  /** A light that is only turned on and off. */
  | 'lamp'
  | 'fan'
  | 'cover'
  | 'climate'
  | 'lock'
  | 'buttons'
  | 'scene'
  | 'alarm'
  | 'player'
  /** One number the hub keeps the history of, and nothing to command. */
  | 'reading'
  | 'battery'
  /** One of two states, and nothing to command: a door, a movement. */
  | 'sensor'
  /** Its picture, and the live view behind it: the widget of a camera, not a tile of one. */
  | 'camera'
  /** A player this person may only look at. */
  | 'playing'
  /** The energy of the house, and the weather of a place: widgets of their own, not tiles. */
  | 'energy'
  | 'weather'
  /** What is in a room, and its lights taken together. */
  | 'room'
  | 'lamps'
  /** Nothing to command, or nothing that fits a tile. */
  | 'other'

const size = (w: number, h: number): GridSize => ({ w, h })

const SIMPLE: StyleScale = {
  sizes: [size(1, 1), size(2, 1), size(3, 1), size(4, 1)],
  start: size(2, 1),
}

const DIMMED: StyleScale = {
  sizes: [size(1, 1), size(2, 1), size(4, 1), size(2, 2), size(2, 3), size(4, 2)],
  start: size(2, 3),
}

/** The keys of its remote, by the room there is: none in one cell, the arrows in four by two. */
const REMOTE: StyleScale = {
  sizes: [size(1, 1), size(2, 1), size(4, 1), size(2, 2), size(4, 2)],
  start: size(4, 1),
}

/** What has nothing to command. */
type Watched =
  | 'reading'
  | 'battery'
  | 'sensor'
  | 'camera'
  | 'playing'
  | 'energy'
  | 'weather'
  | 'other'

const ROOM: StyleScale = {
  sizes: [size(4, 1), size(2, 2), size(4, 2), size(6, 2)],
  start: size(4, 2),
}
const LAMPS: StyleScale = {
  sizes: [size(1, 1), size(2, 1), size(4, 1), size(2, 2), size(4, 2), size(6, 2)],
  start: size(4, 2),
}

const OF_DEVICE: Readonly<
  Record<Exclude<StyleSubject, 'alarm' | 'room' | 'lamps' | Watched>, StyleScale>
> = {
  light: DIMMED,
  fan: DIMMED,
  // The sizes of a light where one button has something to fill.
  lamp: { sizes: [size(1, 1), size(2, 1), size(4, 1), size(2, 2)], start: size(2, 2) },
  cover: {
    sizes: [size(2, 1), size(4, 1), size(2, 2), size(2, 3), size(4, 2)],
    start: size(2, 3),
  },
  climate: {
    sizes: [size(2, 1), size(4, 1), size(2, 2), size(2, 3), size(4, 2), size(4, 3)],
    start: size(2, 3),
  },
  lock: { sizes: [size(1, 1), size(2, 1), size(2, 2)], start: size(2, 2) },
  buttons: { sizes: [size(2, 1), size(4, 1), size(2, 2)], start: size(2, 2) },
  scene: { sizes: [size(1, 1), size(2, 1), size(2, 2)], start: size(2, 1) },
  player: { sizes: [size(2, 1), size(4, 1), size(2, 2), size(4, 2)], start: size(4, 1) },
}

const CONTROL = { ...OF_DEVICE, room: ROOM, lamps: LAMPS }

const FEW_MODES: StyleScale = {
  sizes: [size(4, 1), size(2, 2), size(4, 2)],
  start: size(4, 2),
}
const MANY_MODES: StyleScale = {
  sizes: [size(2, 3), size(4, 2), size(4, 3)],
  start: size(4, 2),
}
/** The most modes that stand beside each other in one row of a phone. */
const MODES_IN_ROW = 4

/** The line of a day. */
const TREND: StyleScale = {
  sizes: [size(2, 1), size(4, 1), size(2, 2), size(4, 2), size(6, 2), size(6, 3)],
  start: size(4, 2),
}
/** The bar of a battery. */
const LEVEL: StyleScale = { sizes: [size(2, 1), size(4, 1), size(2, 2)], start: size(2, 2) }

/** The parts of the house, and what goes between them. */
const FLOW: StyleScale = {
  sizes: [size(4, 1), size(2, 2), size(4, 2), size(6, 2)],
  start: size(4, 2),
}
/** The next hours. */
const HOURS: StyleScale = { sizes: [size(2, 2), size(4, 2), size(6, 2)], start: size(4, 2) }

const CHART = {
  climate: TREND,
  reading: TREND,
  sensor: TREND,
  lock: TREND,
  camera: TREND,
  other: TREND,
  battery: LEVEL,
  energy: FLOW,
  weather: HOURS,
} as const satisfies Partial<Record<StyleSubject, StyleScale>>
type Charted = keyof typeof CHART
const isCharted = (subject: StyleSubject): subject is Charted => subject in CHART

/** The still of a camera. */
const VIEW: StyleScale = {
  sizes: [size(2, 1), size(2, 2), size(4, 2), size(4, 3), size(6, 3)],
  start: size(4, 2),
}
/** The cover of what plays. */
const COVER: StyleScale = {
  sizes: [size(2, 2), size(2, 3), size(4, 3), size(4, 4)],
  start: size(4, 3),
}

const IMAGE = { camera: VIEW, player: COVER, playing: COVER } as const satisfies Partial<
  Record<StyleSubject, StyleScale>
>
type Pictured = keyof typeof IMAGE
const isPictured = (subject: StyleSubject): subject is Pictured => subject in IMAGE

/** What has no card: a camera has its picture, and the widgets of the house are of no device or of one side. */
const WITHOUT_CARD: ReadonlySet<StyleSubject> = new Set([
  'camera',
  'energy',
  'weather',
  'room',
  'lamps',
])

const isWatched = (subject: StyleSubject): subject is Watched =>
  !(subject in CONTROL) && subject !== 'alarm'

/** The styles a device can be drawn in, in the order they are offered; never none. */
export function stylesOf(subject: StyleSubject): readonly DrawnStyle[] {
  if (subject === 'scene') return ['control', 'full']
  return [
    'simple',
    ...(isWatched(subject) ? [] : ['control' as const]),
    ...(subject === 'player' ? ['remote' as const] : []),
    ...(isCharted(subject) ? ['chart' as const] : []),
    ...(isPictured(subject) ? ['image' as const] : []),
    ...(WITHOUT_CARD.has(subject) ? [] : ['full' as const]),
  ]
}

export interface StyleOffer {
  /** The hub gives the history of a device to this person. */
  readonly readsHistory: boolean
  /** The hub gives what is on the card of a device to this person. */
  readonly readsCard: boolean
  /** The device has a remote this person may use. */
  readonly hasRemote: boolean
}

/** Their chart is the line of a day. The others are drawn from what is so now. */
const OF_HISTORY: ReadonlySet<StyleSubject> = new Set(['climate', 'reading'])
/** Not every one of these keeps something to draw: the hub says which do. */
const MAY_KEEP: ReadonlySet<StyleSubject> = new Set(['sensor', 'lock', 'camera', 'other'])
export const mayKeepHistory = (subject: StyleSubject): boolean => MAY_KEEP.has(subject)
export const chartsHistory = (subject: StyleSubject): boolean =>
  OF_HISTORY.has(subject) || mayKeepHistory(subject)

/** The styles one person can choose for a device: none that would only say it is not for them. */
export const offeredStyles = (
  subject: StyleSubject,
  { readsHistory, readsCard, hasRemote }: StyleOffer,
): readonly DrawnStyle[] =>
  stylesOf(subject).filter((style) => {
    if (style === 'full') return readsCard
    if (style === 'remote') return hasRemote
    return style !== 'chart' || !chartsHistory(subject) || readsHistory
  })

const PREFERRED: readonly DrawnStyle[] = ['control', 'image', 'chart', 'simple']

/** The style a device is added with: its commands, else more than its state where there is more. */
export const firstOf = (subject: StyleSubject, offered: readonly DrawnStyle[]): DrawnStyle =>
  PREFERRED.find(
    // What is so now is what these are for; their day is one more thing to choose.
    (style) => offered.includes(style) && !(style === 'chart' && mayKeepHistory(subject)),
  ) ?? 'simple'

/**
 * The style it can be drawn in: a device that changed may not have the stored one any more. The same
 * for everybody, so not what somebody would be offered.
 */
export function fittingStyle(subject: StyleSubject, style: DrawnStyle): DrawnStyle {
  const styles = stylesOf(subject)
  if (styles.includes(style)) return style
  // The keys of a remote are of a player: any other device has no style.
  if (style === 'remote') return 'simple'
  return styles.includes('control') ? 'control' : 'simple'
}

/**
 * The sizes of a style. `null` while they cannot be told: those of an alarm depend on how many modes
 * it has, with the one that turns it off; `modes` is `null` until the panel said so. Those of a card
 * depend on the kind of the device: `cardScaleOf`.
 */
export function scaleOf(
  subject: StyleSubject,
  style: DrawnStyle,
  modes: number | null,
): StyleScale | null {
  const drawn = fittingStyle(subject, style)
  if (drawn === 'full') return null
  if (drawn === 'remote') return REMOTE
  if (drawn === 'chart' && isCharted(subject)) return CHART[subject]
  if (drawn === 'image' && isPictured(subject)) return IMAGE[subject]
  if (drawn === 'simple' || isWatched(subject)) return SIMPLE
  if (subject !== 'alarm') return CONTROL[subject]
  if (modes === null) return null
  return modes > MODES_IN_ROW ? MANY_MODES : FEW_MODES
}

/** The widgets that are of one thing, whatever their device is, and those that have none. */
const OWN_SUBJECT: Readonly<Partial<Record<string, StyleSubject>>> = {
  'sensor-chart': 'reading',
  battery: 'battery',
  camera: 'camera',
  energy: 'energy',
  weather: 'weather',
  room: 'room',
  'room-lights': 'lamps',
}

/** `null` = what its device is says it. */
export const ownSubjectOf = ({ widgetId }: DashboardWidget): StyleSubject | null =>
  OWN_SUBJECT[widgetId] ?? null

/**
 * The style a widget of the catalogue starts with, `null` for one that has none. What only its device
 * can say (a player) starts with its commands: `fittingStyle` draws what the device has.
 */
export function startStyleOf(widget: DashboardWidget): DrawnStyle | null {
  if (!canHaveStyle(widget)) return null
  const own = ownSubjectOf(widget)
  return own === null ? 'control' : firstOf(own, stylesOf(own))
}

const NO_SIZES: readonly GridSize[] = []

const allOf = (scales: readonly StyleScale[]): readonly GridSize[] =>
  scales
    .flatMap(({ sizes }) => sizes)
    .filter((one, at, all) => all.findIndex(({ w, h }) => w === one.w && h === one.h) === at)

const ALL: Readonly<Record<DrawnStyle, readonly GridSize[]>> = {
  simple: SIMPLE.sizes,
  control: allOf([...Object.values(OF_DEVICE), FEW_MODES, MANY_MODES]),
  chart: allOf(Object.values(CHART)),
  image: COVER.sizes,
  full: CARD_SIZES,
  remote: REMOTE.sizes,
}

/**
 * The sizes the style of a widget has for one device or another, and none for a widget without a
 * style. For a layout that is worked out from another one: it is worked out before any device is
 * read, and the same for everybody.
 */
export function sizesOfStyle(widget: DashboardWidget): readonly GridSize[] {
  const style = drawnStyleOf(widget)
  if (style === null) return NO_SIZES
  const own = ownSubjectOf(widget)
  return (own && scaleOf(own, style, null)?.sizes) ?? ALL[style]
}
