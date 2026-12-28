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
const DRAWN_STYLES = ['simple', 'control'] as const satisfies readonly DashboardWidgetStyle[]
export type DrawnStyle = (typeof DRAWN_STYLES)[number]

/** The widgets that can have a style: each is of one device, and may command it. */
const STYLED_WIDGETS: ReadonlySet<string> = new Set(['device-tile', 'scene-button', 'media-player'])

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
  /** Nothing to command, or nothing that fits a tile: a reading, a camera. */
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

const CONTROL: Readonly<Record<Exclude<StyleSubject, 'alarm' | 'other'>, StyleScale>> = {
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

/** The styles a device can be drawn in, in the order they are offered; never none. */
export function stylesOf(subject: StyleSubject): readonly DrawnStyle[] {
  if (subject === 'scene') return ['control']
  return subject === 'other' ? ['simple'] : ['simple', 'control']
}

/** The style a widget of the device is added with: what can be commanded is. */
export const firstStyleOf = (subject: StyleSubject): DrawnStyle =>
  stylesOf(subject).includes('control') ? 'control' : 'simple'

/** The style it can be drawn in: a device that changed may not have the stored one any more. */
export const fittingStyle = (subject: StyleSubject, style: DrawnStyle): DrawnStyle =>
  stylesOf(subject).includes(style) ? style : firstStyleOf(subject)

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
  if (drawn === 'simple' || subject === 'other') return SIMPLE
  if (subject !== 'alarm') return CONTROL[subject]
  if (modes === null) return null
  return modes > MODES_IN_ROW ? MANY_MODES : FEW_MODES
}

const NO_SIZES: readonly GridSize[] = []

const ALL_CONTROLS: readonly GridSize[] = [...Object.values(CONTROL), FEW_MODES, MANY_MODES]
  .flatMap(({ sizes }) => sizes)
  .filter((one, at, all) => all.findIndex(({ w, h }) => w === one.w && h === one.h) === at)

/**
 * The sizes the style of a widget has for one device or another, and none for a widget without a
 * style. For a layout that is worked out from another one: it is worked out before any device is
 * read, and the same for everybody.
 */
export function sizesOfStyle(widget: DashboardWidget): readonly GridSize[] {
  const style = drawnStyleOf(widget)
  if (style === null) return NO_SIZES
  return style === 'simple' ? SIMPLE.sizes : ALL_CONTROLS
}
