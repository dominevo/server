/** What a kind of notification block gives the hub (planning#1607): how it is drawn and said. */
import type { BlockPages } from './notification-block-pages.js'
import type { NotificationContentField, NotificationContentNode } from './notification-content.js'

/** A block as a piece of a content's tree, with the data that piece binds. */
export interface DrawnBlock {
  readonly node: NotificationContentNode
  readonly records: Readonly<Record<string, Record<string, NotificationContentField>>>
  readonly collections: Readonly<Record<string, Record<string, NotificationContentField>[]>>
  /** Its height on the phone, in points at the default text size. */
  readonly points: number
  /** It draws a pager. */
  readonly paged: boolean
  /** The phone shows every row and every word of it, on some page: no text cut, no row left out. */
  readonly whole: boolean
}

/** One line of a block said as text. */
export interface SpokenLine {
  readonly text: string
  /** One of the things the block lists: a cut text counts those it left out. */
  readonly row?: boolean
  /** An empty line stands before it. */
  readonly apart?: boolean
}

/** One thing a block lists, for the line it gets in a notification nobody opened. */
export interface ClosedRow {
  readonly title: string
  /** The title is a line its sender wrote to stand alone: alone in danger, it may take a second line. */
  readonly sentence?: true
  /** Said before the title: a time. */
  readonly before?: string
  /** Said after the title: any other value. */
  readonly after?: string
  /** The part of the block it stands in. Absent for the part the reader takes for granted. */
  readonly section?: string
  /** It is said before the rows that have none. */
  readonly urgency?: 'danger' | 'warning'
  /** Not one of the things counted: said last, and only when there is room. */
  readonly remark?: true
}

/** What a block gives the closed notification. */
export interface ClosedBlock {
  /** How many things it is about, those the sender left out included. Null = the sender does not know. */
  readonly total: number | null
  readonly rows: readonly ClosedRow[]
}

export interface NotificationBlockKind<Block> {
  /** How many rows it has; 0 for a kind that has none. */
  readonly rows: (block: Block) => number
  /**
   * Draw the block. `head` is the head it binds its data under, its own in the message. A kind with
   * rows draws the first `pages.keep` of them and closes with the number it left out.
   */
  readonly draw: (block: Block, head: string, pages: BlockPages) => DrawnBlock
  /** The block as text, without a word of its own: it is in whatever language its data is. */
  readonly say: (block: Block) => readonly SpokenLine[]
  /** What the closed notification says of it. `leads` = it is the first block of the message. */
  readonly close: (block: Block, leads: boolean) => ClosedBlock
}
