/**
 * The blocks of a notification (planning#1607): what an addon or an outside sender hands the hub to
 * be drawn when its notification is expanded. A bounded, ordered list of plain data, discriminated
 * on `kind`; the sender draws nothing. The hub turns it into the content vocabulary the released
 * renderers draw, and into text for a destination that draws nothing.
 *
 * A new kind is one schema in {@link NotificationBlockSchema} and one entry in {@link BLOCK_KINDS}.
 */
import { z } from 'zod'
import type {
  BlockWithin,
  ClosedBlock,
  ClosedRow,
  DrawnBlock,
  NotificationBlockKind,
  SaidSection,
} from './notification-block.js'
import {
  addKnown,
  type BlockMoreWords,
  type BlockPages,
  type ClosedMoreWords,
  cutText,
  plainMore,
  urgencyRankOf,
} from './notification-block-pages.js'
import {
  NotificationFiguresBlockSchema,
  notificationFiguresBlockKind,
} from './notification-block-figures.js'
import {
  NotificationListBlockSchema,
  notificationListBlockKind,
} from './notification-block-list.js'
import {
  NotificationStepsBlockSchema,
  notificationStepsBlockKind,
} from './notification-block-steps.js'
import {
  boundNotificationDraft,
  judgeNotificationContent,
  NOTIFICATION_CONTENT_PAGED_MAX_ROWS,
  type NotificationContentDraft,
  type NotificationContentVerdict,
} from './notification-content.js'

/** The most blocks one notification holds. */
export const NOTIFICATION_MAX_BLOCKS = 4

/**
 * What blocks may be SENT with, against abuse. The drawing holds far less
 * (`NOTIFICATION_CONTENT_MAX_BYTES`, and `NOTIFICATION_CONTENT_PAGED_MAX_ROWS` a list) and is cut to
 * it, never refused for it.
 */
export const NOTIFICATION_BLOCKS_SENT_LIMITS = {
  characters: 512 * 1024,
  values: 64 * 1024,
}

export const NotificationBlockSchema = z.discriminatedUnion('kind', [
  NotificationListBlockSchema,
  NotificationFiguresBlockSchema,
  NotificationStepsBlockSchema,
])
export type NotificationBlock = z.infer<typeof NotificationBlockSchema>
export const NotificationBlocksSchema = z
  .array(NotificationBlockSchema)
  .min(1)
  .max(NOTIFICATION_MAX_BLOCKS)
export type NotificationBlocks = z.infer<typeof NotificationBlocksSchema>

/**
 * Blocks as a door takes them: checked only for being an array, because `judgeNotificationBlocks`
 * bounds them before it parses them and refuses them by name.
 */
export const NotificationBlocksFieldSchema = z.custom<NotificationBlocks>(
  (value) => Array.isArray(value),
  { message: 'blocks must be an array' },
)

type BlockKindName = NotificationBlock['kind']
type BlockByKind = {
  [Kind in BlockKindName]: Extract<NotificationBlock, { kind: Kind }>
}
type BlockKinds = {
  readonly [Kind in BlockKindName]: NotificationBlockKind<BlockByKind[Kind]>
}
/** A block whose kind the compiler follows into {@link BLOCK_KINDS}. */
type BlockOf<Kind extends BlockKindName> = {
  [Own in Kind]: { readonly kind: Own } & BlockByKind[Own]
}[Kind]

/** THE table: how each kind is drawn and said. */
const BLOCK_KINDS: BlockKinds = {
  list: notificationListBlockKind,
  figures: notificationFiguresBlockKind,
  steps: notificationStepsBlockKind,
}

/** Rows per page: as many as fit, from this one down. */
export const NOTIFICATION_BLOCK_MAX_ROWS_PER_PAGE = 6
/**
 * The tallest the phone draws an area, in points: past the first it drops every pager, past the
 * second it clips an area that has none.
 */
const MAX_PAGED_POINTS = 560
const MAX_PLAIN_POINTS = 360
/** The padding of the card, and the gap between two blocks. */
const CARD_POINTS = 24
const BLOCK_GAP_POINTS = 16

const drawBlock = <Kind extends BlockKindName>(
  block: BlockOf<Kind>,
  head: string,
  pages: BlockPages,
): DrawnBlock => BLOCK_KINDS[block.kind].draw(block, head, pages)
const rowsOf = <Kind extends BlockKindName>(block: BlockOf<Kind>): number =>
  BLOCK_KINDS[block.kind].rows(block)
const sayBlock = <Kind extends BlockKindName>(block: BlockOf<Kind>): readonly SaidSection[] =>
  BLOCK_KINDS[block.kind].say(block)
