/**
 * progress-cadence — how often a player writes its position while it plays, and what the hub
 * concludes from it. The app and the hub read the same numbers: the hub can only call a device
 * "playing now" if it knows how long a playing device stays silent between two writes.
 *
 * Pure: constants only.
 */

/** At most one progress write per this long while playing. */
export const PROGRESS_WRITE_INTERVAL_MS = 15_000

/**
 * A position that reached the hub within this long, on the hub's own clock, comes from a device
 * that is playing now: two write intervals, so one late or lost write does not read as a pause.
 */
export const PROGRESS_PLAYING_WINDOW_MS = 2 * PROGRESS_WRITE_INTERVAL_MS

/**
 * How often an open title page asks the hub again where the title is, while the page is in front
 * and the app in the foreground: "Playing on" and its time are otherwise as old as the page.
 */
export const PROGRESS_REREAD_INTERVAL_MS = 30_000

/**
 * How long the app believes an answer that said "playing": until the next re-read is due, plus one
 * write interval for it to come back. Past that with no newer answer (out of focus, or the re-read
 * failed) the page stops claiming a playback.
 */
export const PROGRESS_CLAIM_LIFETIME_MS = PROGRESS_REREAD_INTERVAL_MS + PROGRESS_WRITE_INTERVAL_MS
