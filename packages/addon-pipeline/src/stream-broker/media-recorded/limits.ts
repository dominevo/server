/** What a viewer of recordings may cost the hub (planning#1368). */

/** Drags that are kept in memory in full; the ones after them get a small window. */
export const FULL_WINDOWS_PER_HUB = 4
export const FULL_WINDOWS_PER_PERSON = 2
export const FULL_WINDOWS_PER_CONNECTION = 1

/** The `low` pictures kept around the position of a stream without a full window. */
export const SMALL_WINDOW_BYTES = 8 * 1024 * 1024
/** A stream beyond these keeps only the fragment it is at. */
export const SMALL_WINDOWS_PER_PERSON = 6
export const SMALL_WINDOWS_PER_CONNECTION = 3

/** Nothing is read ahead while the disk takes longer than this for a read. */
export const SLOW_READ_MS = 600
/** Judged by the median of so many reads... */
export const READS_JUDGED = 5
/** ...and by none older than this: when nothing is read, nothing says that the disk is free again. */
export const READS_JUDGED_FOR_MS = 30_000

/** A read that takes longer holds up nobody else. The timeline gave it up by then. */
export const READ_TURN_MAX_MS = 10_000

/** One position of the finger goes to the reader in this time, at most. */
export const POSITION_EVERY_MS = 33

/** A picture on the smallest quality is there first; the one asked for follows after this. */
export const CLIMB_AFTER_MS = 5_000
/** It is read before the change, so that the picture does not stand still. */
export const CLIMB_READS_BEFORE_MS = 1_500
/** It could not be read: again after so long, and after the last of these not any more. */
export const CLIMB_AGAIN_AFTER_MS = [10_000, 20_000, 40_000, 60_000, 60_000] as const

/** What a camera recorded in is believed for as long around the position where it was seen. */
export const CODEC_HOLDS_FOR_MS = 10 * 60_000