const closeBlock = <Kind extends BlockKindName>(
  block: BlockOf<Kind>,
  leads: boolean,
): ClosedBlock => BLOCK_KINDS[block.kind].close(block, leads)
const blockWithin = <Kind extends BlockKindName>(
  block: BlockOf<Kind>,
  max: number,
): BlockWithin<NotificationBlock> => BLOCK_KINDS[block.kind].within(block, max)

/** Whether the phone draws these blocks, one under the other, without cutting the area. */
export function notificationDrawingFits(
  drawn: readonly Pick<DrawnBlock, 'points' | 'paged'>[],
): boolean {
  const points = drawn.reduce(
    (sum, block) => sum + block.points,
    CARD_POINTS + BLOCK_GAP_POINTS * (drawn.length - 1),
  )
  return points <= (drawn.some((block) => block.paged) ? MAX_PAGED_POINTS : MAX_PLAIN_POINTS)
}

/** What of the blocks is drawn. */
interface Drawing {
  /** The most rows of each. */
  readonly keep: number
  readonly compact: boolean
  readonly more: BlockMoreWords
}

/** A drawing, and whether the phone shows all of it. */
interface DrawnDraft {
  readonly draft: NotificationContentDraft
  readonly whole: boolean
}

/**
 * The blocks as one content that fits the height of a notification. First every block turns pages,
 * of fewer and fewer rows; when that is still too tall, the pagers go, the last block's first: such
 * a block is cut to one page and closes with the number of rows it left out.
 */
function draftOf(
  blocks: readonly NotificationBlock[],
  { keep, compact, more }: Drawing,
): DrawnDraft {
  const drawn = (perPage: number, turning: number): readonly DrawnBlock[] =>
    blocks.map((block, at) =>
      drawBlock(block, `b${at}`, {
        perPage,
        keep: at < turning ? keep : Math.min(keep, perPage),
        compact,
        more,
      }),
    )
  for (let turning = blocks.length; turning >= 0; turning -= 1) {
    for (let perPage = NOTIFICATION_BLOCK_MAX_ROWS_PER_PAGE; perPage >= 1; perPage -= 1) {
      const tried = drawn(perPage, turning)
      if (notificationDrawingFits(tried)) return composed(tried, true)
    }
  }
  // One row of each, however tall: a notification is never refused for its length.
  return composed(drawn(1, 0), false)
}

function composed(drawn: readonly DrawnBlock[], fits: boolean): DrawnDraft {
  return {
    draft: {
      tree: {
        kind: 'column',
        space: 'xl',
        pad: 'l',
        children: drawn.map((block) => block.node),
      },
      data: {
        records: Object.assign({}, ...drawn.map((block) => block.records)),
        collections: Object.assign({}, ...drawn.map((block) => block.collections)),
      },
    },
    whole: fits && drawn.every((block) => block.whole),
  }
}

type DrawnVerdict =
  | (Extract<NotificationContentVerdict, { ok: true }> & Pick<DrawnDraft, 'whole'>)
  | Extract<NotificationContentVerdict, { ok: false }>

function judgeDrawn({ draft, whole }: DrawnDraft): DrawnVerdict {
  const verdict = judgeNotificationContent(draft)
  return verdict.ok ? { ...verdict, whole } : verdict
}

function drawKeeping(
  blocks: readonly NotificationBlock[],
  keep: number,
  more: BlockMoreWords,
): DrawnVerdict {
  const full = judgeDrawn(draftOf(blocks, { keep, compact: false, more }))
  return full.ok || full.reason !== 'tree-too-large'
    ? full
    : judgeDrawn(draftOf(blocks, { keep, compact: true, more }))
}

/**
 * The blocks drawn with as many rows as one content holds: all of them up to the rows a paged list
 * may have, fewer when their texts are heavier than a content may weigh. The same bound for every
 * block, so a short one beside a long one stays whole.
 */
function drawWhatFits(blocks: readonly NotificationBlock[], more: BlockMoreWords): DrawnVerdict {
  const longest = Math.max(1, ...blocks.map((block) => rowsOf(block)))
  const most = Math.min(longest, NOTIFICATION_CONTENT_PAGED_MAX_ROWS)
  let best = drawKeeping(blocks, most, more)
  if (best.ok || best.reason !== 'too-large') return best
  let fitting = 0
  let over = most
  while (over - fitting > 1) {
    const keep = Math.floor((fitting + over) / 2)
    const tried = drawKeeping(blocks, keep, more)
    if (!tried.ok && tried.reason !== 'too-large') return tried
    if (tried.ok) {
      best = tried
      fitting = keep
    } else over = keep
  }
  return best
}

/** The position of the first block of a kind this hub does not draw, or -1. */
function unknownBlockAt(blocks: readonly unknown[]): number {
  return blocks.findIndex((block) => {
    if (typeof block !== 'object' || block === null) return false
    const kind: unknown = Reflect.get(block, 'kind')
    return typeof kind === 'string' && !Object.hasOwn(BLOCK_KINDS, kind)
  })
}

