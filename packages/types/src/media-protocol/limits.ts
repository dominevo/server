/**
 * Names and sizes of the live and playback protocol (planning#1368).
 *
 * The sizes bound what a READER accepts from a peer it does not trust. How many streams a
 * connection may hold is not here: it is a hub setting, and `welcome` carries the value in force.
 */
export const MEDIA_SUBPROTOCOL = 'dominevo.media.v1'

/** Where the hub serves it: `/addon/<addon>/<prefix>`, also what a ticket is minted for. */
export const MEDIA_SOCKET_ROUTE = { addonId: 'stream-broker', prefix: 'live-ws' } as const

/**
 * The same protocol over one WebRTC data channel, for an address where a secure socket cannot open.
 * The channel has {@link MEDIA_SUBPROTOCOL} as its label, is ordered and loses nothing.
 */
export const MEDIA_CHANNEL_OFFER_MAX_CHARS = 8192

/** From the offer to the open channel. The hub drops a set-up that takes longer. */
export const MEDIA_CHANNEL_OPEN_MAX_MS = 10_000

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
  /** Hub to page: the values of a stream as one JSON object (`stream-values.ts`). 7 is the filler. */
  values: 8,
} as const
export type MediaKind = keyof typeof MEDIA_KIND_CODES

/**
 * Filler, hub to page: the hub measures the link with it before "Automatic" climbs (D1316). No reader
 * knows this kind, so every one skips it, as it skips any kind of a later version. Never reuse the code.
 */
export const MEDIA_FILLER_CODE = 7

export const HUB_TO_PAGE_KINDS: readonly MediaKind[] = [
  'video-config',
  'video-unit',
  'audio-config',
  'audio-frame',
  'still',
  'values',
]
export const PAGE_TO_HUB_KINDS: readonly MediaKind[] = ['voice']

/** The header this version writes. A reader takes the length from the header, never from here. */
export const MEDIA_HEADER_BYTES = 20

/** One binary message on the carrier, header included, for writer and reader. A longer one travels in pieces. */
export const MEDIA_PIECE_MAX_BYTES = 60 * 1024

/** One picture, every NAL with its length. */
export const MEDIA_UNIT_MAX_BYTES = 4 * 1024 * 1024

/** Pieces of one message a reader keeps. The largest unit needs 69 at the normal piece size. */
export const MEDIA_MAX_PIECES = 1024

/** The largest payload of each kind, whole. */
export const MEDIA_KIND_MAX_BYTES: Readonly<Record<MediaKind, number>> = {
  'video-config': 32 * 1024,
  'video-unit': MEDIA_UNIT_MAX_BYTES,
  'audio-config': 1024,
  'audio-frame': 8 * 1024,
  still: 1024 * 1024,
  voice: 4 * 1024,
  values: 16 * 1024,
}

/** What one waiting piece costs a reader besides its bytes (the array and its buffer). */
export const MEDIA_WAITING_PIECE_COST = 256

/** NAL units of one picture. */
export const MEDIA_MAX_NALS = 4096

/**
 * Unfinished messages of ALL streams of a connection together, `MEDIA_WAITING_PIECE_COST` per piece
 * included, unless the reader says otherwise.
 */
export const MEDIA_MAX_WAITING_BYTES = 16 * 1024 * 1024

/**
 * Messages a reader follows at once, one per stream and kind, and only for a stream and kind that has
 * an unfinished one or left one unfinished: far over any stream limit.
 */
export const MEDIA_MAX_WAITING_MESSAGES = 256

/** One JSON message, in characters. The largest valid one stays below it. */
export const MEDIA_TEXT_MAX_CHARS = 16 * 1024

/** A kind whose largest payload fits one message never travels in pieces: only `video-unit` and `still` do. */
export const travelsInPieces = (kind: MediaKind): boolean =>
  MEDIA_KIND_MAX_BYTES[kind] > MEDIA_PIECE_MAX_BYTES - MEDIA_HEADER_BYTES
