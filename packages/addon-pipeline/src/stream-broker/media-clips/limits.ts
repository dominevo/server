import { CLIP_SOURCE_MAX_BYTES } from '../recorded/clip-file-source.js'
import { CLIP_STREAM_BUFFER_MAX_BYTES } from '../recorded/clip-stream-feeder.js'

/** What a viewer of clips may cost the hub (planning#1368): each clip is one dial and its memory. */
export const CLIPS_PER_CONNECTION = 2
export const CLIPS_PER_PERSON = 4
export const CLIPS_PER_HUB = 8

/** A streamed clip pauses its provider above this. */
export const CLIP_STREAM_HELD_MAX_BYTES = CLIP_STREAM_BUFFER_MAX_BYTES
/** A clip that is one file holds the file, and the pictures and sound it was taken apart into. */
export const CLIP_FILE_HELD_MAX_BYTES = 2 * CLIP_SOURCE_MAX_BYTES
/** All clips of the hub together: eight streams, or four of the largest files. */
export const CLIPS_HELD_MAX_BYTES = CLIPS_PER_HUB * CLIP_STREAM_HELD_MAX_BYTES

/** Steps that wait for the picture they begin at. */
export const CLIP_STEPS_MAX = 16

/** A clip id is written into a line up to here. */
export const CLIP_ID_LOGGED = 128

/**
 * A jump that is at most so far before what has arrived waits for it. A camera that sends as fast as it
 * plays needs as long as the gap; another dial needs about 1.3 s, and begins up to 2 s before the
 * position. So up to here the wait is no longer, and the camera is left alone.
 */
export const CLIP_JUMP_WAIT_MS = 3_000
/** A jump is dialled when no other one follows it for so long: of quick ones only the last. */
export const CLIP_JUMP_SETTLE_MS = 200
/** How long the speeds of a provider are waited for once its stream is there: they are a constant. */
export const CLIP_RATES_WAIT_MS = 1_000

/**
 * A clip that is refused because the device was not asked about its codec stays open so long, for the
 * same page. Less than another viewer of the camera waits for its only place (4.5 s).
 */
export const CLIP_UNASKED_KEPT_MS = 2_000
/** What may arrive for it meanwhile; above it the provider is paused. */
export const CLIP_UNASKED_MAX_BYTES = 8 * 1024 * 1024
