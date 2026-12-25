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
import {
  NotificationListBlockSchema,
  notificationListBlockKind,
} from './notification-block-list.js'
import {
  boundNotificationDraft,
  judgeNotificationContent,
  type NotificationContentDraft,
  type NotificationContentVerdict,
} from './notification-content.js'

/** The most blocks one notification holds. */
export const NOTIFICATION_MAX_BLOCKS = 4

export const NotificationBlockSchema = z.discriminatedUnion('kind', [NotificationListBlockSchema])
export type NotificationBlock = z.infer<typeof NotificationBlockSchema>
export const NotificationBlocksSchema = z
  .array(NotificationBlockSchema)
  .min(1)
  .max(NOTIFICATION_MAX_BLOCKS)
export type NotificationBlocks = z.infer<typeof NotificationBlocksSchema>

type BlockKindName = NotificationBlock['kind']
type BlockKinds = {
  readonly [Kind in BlockKindName]: NotificationBlockKind<
    Extract<NotificationBlock, { kind: Kind }>
  >
}

/** THE table: how each kind is drawn and said. */
const BLOCK_KINDS: BlockKinds = { list: notificationListBlockKind }

/** Rows per page: as many as fit, between these two. */
export const NOTIFICATION_BLOCK_MAX_ROWS_PER_PAGE = 6
export const NOTIFICATION_BLOCK_MIN_ROWS_PER_PAGE = 2
/**
 * The tallest the phone draws an area, in points: past the first it drops every pager, past the
 * second it clips an area that has none.
 */
const MAX_PAGED_POINTS = 560
const MAX_PLAIN_POINTS = 360
/** The padding of the card, and the gap between two blocks. */
const CARD_POINTS = 24
const BLOCK_GAP_POINTS = 16

const drawBlock = (block: NotificationBlock, head: string, rows: number): DrawnBlock =>
  BLOCK_KINDS[block.kind].draw(block, head, rows)

function fits(drawn: readonly DrawnBlock[]): boolean {
  const points = drawn.reduce(
    (sum, block) => sum + block.points,
    CARD_POINTS + BLOCK_GAP_POINTS * (drawn.length - 1),
  )
  return points <= (drawn.some((block) => block.paged) ? MAX_PAGED_POINTS : MAX_PLAIN_POINTS)
}

/** The blocks as one content, or null when no page size makes them fit the notification's height. */
export function notificationBlocksDraft(
  blocks: readonly NotificationBlock[],
): NotificationContentDraft | null {
  for (
    let rows = NOTIFICATION_BLOCK_MAX_ROWS_PER_PAGE;
    rows >= NOTIFICATION_BLOCK_MIN_ROWS_PER_PAGE;
    rows -= 1
  ) {
    const drawn = blocks.map((block, at) => drawBlock(block, `b${at}`, rows))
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
 * drawn, and judged as any content. The refusal words are the content's.
 */
export function judgeNotificationBlocks(blocks: unknown): NotificationBlocksVerdict {
  const bounded = boundNotificationDraft(blocks)
  if (bounded !== null) return { ok: false, ...bounded }
  const unknown = Array.isArray(blocks) ? unknownBlockAt(blocks) : -1
  if (unknown >= 0) return { ok: false, reason: 'unknown-block', detail: `blocks.${unknown}.kind` }
  const parsed = NotificationBlocksSchema.safeParse(blocks)
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.map(String) ?? []
    return { ok: false, reason: 'bad-shape', detail: ['blocks', ...path].join('.') }
  }
  const draft = notificationBlocksDraft(parsed.data)
  if (draft === null) return { ok: false, reason: 'blocks-too-tall', detail: 'blocks' }
  const judged = judgeNotificationContent(draft)
  return judged.ok ? { ...judged, blocks: parsed.data } : judged
}

/** The longest text {@link notificationBlocksText} answers when asked for no other. */
export const NOTIFICATION_BLOCKS_TEXT_MAX = 2000

/**
 * The blocks as plain text, for a destination that draws nothing. Cut at a whole line, with the
 * number of rows left out.
 */
export function notificationBlocksText(
  blocks: readonly NotificationBlock[],
  max: number = NOTIFICATION_BLOCKS_TEXT_MAX,
): string {
  const lines = blocks.flatMap((block, at): readonly SpokenLine[] =>
    BLOCK_KINDS[block.kind]
      .say(block)
      .map((line, first) => (at > 0 && first === 0 ? { ...line, apart: true } : line)),
  )
  const join = (said: string, line: SpokenLine): string =>
    said === '' ? line.text : `${said}${line.apart === true ? '\n\n' : '\n'}${line.text}`
  const whole = lines.reduce(join, '')
  if (whole.length <= max) return whole
  let kept = ''
  let left = lines.filter((line) => line.row === true).length
  for (const line of lines) {
    const next = join(kept, line)
    // Room for "\n+NNN" at the end.
    if (next.length > max - 5) break
    kept = next
    if (line.row === true) left -= 1
  }
  return `${kept}\n+${left}`.trim()
}
