/** The words for a state nobody knows, by the room there is for them. */

/** Shorter than "State unknown". */
export const UNKNOWN_WORD = 'uiLibrary.deviceCard.unknown'

/** From here the whole words fit beside an icon in every language. */
const WIDE = 4

export const unknownWordAt = (columns: number): string =>
  columns >= WIDE ? 'dashboards.tile.unknown' : UNKNOWN_WORD
