/**
 * calendar-month-chips — how many event chips an expanded month cell can show, pure.
 *
 * The rule: a day lists up to {@link MAX_DAY_CHIPS} chips; with more events it lists {@link COLLAPSED_CHIPS} and "+N".
 * Whatever the rule says, the chips must also FIT the row the cell really has (six-week months, small phones, large
 * text): fewer chips and "+N" — never a cut chip.
 */

/** Chips a day lists when it has this many events or fewer. */
export const MAX_DAY_CHIPS = 4
/** Chips a day lists, beside "+N", when it has more than {@link MAX_DAY_CHIPS}. */
export const COLLAPSED_CHIPS = 3

/** The day number's circle, before text scaling. */
export const DAY_NUMBER_SIZE = 24
/** Cell padding above and below, and the gap between the cell's lines. */
export const CELL_PAD = 3
export const CELL_GAP = 2

export interface CellMetrics {
  /** One chip's height, text scaling included. */
  readonly chip: number
  /** The "+N" line's height. */
  readonly more: number
  /** The day number's line. */
  readonly head: number
}

/** The line heights of a cell's content at a text scale (1 = the system default). */
export function cellMetrics(chipFontSize: number, numberFontSize: number, fontScale: number): CellMetrics {
  const line = (size: number): number => Math.ceil(size * 1.25 * fontScale)
  return { chip: line(chipFontSize), more: line(chipFontSize), head: Math.max(DAY_NUMBER_SIZE, line(numberFontSize)) }
}

export interface ChipLayout {
  /** Chips drawn. */
  readonly shown: number
  /** Events not drawn, the "+N"; 0 draws no such line. */
  readonly more: number
}

/** The chips and the "+N" a cell of `rowHeight` shows for `count` events. */
export function chipLayout(count: number, rowHeight: number, metrics: CellMetrics): ChipLayout {
  if (count <= 0) return { shown: 0, more: 0 }
  const room = rowHeight - 2 * CELL_PAD - metrics.head - CELL_GAP
  const slot = metrics.chip + CELL_GAP
  const fits = (chips: number, withMore: boolean): boolean => chips * slot + (withMore ? metrics.more + CELL_GAP : 0) <= room + CELL_GAP
  if (count <= MAX_DAY_CHIPS && fits(count, false)) return { shown: count, more: 0 }
  let shown = Math.min(count > MAX_DAY_CHIPS ? COLLAPSED_CHIPS : count - 1, count - 1)
  while (shown > 0 && !fits(shown, true)) shown -= 1
  return { shown, more: count - shown }
}