export type NotificationBlocksVerdict =
  | (Extract<NotificationContentVerdict, { ok: true }> & {
      /** As they were sent: nothing of their texts is cut. */
      readonly blocks: NotificationBlocks
      /**
       * The phone shows every row and every word of them. Only then may the drawing stand for the
       * text of the message, closed or opened: any other keeps its whole text beside the drawing.
       */
      readonly whole: boolean
    })
  | Extract<NotificationContentVerdict, { ok: false }>

/**
 * THE judge of blocks from outside the hub's own code: bounded before they are read whole, parsed,
 * drawn, and judged as any content. The refusal words are the content's. However many rows they
 * hold, what fits is drawn and closes with `more` of the rows left out.
 */
export function judgeNotificationBlocks(
  blocks: unknown,
  more: BlockMoreWords = plainMore,
): NotificationBlocksVerdict {
  const bounded = boundNotificationDraft(blocks, NOTIFICATION_BLOCKS_SENT_LIMITS)
  if (bounded !== null) return { ok: false, ...bounded }
  const unknown = Array.isArray(blocks) ? unknownBlockAt(blocks) : -1
  if (unknown >= 0)
    return {
      ok: false,
      reason: 'unknown-block',
      detail: `blocks.${unknown}.kind`,
    }
  const parsed = NotificationBlocksSchema.safeParse(blocks)
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.map(String) ?? []
    return {
      ok: false,
      reason: 'bad-shape',
      detail: ['blocks', ...path].join('.'),
    }
  }
  const judged = drawWhatFits(parsed.data, more)
  return judged.ok ? { ...judged, blocks: parsed.data } : judged
}

/** The words of the blocks, in their order, for whoever writes them as text. */
export function saidSections(
  blocks: readonly NotificationBlock[],
): readonly (readonly SaidSection[])[] {
  return blocks.map((block) => sayBlock(block))
}

/** What of the blocks travels with a message, in bytes of their JSON: it is stored for every target. */
export const NOTIFICATION_BLOCKS_CARRIED_MAX = 100_000

/**
 * The blocks a message carries to its destinations, each of which says them in its own format and
 * within its own limit (`notification-blocks-text.ts`).
 */
export const CarriedBlocksSchema = z.object({
  blocks: NotificationBlocksSchema,
  /** The rows already left out of `blocks`. */
  left: z.number().int().nonnegative(),
  /** The closing line of a cut text in the hub's language, `{{count}}` for the number. */
  more: z.string(),
  /**
   * `said`: nobody wrote a body, so `body` is these blocks as text and a destination says them its
   * own way. `own`: the sender wrote the body, and it is sent unchanged.
   */
  body: z.enum(['said', 'own']),
})
export type CarriedBlocks = z.infer<typeof CarriedBlocksSchema>

export function carriedBlocks(
  blocks: readonly NotificationBlock[],
  { more, body }: Pick<CarriedBlocks, 'more' | 'body'>,
): CarriedBlocks {
  const urgent = blocks.map((block) => blockWithin(block, 0).urgent)
  const urgentFrom = (at: number): number => urgent.slice(at).reduce((sum, own) => sum + own, 0)
  const onlyUrgent = urgentFrom(0) > NOTIFICATION_BLOCKS_CARRIED_MAX
  let room = NOTIFICATION_BLOCKS_CARRIED_MAX
  let left = 0
  // Every block has its share of what the ones before it left, so a long one hides no other. The
  // urgent rows of all of them are kept before any harmless row of one.
  const kept = blocks.flatMap((block, at): NotificationBlock[] => {
    const own = urgent[at] ?? 0
    const share = onlyUrgent ? own : Math.max(own, Math.floor(room / (blocks.length - at)))
    const within = blockWithin(
      block,
      Math.min(share, onlyUrgent ? room : room - urgentFrom(at + 1)),
    )
    room -= within.used
    left += within.left
    return within.block === undefined ? [] : [within.block]
  })
  return { blocks: kept, left, more, body }
}

/** The lines a phone shows of a closed notification, and what surely fits on one of them. */
export const NOTIFICATION_CLOSED_LINES = 4
export const NOTIFICATION_CLOSED_LINE_MAX = 36
const CLOSED_SECTION_MAX = 18
/** However long the rest of the line is, this much of a row's title is said. */
const CLOSED_TITLE_MIN = 12

/** What a closed notification says of its blocks; its title is the message's own. */
export const NotificationClosedLinesSchema = z.object({
  /** How many things the blocks list; null = their sender does not know. */
  total: z.number().int().nonnegative().nullable(),
  body: z.string(),
})
export type NotificationClosedLines = z.infer<typeof NotificationClosedLinesSchema>

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * The heading of a section in front of a row. One too long is said without what it ends with in
 * brackets, "Tomorrow" of "Tomorrow (Wed, Dec 30)": whole words rather than half a date.
 */
