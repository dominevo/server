/** What the hub holds back, drops or cuts on a media connection (planning#1368). */

/**
 * What may wait between the hub and the wire: the carrier's own queue and the queues of the system
 * under it. The rest waits in the queue of its stream, where it can still be dropped or overtaken.
 */
export const CARRIER_WAITING_MAX_BYTES = 128 * 1024

/**
 * The same limit in time, on a link whose speed is known: 128 KB are 52 ms at 20 Mbit/s, and a
 * stream that opens beside a big one waits behind all of them.
 */
export const CARRIER_WAITING_MAX_MS = 25

/**
 * A message is cut into pieces of this size, header included. The protocol allows 60 KB, which keep
 * a link of 20 Mbit/s busy for 24 ms: too coarse to hold less than two of them.
 */
export const PIECE_BYTES = 16 * 1024

/** The path itself holds this much at most, whatever a confirmation seems to say about it. */
export const LINK_CAPACITY_MAX_BYTES = 4 * 1024 * 1024

/** Live pictures a page has not confirmed, in picture time. Over it the stream drops. */
export const LIVE_UNCONFIRMED_MAX_MS = 1_500

/** A stream that dropped starts again under this, at a keyframe, so that it does not drop at once. */
export const LIVE_RESUME_MS = LIVE_UNCONFIRMED_MAX_MS / 2

/** One picture never counts for more: a camera that was silent has not filled a queue. */
export const PICTURE_COUNTS_AT_MOST_MS = 1_000

/** The pictures of an attach that did not leave in this time are dropped. */
export const BURST_DRAIN_MAX_MS = 2_000

/** Recorded pictures a page has not confirmed, in playing time. Over it the reader waits: none is dropped. */
export const RECORDED_AHEAD_MAX_MS = 2_000

/** A recording that did not open by then is not waited for: a disk may have to start. */
export const RECORDED_OPENING_MAX_MS = 30_000

/** The same for a clip: its camera may have to wake up, look for the file and send the first bytes. */
export const CLIP_OPENING_MAX_MS = 45_000

/** What one stream may have waiting, the burst of its attach included. */
export const STREAM_WAITING_MAX_BYTES = 16 * 1024 * 1024

/** What all the streams of a connection may have waiting together, however many there are. */
export const CONNECTION_WAITING_MAX_BYTES = 64 * 1024 * 1024

/** Text messages waiting for the carrier. Only a peer that asks and does not read gets here. */
export const CONTROL_WAITING_MAX = 256

/** A peer that takes nothing for this long, while something waits for it, is cut. */
export const PEER_STALLED_MS = 10_000

/** Sound of one stream that waits: older than this it would only be heard late. */
export const SOUND_WAITING_MAX_MS = 1_000

/** The same in bytes, whatever the frames say of their length. */
export const SOUND_WAITING_MAX_BYTES = 64 * 1024

/**
 * Sound on its way that did not arrive yet. It is so light that a line which carries nothing takes half
 * a minute of it before {@link CARRIER_WAITING_MAX_BYTES} says stop.
 */
export const SOUND_UNCONFIRMED_MAX_MS = 1_500

/**
 * "Automatic" stays where it stands for so long at most after a page asked for it (D1354): a page
 * that went away without saying so does not keep a quality for good.
 */
export const AUTO_HOLD_MAX_MS = 10 * 60_000

/** An opener that did not answer by then is not waited for. */
export const OPENING_MAX_MS = 10_000

/**
 * From the moment the page is told why it takes long: a wake-up alone may take 8 s, and so may the
 * first picture of a conversion, twice when it starts again without video hardware.
 */
export const OPENING_WAIT_MAX_MS = 30_000

/**
 * Stream ids are never reused on a connection, so each is remembered. A page that watched this many
 * streams is asked to connect again.
 */
export const OPENS_PER_CONNECTION_MAX = 4_096

/** Lines a connection writes at once, and then how often one more. What is left out is counted. */
export const LINES_AT_ONCE = 60
export const LINE_EVERY_MS = 2_000

/** The offsets of the values of a stream are gathered for this long, and then said in one line. */
export const VALUE_OFFSET_WINDOW_MS = 30_000

/** A window whose median is this near the one last said is not said again. */
export const VALUE_OFFSET_MOVED_MS = 50

/** A camera and node whose offset keeps moving is said this often at most. */
export const VALUE_OFFSET_LINE_EVERY_MS = 60_000

/** What the subscription to the values cost is said this often at most, as sums. */
export const VALUE_FEED_LINE_EVERY_MS = 600_000

/** The values of one stream: a message leaves this long after the last one at the earliest. */
export const VALUES_SEND_EVERY_MS = 250

/**
 * One message of values, as UTF-8. What does not fit is left out whole, lowest score first, and
 * counted in `more`. The protocol allows four times as much.
 */
export const VALUES_SEND_MAX_BYTES = 4 * 1024

/** Boxes count for so long without newer ones: a tracker that says five a second may miss two. */
export const BOXES_HOLD_MS = 800

/** Motion counts for so long without a newer analysis. */
export const MOTION_HOLD_MS = 1_200

/** A level under this is said as this: silence has no finite level. */
export const SOUND_LEVEL_FLOOR_DBFS = -120

/** A page introduces itself at once. A connection that did not by then is ended. */
export const HELLO_MAX_MS = 10_000
