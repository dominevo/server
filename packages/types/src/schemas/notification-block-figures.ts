/**
 * The `figures` block of a notification (planning#1609): a few big numbers side by side, each with
 * its label and, when there is one, a second line ("before 1"). It says a number its sender could
 * not measure by leaving the figure out, never as 0 (D393).
 */
import { z } from 'zod'
import type {
  BlockWithin,
  ClosedBlock,
  DrawnBlock,
  NotificationBlockKind,
  SaidSection,
} from './notification-block.js'
import {
  NOTIFICATION_LIST_MAX_TEXT,
  NotificationListToneSchema,
  NotificationWordsSchema,
} from './notification-block-list.js'
import { cutText, storedBytes } from './notification-block-pages.js'
import type {
  NotificationContentField,
  NotificationContentInk,
  NotificationContentNode,
} from './notification-content.js'
import {
  DRAWN_WIDTH,
  type DrawnWidth,
  drawnTextLines,
  drawnTextWidth,
  NOTIFICATION_TEXT_LINES_MAX,
} from './notification-text-lines.js'

/** The most figures of one block: more of them is a list. */
export const NOTIFICATION_FIGURES_MAX = 8
/** What is drawn of a figure's value, and of its label or second line. */
export const NOTIFICATION_FIGURE_MAX_VALUE = 24
export const NOTIFICATION_FIGURE_MAX_TEXT = 60

export const NotificationFigureSchema = z.strictObject({
  /** The number as it is read, with its unit: "5", "2 of 3", "3 h 20". */
  value: NotificationWordsSchema,
  /** What it counts. */
  label: NotificationWordsSchema,
  /** A quiet line under the label: the value before this one, since when. */
  detail: NotificationWordsSchema.optional(),
  /** The ink of the value. Absent = that of any text. */
  tone: NotificationListToneSchema.optional(),
})
export type NotificationFigure = z.infer<typeof NotificationFigureSchema>

export const NotificationFiguresBlockSchema = z.strictObject({
  kind: z.literal('figures'),
  /** A quiet line above them: what they were counted over. */
  title: NotificationWordsSchema.optional(),
  figures: z.array(NotificationFigureSchema).min(1).max(NOTIFICATION_FIGURES_MAX),
})
export type NotificationFiguresBlock = z.infer<typeof NotificationFiguresBlockSchema>

/** The figures on one line: all of them up to four, else two lines as even as they can be. */
const columnsOf = (count: number): number => (count <= 4 ? count : Math.ceil(count / 2))

/** What a tile measures on the phone, in points at its default text size. */
const TILE = {
  gap: 8,
  side: 4,
  above: 10,
  between: 2,
  value: 27,
  small: 15,
} as const
/** Room above and below only: on the Watch the width at the sides is the words'. */
const ROOM_NODE: NotificationContentNode = {
  kind: 'column',
  pad: 'xs',
  children: [],
}
/** The label and the second line run over two lines at most. */
const TILE_LINES = 2
/** A text of a tile shrinks to this share of its size before it is cut (the renderer's own). */
const SHRUNK = 0.5
/** The value is drawn at 22 points, the widths below are known at 17. */
const VALUE_SCALE = 22 / 17

const text = (v: string): NotificationContentField => ({ t: 'text', v })
const YES: NotificationContentField = { t: 'flag', v: true }

const tileWidth = (area: number, cols: number): number =>
  (area - TILE.gap * (cols - 1)) / cols - 2 * TILE.side

const smallLines = (words: string | undefined, width: number): number =>
  words === undefined ? 0 : drawnTextLines(words, 's', width)

/** Whether the phone shows every word of a figure, whatever text size its owner reads at. */
function isFigureWhole(figure: NotificationFigure, cols: number): boolean {
  const width = tileWidth(DRAWN_WIDTH.large, cols)
  return (
    figure.value.length <= NOTIFICATION_FIGURE_MAX_VALUE &&
    drawnTextWidth(figure.value, 'l') * VALUE_SCALE * SHRUNK <= width &&
    [figure.label, figure.detail].every(
      (words) =>
        words === undefined ||
        (words.length <= NOTIFICATION_FIGURE_MAX_TEXT &&
          smallLines(words, width / SHRUNK) <= TILE_LINES),
    )
  )
}

function tilePoints(figure: NotificationFigure, cols: number): number {
  const width = tileWidth(DRAWN_WIDTH.usual, cols)
  const small = [figure.label, figure.detail]
    .filter((words) => words !== undefined)
    .map((words) => TILE.between + Math.min(smallLines(words, width), TILE_LINES) * TILE.small)
  return 2 * TILE.above + TILE.value + small.reduce((sum, own) => sum + own, 0)
}

// `align` places a text inside its own room: without `grow` that room is 0 wide and nothing is drawn.
const smallNode = (bind: string): NotificationContentNode => ({
  kind: 'text',
  bind,
  size: 's',
  ink: 'muted',
  align: 'center',
  grow: true,
  shrink: true,
  lines: TILE_LINES,
})