function closedSection(section: string): string {
  const whole = oneLine(section)
  if (whole.length <= CLOSED_SECTION_MAX) return whole
  const bracket = whole.endsWith(')') ? whole.lastIndexOf(' (') : -1
  return cutText(bracket > 0 ? whole.slice(0, bracket) : whole, CLOSED_SECTION_MAX)
}

const urgencyOf = ({ urgency }: ClosedRow): number => urgencyRankOf(urgency)

/** `max`: the characters of the lines of the screen this row may fill. */
function closedLine(row: ClosedRow, max: number): string {
  const section = row.section === undefined ? undefined : closedSection(row.section)
  const around = [section, row.before, row.after].filter((part) => part !== undefined)
  const left = max - around.reduce((sum, part) => sum + part.length + 1, 0)
  const title = cutText(oneLine(row.title), Math.max(left, CLOSED_TITLE_MIN))
  const line = [section, row.before, title, row.after].filter((part) => part !== undefined)
  return cutText(oneLine(line.join(' ')), max)
}

/**
 * The blocks as the few lines a phone shows of a notification nobody opened: the urgent rows first,
 * then the others in their order, and how many are not said. For a destination that DRAWS the
 * blocks; one that does not gets `notificationBlocksText`.
 */
export function notificationBlocksClosed(
  blocks: readonly NotificationBlock[],
  more: ClosedMoreWords = plainMore,
): NotificationClosedLines {
  const closed = blocks.map((block, at) => closeBlock(block, at === 0))
  const total = closed.map((block) => block.total).reduce(addKnown, 0)
  const rows = closed.flatMap((block) => block.rows)
  // `toSorted` is stable: rows of the same urgency keep their order.
  const things = rows
    .filter((row) => row.remark !== true)
    .toSorted((a, b) => urgencyOf(a) - urgencyOf(b))
  const remarks = rows.filter((row) => row.remark === true)
  if (things.length === total) {
    const whole = saidLines(things, 0)
    if (whole.length === things.length) {
      const room = NOTIFICATION_CLOSED_LINES - linesOf(whole)
      return {
        total,
        body: [...whole, ...saidLines(remarks, 0, room)].join('\n'),
      }
    }
  }
  const said = saidLines(things, 1)
  return {
    total,
    body: [...said, more(total === null ? null : total - said.length)].join('\n'),
  }
}

const heightOf = (line: string): number => Math.ceil(line.length / NOTIFICATION_CLOSED_LINE_MAX)
const linesOf = (lines: readonly string[]): number =>
  lines.reduce((sum, line) => sum + heightOf(line), 0)

/**
 * The first rows that fit the screen beside `closing` lines of the hub's own. A row takes one line.
 * Few rows leave lines free, and each may then run on to the next; so may a lone row of danger whose
 * sender wrote its line, at the cost of a row after it: the one thing that went wrong is said whole.
 */
function saidLines(
  rows: readonly ClosedRow[],
  closing: number,
  room: number = NOTIFICATION_CLOSED_LINES - closing,
): readonly string[] {
  const [first, second] = rows
  const alone = first?.urgency === 'danger' && second?.urgency !== 'danger' ? first : undefined
  const each = Math.max(1, Math.floor((room + closing) / Math.max(1, rows.length + closing)))
  const said: string[] = []
  let left = room
  for (const row of rows) {
    if (left <= 0) break
    const wanted = Math.max(each, row === alone && row.sentence === true ? 2 : 1)
    const line = closedLine(row, Math.min(wanted, left) * NOTIFICATION_CLOSED_LINE_MAX)
    said.push(line)
    left -= heightOf(line)
  }
  return said
}

/**
 * The same for a text whose drawing has no blocks to close: its first lines. What a line of it
 * stands for is not known, so nothing is counted.
 */
export function notificationTextClosed(
  text: string,
  more: ClosedMoreWords = plainMore,
): NotificationClosedLines {
  const rows = text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((title): ClosedRow => ({ title }))
  const whole = saidLines(rows, 0)
  const body = whole.length === rows.length ? whole : [...saidLines(rows, 1), more(null)]
  return { total: null, body: body.join('\n') }
}

/** A closed notification: the sender's title with the total, and the lines. */
export interface ClosedNotificationText {
  readonly title?: string
  readonly body: string
}

/** A title that holds a number of any kind gets no second one: it may be counting other things. */
export function closedNotificationText(
  title: string | undefined,
  { total, body }: NotificationClosedLines,
): ClosedNotificationText {
  if (title === undefined || title.trim() === '') return { body }
  if (total === null || total <= 1 || /\p{N}/u.test(title)) return { title, body }
  return { title: `${title} \u00B7 ${total}`, body }
}
