/** What the media socket plane allows (planning#1368). The first four are settings of the hub. */

export interface MediaSocketSettings {
  /** `false`: the plane refuses every connection. */
  readonly enabled: boolean
  readonly streamsPerConnection: number
  /** All the connections of one person, whatever credentials they use. */
  readonly connectionsPerPerson: number
  readonly connectionsPerHub: number
  /** Streams of one camera, over all connections. */
  readonly streamsPerCamera: number
}

export const MEDIA_SOCKET_DEFAULTS: MediaSocketSettings = {
  enabled: false,
  streamsPerConnection: 4,
  connectionsPerPerson: 8,
  connectionsPerHub: 64,
  streamsPerCamera: 32,
}

/**
 * Streams of one camera that one person may have, over all their connections: once on each of the
 * connections a person has by default, so every screen of a household account can show it, and a
 * quarter of what a camera serves by default, so nobody takes it from the others.
 */
export const CAMERA_STREAMS_PER_PERSON = 8

/** What may wait in this process for one client, whatever it confirmed. The scheduler keeps 128 KB. */
export const SOCKET_BUFFER_MAX_BYTES = 1024 * 1024

/** The largest message a client may send: 16K characters of text, or one piece of sound. */
export const SOCKET_MESSAGE_MAX_BYTES = 64 * 1024

/**
 * Messages a client may send: so many at once, then so many a second. Sound is 50 a second, a drag on
 * the timeline 60, and each picture stream confirms four times a second.
 */
export const SOCKET_MESSAGES_AT_ONCE = 2_000
export const SOCKET_MESSAGES_PER_SECOND = 500

/** A client that sent nothing at all, not even the answer to a ping, for a whole period is gone. */
export const SOCKET_SILENCE_CHECK_MS = 30_000

/** After the goodbye the client has this long to close, then its socket is cut. */
export const SOCKET_CLOSE_GRACE_MS = 3_000

/** A camera of another node that nobody attached to in the end is let go after this. */
export const UNUSED_SOURCE_RELEASE_MS = 10_000

/** Answers of a device about codecs, of each kind, that an open stream keeps: the newest. */
export const ANSWERS_KEPT_MAX = 64

/** How long an `open` waits for a source to say its codec. Unknown by then, it is served as it is. */
export const SOURCE_CODEC_MAX_MS = 2_500
