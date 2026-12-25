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
  ClosedRow,
  DrawnBlock,
  NotificationBlockKind,
  SpokenLine,
} from './notification-block.js'
import {
  type BlockMoreWords,
  type BlockPages,
  cutText,
  plainMore,
} from './notification-block-pages.js'
import {
  NotificationListBlockSchema,
  notificationListBlockKind,
} from './notification-block-list.js'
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
export const NOTIFICATION_BLOCKS_SENT_LIMITS = { characters: 512 * 1024, values: 64 * 1024 }

export const NotificationBlockSchema = z.discriminatedUnion('kind', [NotificationListBlockSchema])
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
type BlockKinds = {
  readonly [Kind in BlockKindName]: NotificationBlockKind<
    Extract<NotificationBlock, { kind: Kind }>
  >
}

/** THE table: how each kind is drawn and said. */
const BLOCK_KINDS: BlockKinds = { list: notificationListBlockKind }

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

const drawBlock = (block: NotificationBlock, head: string, pages: BlockPages): DrawnBlock =>
  BLOCK_KINDS[block.kind].draw(block, head, pages)

function fits(drawn: readonly DrawnBlock[]): boolean {
  const points = drawn.reduce(
    (sum, block) => sum + block.points,
    CARD_POINTS + BLOCK_GAP_POINTS * (drawn.length - 1),
  )
  return points <= (drawn.some((block) => block.paged) ? MAX_PAGED_POINTS : MAX_PLAIN_POINTS)
}

/**
 * The blocks as one content, each with its first `keep` rows, or null when no page size makes them
 * fit the notification's height.
 */
function draftOf(
  blocks: readonly NotificationBlock[],
  keep: number,
  more: BlockMoreWords,
): NotificationContentDraft | null {
  for (let perPage = NOTIFICATION_BLOCK_MAX_ROWS_PER_PAGE; perPage >= 1; perPage -= 1) {
    const drawn = blocks.map((block, at) => drawBlock(block, `b${at}`, { perPage, keep, more }))
    if (!fits(drawn)) continue
    return {
      tree: { kind: 'column', space: 'xl', pad: 'l', children: drawn.map((block) => block.node) },
      data: {
        records: Object.assign({}, ...drawn.map((block) => block.records)),
        collections: Object.assign({}, ...drawn.map((block) => block.collections)),
      },
    }
  }
  return null
}

function drawKeeping(
  blocks: readonly NotificationBlock[],
  keep: number,
  more: BlockMoreWords,
): NotificationContentVerdict {
  const draft = draftOf(blocks, keep, more)
  return draft === null
    ? { ok: false, reason: 'blocks-too-tall', detail: 'blocks' }
    : judgeNotificationContent(draft)
}

/**
 * The blocks drawn with as many rows as one content holds: all of them up to the rows a paged list
 * may have, fewer when their texts are heavier than a content may weigh. The same bound for every
 * block, so a short one beside a long one stays whole.
 */
function drawWhatFits(
  blocks: readonly NotificationBlock[],
  more: BlockMoreWords,
): NotificationContentVerdict {
  const longest = Math.max(1, ...blocks.map((block) => BLOCK_KINDS[block.kind].rows(block)))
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
  | (Extract<NotificationContentVerdict, { ok: true }> & { readonly blocks: NotificationBlocks })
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
  if (unknown >= 0) return { ok: false, reason: 'unknown-block', detail: `blocks.${unknown}.kind` }
  const parsed = NotificationBlocksSchema.safeParse(blocks)
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.map(String) ?? []
    return { ok: false, reason: 'bad-shape', detail: ['blocks', ...path].join('.') }
  }
  const trimmed = parsed.data.map((block) => BLOCK_KINDS[block.kind].trim(block))
  const judged = drawWhatFits(trimmed, more)
  return judged.ok ? { ...judged, blocks: trimmed } : judged
}

/** The longest text {@link notificationBlocksText} answers when asked for no other. */
export const NOTIFICATION_BLOCKS_TEXT_MAX = 2000

/**
 * The blocks as plain text, for a destination that draws nothing. Cut at a whole line, and closed
 * like the drawing with `more` of the rows left out.
 */
