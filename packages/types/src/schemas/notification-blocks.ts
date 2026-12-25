/**
 * The blocks of a notification (planning#1607): what an addon or an outside sender hands the hub to
 * be drawn when its notification is expanded. A bounded, ordered list of plain data, discriminated
 * on `kind`; the sender draws nothing. The hub turns it into the content vocabulary the released
 * renderers draw, and into text for a destination that draws nothing.
 *
 * A new kind is one schema in {@link NotificationBlockSchema} and one entry in {@link BLOCK_KINDS}.
 */
import { z } from 'zod'
import type { DrawnBlock, NotificationBlockKind, SpokenLine } from './notification-block.js'
import { type BlockMoreWords, type BlockPages, plainMore } from './notification-block-pages.js'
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
