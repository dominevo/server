/**
 * Every bound of a transfer, named in one place (planning#1182). The node-stream pool of a
 * hub-to-agent pair is shared with terminals and downloads, so the byte lanes stay well under it.
 */
import { REMOVE_TREE_MAX_DEPTH } from '../reach/sftp.js'

const DAY_MS = 24 * 60 * 60 * 1000

/** Files copying at the same moment, hub-wide, however many jobs there are. */
export const TRANSFER_BYTE_LANES = 2
/** Transfers one person may have unfinished at once. */
export const TRANSFER_MAX_ACTIVE_JOBS_PER_OWNER = 3
/** Items (files and folders) one transfer may expand to. */
export const TRANSFER_MAX_ITEMS_PER_JOB = 5000
/** Finished transfers one person keeps; the oldest go first. */
export const TRANSFER_MAX_RETAINED_JOBS_PER_OWNER = 100
/** How long a finished transfer is remembered when nobody dismisses it. */
export const TRANSFER_RETENTION_MS = 7 * DAY_MS
/** The same walk depth the recursive remove refuses past. */
export const TRANSFER_MAX_DEPTH = REMOVE_TREE_MAX_DEPTH
/** A refused transport (sessions or offers exhausted) is asked again after these waits, then `busy`. */
export const TRANSFER_PRESSURE_BACKOFF_MS: readonly number[] = [2_000, 4_000, 8_000, 16_000, 32_000]
/** A node that answered this many items in a row as gone is not asked again by this job. */
export const TRANSFER_NODE_BREAKER_THRESHOLD = 3
/** How long a cancel waits for the sink to say its partial file is handled. */
export const TRANSFER_CANCEL_SINK_WAIT_MS = 5_000
/** `name (2)`, `name (3)` … tried this many times before the item fails. */
export const TRANSFER_KEEP_BOTH_MAX_TRIES = 20
/** At most one change hint per job in this window. */
export const TRANSFER_EVENT_MIN_INTERVAL_MS = 1_000
/** A cut stream is tried once more, once. */
export const TRANSFER_STREAM_CUT_RETRIES = 1
/** A copy that moves no byte for this long is torn down. */
export const TRANSFER_IDLE_MS = 60_000
