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
