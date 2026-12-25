/**
 * Blocks of the centre's own messages, judged and drawn in its language (planning#1607). A drawing
 * that is refused, or that threw while it was made, is a named line: the message goes out with the
 * words it has.
 */
import {
  errMsg,
  type IScopedLogger,
  type JudgedNotificationContent,
  judgeNotificationBlocks,
  type NotificationBlocks,
  notificationBlocksClosed,
  type NotificationClosedLines,
} from '@dominevo/types'
import type { NcTextCatalog } from './text-catalog.js'

/** The closing line of a list that was cut, in the language of the catalog. */
export function moreRowsWords(texts: NcTextCatalog): (left: number) => string {
  return (left) => texts.text({ key: 'blocks.more', vars: { count: String(left) } })
}

/** How the closed notification counts the rows it does not say. */
export function closedMoreWords(texts: NcTextCatalog): (left: number) => string {
  return (left) =>
    texts.text({ key: 'blocks.closedMore', count: left, vars: { count: String(left) } })
}

/** A message of the centre drawn: its content, and the lines a phone shows before it is opened. */
export interface NcDrawnMessage {
  readonly content: JudgedNotificationContent
  readonly closed: NotificationClosedLines
}

export interface DrawnContentInput {
  readonly logger: IScopedLogger
  readonly texts: NcTextCatalog
  /** The blocks, or `undefined` for a message with nothing to draw. */
  readonly blocks: () => NotificationBlocks | undefined
  /** What the message is, for the log. */
  readonly meta: Readonly<Record<string, unknown>>
}

export function drawnContent(input: DrawnContentInput): NcDrawnMessage | undefined {
  const { logger, texts, meta } = input
  const refused = (reason: string, detail: string | undefined): undefined => {
    logger.warn('notification drawing refused: the message goes with its words alone', {
      meta: { ...meta, reason, ...(detail !== undefined ? { detail } : {}) },
    })
    return undefined
  }
  try {
    const blocks = input.blocks()
    if (blocks === undefined) return undefined
    const verdict = judgeNotificationBlocks(blocks, moreRowsWords(texts))
    if (!verdict.ok) return refused(verdict.reason, verdict.detail)
    return {
      content: verdict.content,
      closed: notificationBlocksClosed(verdict.blocks, closedMoreWords(texts)),
    }
  } catch (err) {
    return refused('build-failed', errMsg(err))
  }
}
