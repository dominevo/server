/**
 * Names and sizes of the live and playback protocol (planning#1368).
 *
 * The sizes bound what a READER accepts from a peer it does not trust. How many streams a
 * connection may hold is not here: it is a hub setting, and `welcome` carries the value in force.
 */
export const MEDIA_SUBPROTOCOL = 'dominevo.media.v1'

/** Kind name -> the byte on the wire. A code is never given a second meaning. */
export const MEDIA_KIND_CODES = {
  'video-config': 1,
  'video-unit': 2,
  'audio-config': 3,
  'audio-frame': 4,
  /** A JPEG. */
  still: 5,
  /** Page to hub: mu-law, 8 kHz. */
  voice: 6,
} as const
export type MediaKind = keyof typeof MEDIA_KIND_CODES

export const HUB_TO_PAGE_KINDS: readonly MediaKind[] = [
  'video-config',
  'video-unit',
  'audio-config',
  'audio-frame',
  'still',
]
export const PAGE_TO_HUB_KINDS: readonly MediaKind[] = ['voice']

/** The header this version writes. A reader takes the length from the header, never from here. */
export const MEDIA_HEADER_BYTES = 20

/** One binary message on the carrier, header included. A longer one travels in pieces. */
export const MEDIA_PIECE_MAX_BYTES = 60 * 1024

/** One picture, every NAL with its length. */
export const MEDIA_UNIT_MAX_BYTES = 4 * 1024 * 1024

/** Pieces of one message a reader keeps. The largest unit needs 69 at the normal piece size. */
export const MEDIA_MAX_PIECES = 1024

/** The largest payload of each kind, whole. */
export const MEDIA_KIND_MAX_BYTES: Readonly<Record<MediaKind, number>> = {
  'video-config': 64 * 1024,
  'video-unit': MEDIA_UNIT_MAX_BYTES,
  'audio-config': 1024,
  'audio-frame': 8 * 1024,
  still: 1024 * 1024,
  voice: 4 * 1024,
}

/** Unfinished messages of ALL streams of a connection together, unless the reader says otherwise. */
export const MEDIA_MAX_WAITING_BYTES = 16 * 1024 * 1024

/** Unfinished messages a reader follows at once: far over any stream limit, one per stream and kind. */
export const MEDIA_MAX_WAITING_MESSAGES = 256

/** One JSON message, in characters. The largest valid one stays below it. */
export const MEDIA_TEXT_MAX_CHARS = 16 * 1024
