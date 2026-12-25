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
}

/** One line of a block said as text. */
export interface SpokenLine {
  readonly text: string
  /** One of the things the block lists: a cut text counts those it left out. */
  readonly row?: boolean
  /** An empty line stands before it. */
  readonly apart?: boolean
}

export interface NotificationBlockKind<Block> {
  /** The block with its long texts cut to what a line shows. */
  readonly trim: (block: Block) => Block
  /** How many rows it has; 0 for a kind that has none. */
  readonly rows: (block: Block) => number
  /**
   * Draw the block. `head` is the head it binds its data under, its own in the message. A kind with
   * rows draws the first `pages.keep` of them and closes with the number it left out.
   */
  readonly draw: (block: Block, head: string, pages: BlockPages) => DrawnBlock
  /** The block as text, without a word of its own: it is in whatever language its data is. */
  readonly say: (block: Block) => readonly SpokenLine[]
}
