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

/** One row of a block, for a destination that draws nothing: its own words, marked up by nobody. */
export interface SaidRow {
  readonly title: string
  readonly detail?: string
  readonly value?: string
  /** The dot in front of it, as `#RRGGBB`. */
  readonly mark?: string
  /** Where rows are said in order of urgency, it comes before those that have none. */
  readonly urgency?: 'danger' | 'warning'
  /** The value is what the row is about, `title` only names it: they are said together. */
  readonly measured?: true
  /** A word about the others: a cut text does not count it among those left out. */
  readonly remark?: true
}

/** Rows said together, under a heading or under none. */
export interface SaidSection {
  readonly heading?: string
  readonly rows: readonly SaidRow[]
  /** The rows its sender left out. */
  readonly left?: number
}

/** A block cut to a size. */
export interface BlockWithin<Block> {
  /** Absent when no row of it is left. */
  readonly block?: Block
  /** The rows left out. */
  readonly left: number
  /** The bytes of what is kept, as JSON. */
  readonly used: number
  /** The bytes of every urgent row the block was sent with, and of their sections. */
  readonly urgent: number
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
  readonly say: (block: Block) => readonly SaidSection[]
  /** The block with whole rows of about `max` bytes of JSON, the urgent ones kept first. */
  readonly within: (block: Block, max: number) => BlockWithin<Block>
  /** What the closed notification says of it. `leads` = it is the first block of the message. */
  readonly close: (block: Block, leads: boolean) => ClosedBlock
}
