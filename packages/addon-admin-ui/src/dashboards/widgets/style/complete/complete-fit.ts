/**
 * What of a device fits a widget: in the order of `partsOf` each part takes the height it needs, and
 * one there is no room for is left out, never cut. Pure.
 */
import type { CompletePart, Press } from './complete-parts'

/** Sizes in px, as the parts are drawn. */
export const PART_GAP_PX = 12
export const COLUMN_GAP_PX = 22
export const PRESS_GAP_PX = 8
const LABEL_PX = 22
const CONTROL_PX = 44
const FACT_ROW_PX = 24
const STATES_PX = 70
const LINE_PX = 78
const MODES_PX = 112
const FLOW_PX = 92
const SWEEP_PX = 220
/** A second chart is worth its place only when it can be read. */
const NEXT_LINE_PX = 110
/** The icon of a button, what is around its words, and one of their letters. */
const PRESS_FRAME_PX = 50
const WORD_FRAME_PX = 24
const LETTER_PX = 7.8
const FACT_FRAME_PX = 36
const FACT_LETTER_PX = 7
const MOST_FACT_ROWS = 3

/** In rows, each as full as it can be, in the order they come. */
export function packedRows<T>(
  items: readonly T[],
  widthOf: (item: T) => number,
  width: number,
  gap: number,
): readonly (readonly T[])[] {
  return items.reduce<readonly (readonly T[])[]>((rows, item) => {
    const last = rows.at(-1)
    const used = last?.reduce((sum, one) => sum + widthOf(one) + gap, 0) ?? 0
    return last && used + widthOf(item) <= width
      ? [...rows.slice(0, -1), [...last, item]]
      : [...rows, [item]]
  }, [])
}

export const pressWords = (press: Press): string => {
  if (press.from === 'detail') return press.control.label.text
  return press.part.type === 'action' ? press.part.label.text : press.part.turnOn.label.text
}

const pressRows = (presses: readonly Press[], width: number) =>
  packedRows(
    presses,
    (press) => PRESS_FRAME_PX + pressWords(press).length * LETTER_PX,
    width,
    PRESS_GAP_PX,
  )

export { pressRows }

/** Whether words fit beside each other as buttons without an icon, each as wide as the longest. */
export const wordsFit = (words: readonly string[], width: number): boolean => {
  const longest = Math.max(...words.map(({ length }) => length))
  const each = WORD_FRAME_PX + longest * LETTER_PX
  return words.length * each + (words.length - 1) * PRESS_GAP_PX <= width
}

export const factRows = <T extends { readonly text: { readonly text: string } }>(
  facts: readonly T[],
  width: number,
): readonly (readonly T[])[] =>
  packedRows(
    facts,
    ({ text }) => FACT_FRAME_PX + text.text.length * FACT_LETTER_PX,
    width,
    PRESS_GAP_PX,
  ).slice(0, MOST_FACT_ROWS)

const rowsPx = (rows: number, each: number, gap: number): number => rows * each + (rows - 1) * gap

/** The least height a part is drawn at. */
export function partPx(part: CompletePart, width: number): number {
  switch (part.type) {
    case 'playing':
    case 'transport':
      return CONTROL_PX
    case 'alarm':
      return MODES_PX
    case 'flow':
      return FLOW_PX
    case 'sweep':
      return SWEEP_PX
    case 'facts':
      return rowsPx(factRows(part.facts, width).length, FACT_ROW_PX, PRESS_GAP_PX / 2)
    case 'presses':
      return LABEL_PX + rowsPx(pressRows(part.presses, width).length, CONTROL_PX, PRESS_GAP_PX)
    case 'history': {
      if (!part.main) return LABEL_PX + NEXT_LINE_PX
      const isLine = typeof part.series === 'string' || part.series.kind === 'gauge'
      return LABEL_PX + (isLine ? LINE_PX : STATES_PX)
    }
    default:
      return LABEL_PX + CONTROL_PX
  }
}

/** How much taller than it needs to be each of its rows is, beside something that takes the rest. */
const SPARE_ROW_PX = 20
/** What keeps its height, whatever is left. */
const isFixed = ({ type }: CompletePart): boolean =>
  type === 'facts' || type === 'sweep' || type === 'typed' || type === 'playing'

/** `null`: as tall as there is room. */
export function mostPx(part: CompletePart, column: Column, width: number): number | null {
  if (isFixed(part)) return partPx(part, width)
  if (column.spreads || isTall(part)) return null
  const rows = part.type === 'presses' ? pressRows(part.presses, width).length : 1
  return partPx(part, width) + rows * SPARE_ROW_PX
}

/** What takes the height that is left. */
const isTall = ({ type }: CompletePart): boolean => type === 'history' || type === 'alarm'

export interface Column {
  readonly parts: readonly CompletePart[]
  /** Nothing in it takes the height that is left: its controls share it. */
  readonly spreads: boolean
}
export interface Room {
  readonly width: number
  readonly height: number
}

interface Filling {
  readonly parts: readonly CompletePart[]
  /** What is left, with the gap the next part needs over it. */
  readonly left: number
}
const empty = ({ height }: Room): Filling => ({ parts: [], left: height + PART_GAP_PX })

/** `null` = there is no room for it. */
function withPart(filling: Filling, part: CompletePart, width: number): Filling | null {
  const left = filling.left - partPx(part, width) - PART_GAP_PX
  return left < 0 ? null : { parts: [...filling.parts, part], left }
}

const columnOf = (parts: readonly CompletePart[]): Column => ({
  parts,
  spreads: !parts.some(isTall),
})

/** What stands under the history of a wide one, where there is room for it. */
const isBeside = (part: CompletePart): boolean =>
  part.type === 'history' ||
  part.type === 'facts' ||
  (part.type === 'presses' && part.of === 'timer')

function inOne(parts: readonly CompletePart[], room: Room): readonly Column[] {
  const all = parts.reduce<Filling>(
    (filling, part) => withPart(filling, part, room.width) ?? filling,
    empty(room),
  )
  return [columnOf(all.parts)]
}

type Side = 'left' | 'right'
const LEFT: readonly Side[] = ['left']
const LEFT_FIRST: readonly Side[] = ['left', 'right']
const RIGHT_FIRST: readonly Side[] = ['right', 'left']

/** Controls that need less of the height than this would be stretched beside a history. */
const LEAST_FULL = 0.5

/** One column, or two with the history at the right where there are controls for the left one. */
export function fitParts(
  parts: readonly CompletePart[],
  room: Room,
  wide: boolean,
): readonly Column[] {
  const main = parts.find((part) => part.type === 'history' && part.main)
  if (!wide || main === undefined || parts.every(isBeside)) return inOne(parts, room)
  const width = (room.width - COLUMN_GAP_PX) / 2
  const right = withPart(empty(room), main, width)
  if (!right) return inOne(parts, room)
  const both = parts
    .filter((part) => part !== main)
    .reduce(
      (columns, part) => {
        // A further chart, the last of all, never takes from the height of the main one.
        const sides = part.type === 'history' ? LEFT : isBeside(part) ? RIGHT_FIRST : LEFT_FIRST
        for (const side of sides) {
          const next = withPart(columns[side], part, width)
          if (next) return { ...columns, [side]: next }
        }
        return columns
      },
      { left: empty(room), right },
    )
  const left = columnOf(both.left.parts)
  const isThin = left.spreads && both.left.left > room.height * LEAST_FULL
  return isThin ? inOne(parts, room) : [left, columnOf(both.right.parts)]
}
