/** What the data channel door allows (planning#1368). The places of a connection are the socket's. */

/** Set-ups that are not open yet: of one person, and of everybody. */
export const SETUPS_PER_PERSON = 2
export const SETUPS_IN_TOTAL = 16

/** Each address the hub answers with is a socket of its own. */
export const ADDRESSES_MAX = 8

/** Places a client may be heard from: its own addresses, home and mesh. */
export const CLIENT_SOURCES_MAX = 16

/** What may wait here for one client, in the system or on the wire, whatever the scheduler kept. */
export const CHANNEL_BUFFER_MAX_BYTES = 1024 * 1024

/** Parts of messages a client may leave here, by bytes and by count. Its largest message is 64 KB. */
export const PARTS_MAX_BYTES = 256 * 1024
export const PARTS_MAX_COUNT = 512

/** The one channel, and the few numbers a browser may pick for it. */
export const STREAMS_MAX = 4

/** A client whose own software was not heard for a whole period is gone. It asks every few seconds. */
export const CHANNEL_SILENCE_CHECK_MS = 15_000

/**
 * A client that has something on its way to it answers at least a few times a second, however slow its
 * link is. One that did not for this long is gone, or without a network: it keeps its place until
 * {@link CHANNEL_SILENCE_CHECK_MS} or the session ends it, unless another connection needs the place.
 */
export const CHANNEL_GONE_MS = 5_000

/** After the goodbye was sent the client has this long to take it, then the connection is cut. */
export const CHANNEL_CLOSE_GRACE_MS = 3_000

/**
 * The least the sender of a channel waits for an answer before it sends a packet again. The stack
 * waits a second, the number of the standard for paths across the internet, and for that second
 * nothing after the packet is delivered: no picture, no sound. A channel is made at home or on the
 * mesh, and the mesh may be a long path: there the wait follows the round trip, and this is only
 * what it never goes under. It is over the 200 ms a client may hold an answer back.
 */
export const CHANNEL_TIMEOUT_MIN_MS = 400

/**
 * So long a client may hold an answer back by the rules: a wait that was measured is never closer
 * than this to the round trip and four times its variation, at any length under the ceiling.
 */
export const CHANNEL_ANSWER_HELD_MS = 200

/**
 * From the second wait in a row that runs out with no round trip measured between them, the wait is
 * doubled, up to this and not further: a packet is tried once every wait, so a channel whose line
 * was cut moves again at most this long after the line is back, well before a session that takes
 * nothing is ended. A wait that a measure made longer stays as it is.
 */
export const CHANNEL_TIMEOUT_DOUBLED_MAX_MS = 2_000

/** The longest wait a measure sets: the stack's own ceiling. */
export const CHANNEL_TIMEOUT_MAX_MS = 60_000