export function notificationBlocksText(
  blocks: readonly NotificationBlock[],
  max: number = NOTIFICATION_BLOCKS_TEXT_MAX,
  more: BlockMoreWords = plainMore,
): string {
  const lines = blocks.flatMap((block, at): readonly SpokenLine[] =>
    BLOCK_KINDS[block.kind]
      .say(block)
      .map((line, first) => (at > 0 && first === 0 ? { ...line, apart: true } : line)),
  )
  const join = (said: string, line: SpokenLine): string =>
    said === '' ? line.text : `${said}${line.apart === true ? '\n\n' : '\n'}${line.text}`
  let left = lines.filter((line) => line.row === true).length
  // The words are the longest at the largest number, so this room is enough for every other.
  const room = max - more(left).length - 1
  let whole = ''
  let kept = ''
  for (const line of lines) {
    whole = join(whole, line)
    if (whole.length > room) {
      if (whole.length > max) return `${kept}\n${more(left)}`.trim()
      continue
    }
    kept = whole
    if (line.row === true) left -= 1
  }
  return whole
}

/** The lines a phone shows of a closed notification, and what fits on one of them. */
export const NOTIFICATION_CLOSED_LINES = 4
export const NOTIFICATION_CLOSED_LINE_MAX = 44
const CLOSED_SECTION_MAX = 18
/** However long the rest of the line is, this much of a row's title is said. */
const CLOSED_TITLE_MIN = 12

/** What a closed notification says of its blocks; its title is the message's own. */
export const NotificationClosedLinesSchema = z.object({
  total: z.number().int().nonnegative(),
  noun: z.string().optional(),
  body: z.string(),
})
export type NotificationClosedLines = z.infer<typeof NotificationClosedLinesSchema>

const URGENCY = { danger: 0, warning: 1 } as const
const urgencyOf = ({ urgency }: ClosedRow): number => (urgency === undefined ? 2 : URGENCY[urgency])

function closedLine(row: ClosedRow): string {
  const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
  const section =
    row.section === undefined ? undefined : cutText(oneLine(row.section), CLOSED_SECTION_MAX)
  const around = [section, row.before, row.after].filter((part) => part !== undefined)
  const left = NOTIFICATION_CLOSED_LINE_MAX - around.reduce((sum, part) => sum + part.length + 1, 0)
  const title = cutText(oneLine(row.title), Math.max(left, CLOSED_TITLE_MIN))
  const line = [section, row.before, title, row.after].filter((part) => part !== undefined)
  return cutText(oneLine(line.join(' ')), NOTIFICATION_CLOSED_LINE_MAX)
}

/**
 * The blocks as the few lines a phone shows of a notification nobody opened: the urgent rows first,
 * then the others in their order, and how many are not said. For a destination that DRAWS the
 * blocks; one that does not gets {@link notificationBlocksText}, whole.
 */
export function notificationBlocksClosed(
  blocks: readonly NotificationBlock[],
  more: BlockMoreWords = plainMore,
): NotificationClosedLines {
  const closed = blocks.map((block, at) => BLOCK_KINDS[block.kind].close(block, at === 0))
  const total = closed.reduce((sum, block) => sum + block.total, 0)
  const [noun, ...others] = new Set(closed.map((block) => block.noun))
  // `toSorted` is stable: rows of the same urgency keep their order.
  const rows = closed.flatMap((block) => block.rows).toSorted((a, b) => urgencyOf(a) - urgencyOf(b))
  const all = total <= NOTIFICATION_CLOSED_LINES && rows.length === total
  const shown = rows.slice(0, all ? NOTIFICATION_CLOSED_LINES : NOTIFICATION_CLOSED_LINES - 1)
  const left = total - shown.length
  return {
    total,
    ...(noun === undefined || others.length > 0 ? {} : { noun }),
    body: [...shown.map(closedLine), ...(left > 0 ? [more(left)] : [])].join('\n'),
  }
}

/** The number as a word of its own: "5" is in "5 events" and not in "15" or "5.2". */
const holdsNumber = (text: string, value: number): boolean =>
  new RegExp(`(?<!\\d|\\d[.,:])${value}(?!\\d|[.,:]\\d)`).test(text)

/** A closed notification: the sender's title with the total, and the lines. */
export interface ClosedNotificationText {
  readonly title?: string
  readonly body: string
}

export function closedNotificationText(
  title: string | undefined,
  { total, noun, body }: NotificationClosedLines,
): ClosedNotificationText {
  if (title === undefined || title.trim() === '') return { body }
  if (total <= 1 || holdsNumber(title, total)) return { title, body }
  return { title: `${title} \u00B7 ${total}${noun === undefined ? '' : ` ${noun}`}`, body }
}
