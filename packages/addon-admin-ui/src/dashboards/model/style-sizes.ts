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
import type { GridSize } from './layout'

/** The styles this version draws. A widget with another one is drawn as one without. */
const DRAWN_STYLES = [
  'simple',
  'control',
  'chart',
  'image',
] as const satisfies readonly DashboardWidgetStyle[]
export type DrawnStyle = (typeof DRAWN_STYLES)[number]

/** The widgets that can have a style: each is of one device. */
const STYLED_WIDGETS: ReadonlySet<string> = new Set([
  'device-tile',
  'scene-button',
  'media-player',
  'sensor-chart',
  'battery',
  'camera',
])

export const canHaveStyle = ({ source, widgetId }: DashboardWidget): boolean =>
  source === 'core' && STYLED_WIDGETS.has(widgetId)

/** `null` = drawn as before there were styles. */
export function drawnStyleOf(widget: DashboardWidget): DrawnStyle | null {
  if (!canHaveStyle(widget)) return null
  const style = widgetStyleOf(widget.look)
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
  /** Its picture, and the live view behind it: the widget of a camera, not a tile of one. */
  | 'camera'
  /** A player this person may only look at. */
  | 'playing'
  /** Nothing to command, or nothing that fits a tile. */
  | 'other'

export interface StyleScale {
  /** From the smallest to the largest. */
  readonly sizes: readonly GridSize[]
  /** The size it is added with. */
  readonly start: GridSize
}

const size = (w: number, h: number): GridSize => ({ w, h })

const SIMPLE: StyleScale = {
  sizes: [size(1, 1), size(2, 1), size(3, 1), size(4, 1)],
  start: size(2, 1),
}

const DIMMED: StyleScale = {
  sizes: [size(1, 1), size(2, 1), size(4, 1), size(2, 2), size(2, 3), size(4, 2)],
  start: size(2, 3),
}

/** What has nothing to command. */
type Watched = 'reading' | 'battery' | 'camera' | 'playing' | 'other'
const CONTROL: Readonly<Record<Exclude<StyleSubject, 'alarm' | Watched>, StyleScale>> = {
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

const CHART = { climate: TREND, reading: TREND, battery: LEVEL } as const satisfies Partial<
  Record<StyleSubject, StyleScale>
>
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

const isWatched = (subject: StyleSubject): subject is Watched =>
  !(subject in CONTROL) && subject !== 'alarm'

/** The styles a device can be drawn in, in the order they are offered; never none. */
export function stylesOf(subject: StyleSubject): readonly DrawnStyle[] {
  if (subject === 'scene') return ['control']
  return [
    'simple',
    ...(isWatched(subject) ? [] : ['control' as const]),
    ...(isCharted(subject) ? ['chart' as const] : []),
    ...(isPictured(subject) ? ['image' as const] : []),
  ]
}

export interface StyleOffer {
  /** The hub gives the history of a device to this person. The bar of a battery needs none. */
  readonly readsHistory: boolean
}

/** The styles one person can choose for a device: none that would only say it is not for them. */
export const offeredStyles = (
  subject: StyleSubject,
  { readsHistory }: StyleOffer,
): readonly DrawnStyle[] =>
  stylesOf(subject).filter((style) => style !== 'chart' || subject === 'battery' || readsHistory)

const PREFERRED: readonly DrawnStyle[] = ['control', 'chart', 'image', 'simple']

/** The style a device is added with: its commands, else more than its state where there is more. */
export const firstOf = (offered: readonly DrawnStyle[]): DrawnStyle =>
  PREFERRED.find((style) => offered.includes(style)) ?? 'simple'

/**
 * The style it can be drawn in: a device that changed may not have the stored one any more. The same
 * for everybody, so not what somebody would be offered.
 */
export function fittingStyle(subject: StyleSubject, style: DrawnStyle): DrawnStyle {
  const styles = stylesOf(subject)
  if (styles.includes(style)) return style
  return styles.includes('control') ? 'control' : 'simple'
}

/**
 * The sizes of a style. `null` while they cannot be told: those of an alarm depend on how many modes
 * it has, with the one that turns it off; `modes` is `null` until the panel said so.
 */
export function scaleOf(
  subject: StyleSubject,
  style: DrawnStyle,
  modes: number | null,
): StyleScale | null {
  const drawn = fittingStyle(subject, style)
  if (drawn === 'chart' && isCharted(subject)) return CHART[subject]
  if (drawn === 'image' && isPictured(subject)) return IMAGE[subject]
  if (drawn === 'simple' || isWatched(subject)) return SIMPLE
  if (subject !== 'alarm') return CONTROL[subject]
  if (modes === null) return null
  return modes > MODES_IN_ROW ? MANY_MODES : FEW_MODES
}

const NO_SIZES: readonly GridSize[] = []

const allOf = (scales: readonly StyleScale[]): readonly GridSize[] =>
  scales
    .flatMap(({ sizes }) => sizes)
    .filter((one, at, all) => all.findIndex(({ w, h }) => w === one.w && h === one.h) === at)

const ALL: Readonly<Record<DrawnStyle, readonly GridSize[]>> = {
  simple: SIMPLE.sizes,
  control: allOf([...Object.values(CONTROL), FEW_MODES, MANY_MODES]),
  chart: allOf(Object.values(CHART)),
  image: COVER.sizes,
}

/**
 * The sizes the style of a widget has for one device or another, and none for a widget without a
 * style. For a layout that is worked out from another one: it is worked out before any device is
 * read, and the same for everybody.
 */
export function sizesOfStyle(widget: DashboardWidget): readonly GridSize[] {
  const style = drawnStyleOf(widget)
  if (style === null) return NO_SIZES
  // These two are of one thing only, which has sizes of its own.
  if (style === 'chart' && widget.widgetId === 'battery') return LEVEL.sizes
  return style === 'image' && widget.widgetId === 'camera' ? VIEW.sizes : ALL[style]
}
