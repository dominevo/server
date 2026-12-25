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
} from '@dominevo/types'
import type { NcTextCatalog } from './text-catalog.js'

/** The closing line of a list that was cut, in the language of the catalog. */
export function moreRowsWords(texts: NcTextCatalog): (left: number) => string {
  return (left) => texts.text({ key: 'blocks.more', vars: { count: String(left) } })
}

export interface DrawnContentInput {
  readonly logger: IScopedLogger
  readonly texts: NcTextCatalog
  /** The blocks, or `undefined` for a message with nothing to draw. */
  readonly blocks: () => NotificationBlocks | undefined
  /** What the message is, for the log. */
  readonly meta: Readonly<Record<string, unknown>>
}

export function drawnContent(input: DrawnContentInput): JudgedNotificationContent | undefined {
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
    return verdict.ok ? verdict.content : refused(verdict.reason, verdict.detail)
  } catch (err) {
    return refused('build-failed', errMsg(err))
  }
}