function drawFigures({ title, figures }: NotificationFiguresBlock, head: string): DrawnBlock {
  const cols = columnsOf(figures.length)
  const toned = figures.some(({ tone }) => tone !== undefined)
  const detailed = figures.filter(({ detail }) => detail !== undefined).length
  const lines = Array.from({ length: Math.ceil(figures.length / cols) }, (_, line) =>
    Math.max(
      ...figures.slice(line * cols, (line + 1) * cols).map((figure) => tilePoints(figure, cols)),
    ),
  )
  const value: NotificationContentNode = {
    kind: 'text',
    bind: '$.value',
    size: 'xl',
    weight: 'semibold',
    align: 'center',
    grow: true,
    shrink: true,
    ...(toned ? { inkBind: '$.ink' } : {}),
  }
  const second = smallNode('$.detail')
  const titleLines = (width: DrawnWidth): number =>
    title === undefined ? 0 : drawnTextLines(title, 's', DRAWN_WIDTH[width])
  const above =
    title === undefined
      ? 0
      : Math.min(titleLines('usual'), NOTIFICATION_TEXT_LINES_MAX) * TILE.small + TILE.gap
  // Not paged: a list in columns does not turn pages, and the figures are few.
  const tiles: NotificationContentNode = {
    kind: 'list',
    of: `${head}.figures`,
    axis: 'column',
    space: 'm',
    cols,
    even: true,
    limit: NOTIFICATION_FIGURES_MAX,
    item: {
      kind: 'column',
      space: 'xs',
      align: 'center',
      pad: 's',
      fill: 'subtle',
      soft: true,
      grow: true,
      stretch: true,
      children: [
        ROOM_NODE,
        value,
        smallNode('$.label'),
        ...(detailed === 0
          ? []
          : detailed === figures.length
            ? [second]
            : [
                {
                  kind: 'column' as const,
                  showIf: '$.second',
                  children: [second],
                },
              ]),
        ROOM_NODE,
      ],
    },
  }
  return {
    node:
      title === undefined
        ? tiles
        : {
            kind: 'column',
            space: 'm',
            children: [
              {
                kind: 'text',
                bind: `${head}.title`,
                size: 's',
                ink: 'muted',
                lines: NOTIFICATION_TEXT_LINES_MAX,
              },
              tiles,
            ],
          },
    records:
      title === undefined
        ? {}
        : {
            [head]: { title: text(cutText(title, NOTIFICATION_LIST_MAX_TEXT)) },
          },
    collections: {
      [`${head}.figures`]: figures.map((figure) => ({
        value: text(cutText(figure.value, NOTIFICATION_FIGURE_MAX_VALUE)),
        label: text(cutText(figure.label, NOTIFICATION_FIGURE_MAX_TEXT)),
        ...(figure.detail !== undefined
          ? {
              detail: text(cutText(figure.detail, NOTIFICATION_FIGURE_MAX_TEXT)),
              second: YES,
            }
          : {}),
        ...(toned ? { ink: inkOf(figure) } : {}),
      })),
    },
    points: lines.reduce((sum, own) => sum + own, above + TILE.gap * (lines.length - 1)),
    paged: false,
    whole:
      figures.every((figure) => isFigureWhole(figure, cols)) &&
      (title?.length ?? 0) <= NOTIFICATION_LIST_MAX_TEXT &&
      titleLines('large') <= NOTIFICATION_TEXT_LINES_MAX,
  }
}

function inkOf({ tone }: NotificationFigure): NotificationContentField {
  const ink: NotificationContentInk = tone ?? 'foreground'
  return { t: 'ink', v: ink }
}

const sayFigures = ({ title, figures }: NotificationFiguresBlock): readonly SaidSection[] => [
  {
    ...(title === undefined ? {} : { heading: title }),
    rows: figures.map(({ label, value, detail }) => ({
      title: label,
      value,
      measured: true,
      ...(detail === undefined ? {} : { detail }),
    })),
  },
]

/** The figures go from the end. */
function figuresWithin(
  block: NotificationFiguresBlock,
  max: number,
): BlockWithin<NotificationFiguresBlock> {
  for (let kept = block.figures.length; kept > 0; kept -= 1) {
    const cut = { ...block, figures: block.figures.slice(0, kept) }
    const used = storedBytes(cut)
    if (used <= max) return { block: cut, left: block.figures.length - kept, used, urgent: 0 }
  }
  return { left: block.figures.length, used: 0, urgent: 0 }
}

/** Figures are not things a message lists: they add to no total, and are said when there is room. */
const closeFigures = ({ figures }: NotificationFiguresBlock): ClosedBlock => ({
  total: 0,
  rows: figures.map(({ label, value }) => ({
    title: `${label}: ${value}`,
    remark: true,
  })),
})

export const notificationFiguresBlockKind: NotificationBlockKind<NotificationFiguresBlock> = {
  rows: () => 0,
  draw: drawFigures,
  say: sayFigures,
  within: figuresWithin,
  close: closeFigures,
}
