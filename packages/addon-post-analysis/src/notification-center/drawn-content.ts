/**
 * Blocks of the centre's own messages, judged and drawn in its language (planning#1607). A drawing
 * that is refused, or that threw while it was made, is a named line: the message goes out with the
 * words it has.
 */
import {
  type BlockMoreWords,
  type ClosedMoreWords,
  errMsg,
  type IScopedLogger,
  type JudgedNotificationContent,
  judgeNotificationBlocks,
  moreWordsOf,
  type NotificationBlocks,
  notificationBlocksClosed,
  type NotificationClosedLines,
  PLAIN_MORE,
} from '@dominevo/types'
import type { NcTextCatalog } from './text-catalog.js'

/** The closing line of a list that was cut, in the language of the catalog: `{{count}}` for the number. */
export function moreRowsText(texts: NcTextCatalog): string {
  return texts.raw('blocks.more') ?? PLAIN_MORE
}

function moreRowsWords(texts: NcTextCatalog): BlockMoreWords {
  return moreWordsOf(moreRowsText(texts))
}

/** How the closed notification counts the rows it does not say. */
export function closedMoreWords(texts: NcTextCatalog): ClosedMoreWords {
  return (left) =>
    left === null
      ? texts.text({ key: 'blocks.closedMoreUnknown' })
      : texts.text({ key: 'blocks.closedMore', count: left, vars: { count: String(left) } })
}

/** A message of the centre drawn: its content, and the lines a phone shows before it is opened. */
export interface NcDrawnMessage {
  readonly content: JudgedNotificationContent
  /** Absent when the drawing cannot stand for the text: something of it is cut, or left out. */
  readonly closed?: NotificationClosedLines
  /** The drawing goes under a text that lists the same things: one of them says more. */
  readonly besideBody?: true
}

/** What a row keeps of its drawing. */
export interface NcRowDrawing {
  readonly content?: JudgedNotificationContent
  readonly closed?: NotificationClosedLines
  readonly bodyRepeatsContent?: true
  readonly drawnBesideBody?: true
}

/**
 * The drawing of a message as its row keeps it, the ONE way for every path that makes a row:
 * closed lines come only with a text that repeats the drawing, and the row says so.
 */
export function rowDrawing({ content, closed, besideBody }: Partial<NcDrawnMessage>): NcRowDrawing {
  if (content === undefined) return {}
  return {
    content,
    ...(closed === undefined ? {} : { closed, bodyRepeatsContent: true }),
    ...(besideBody === true ? { drawnBesideBody: true } : {}),
  }
}

export interface DrawnContentInput {
  readonly logger: IScopedLogger
  readonly texts: NcTextCatalog
  /** The blocks, or `undefined` for a message with nothing to draw. */
  readonly blocks: () => NotificationBlocks | undefined
  /** The device the message is about, for the log. */
  readonly deviceId?: number
  /** What the message is, for the log. */
  readonly meta: Readonly<Record<string, unknown>>
}

export function drawnContent(input: DrawnContentInput): NcDrawnMessage | undefined {
  const { logger, texts, meta, deviceId } = input
  const refused = (reason: string, detail: string | undefined): undefined => {
    logger.warn('notification drawing refused: the message goes with its words alone', {
      ...(deviceId === undefined ? {} : { tags: { deviceId } }),
      meta: { ...meta, reason, ...(detail !== undefined ? { detail } : {}) },
    })
    return undefined
  }
  try {
    const blocks = input.blocks()
    if (blocks === undefined) return undefined
    const verdict = judgeNotificationBlocks(blocks, moreRowsWords(texts))
    if (!verdict.ok) return refused(verdict.reason, verdict.detail)
    return verdict.whole
      ? {
          content: verdict.content,
          closed: notificationBlocksClosed(verdict.blocks, closedMoreWords(texts)),
        }
      : { content: verdict.content, besideBody: true }
  } catch (err) {
    return refused('build-failed', errMsg(err))
  }
}
