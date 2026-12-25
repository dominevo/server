/** file-limits — how much of a file the app reads, shows, edits and shares (planning#1577). Starting values, not measured. */
const KB = 1024
const MB = 1024 * KB

/** Read at a time when a text opens or its earlier lines are asked for. */
export const TEXT_CHUNK_BYTES = MB
/** Text held at most. A log that grows past it lets go of its first lines. */
export const TEXT_KEEP_BYTES = 5 * MB
/** Where a log is cut back to, so that it is not cut again at every new line. */
export const TEXT_TRIM_TO_BYTES = 4 * MB
/** Read to decide whether a file whose name says nothing is text. */
export const PROBE_BYTES = 8 * KB
/** The hub refuses a larger text to edit. */
export const EDIT_MAX_BYTES = 256 * KB
export const IMAGE_MAX_BYTES = 50 * MB
/** Also the most the kit's PDF view opens. */
export const PDF_MAX_BYTES = 25 * MB
/** A browser holds the whole file in memory to share it. */
export const BROWSER_SHARE_MAX_BYTES = 100 * MB

/** How often a followed file is asked for its new bytes. */
export const FOLLOW_EVERY_MS = 2_000
/** The same, after a read that failed. */
export const FOLLOW_RETRY_MS = 10_000

/**
 * How long a read may take, its whole body included. The hub's own limits add up to about 75 seconds (sign-in, then
 * the work).
 */
export const READ_TIMEOUT_MS = 90_000
/** The same for what a followed file gained: past it the screen says that nothing comes, and asks again. */
export const FOLLOW_TIMEOUT_MS = 30_000

/**
 * How long a save may take before the app stops waiting. The hub's own limits add up to about 180 seconds for a
 * copy, so it is never below 200. Reaching it does not mean "not written": the file may have been.
 */
export const SAVE_TIMEOUT_MS = 240_000
