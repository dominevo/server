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
