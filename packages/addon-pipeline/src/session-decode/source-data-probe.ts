/**
 * Did the source deliver anything to the decoder? (planning#1424)
 *
 * A session that ends `no-first-frame` is a node's decode fault only when
 * compressed packets REACHED the decoder and no frame came out. A source that
 * delivered nothing is a camera or stream problem, whatever the node did.
 * The probe reports the first packet once and otherwise passes the stream
 * through untouched.
 */
export async function* reportFirstPacket<T>(
  source: AsyncIterable<T>,
  onFirstPacket: () => void,
): AsyncGenerator<T, void, undefined> {
  let reported = false
  for await (const packet of source) {
    if (!reported) {
      reported = true
      onFirstPacket()
    }
    yield packet
  }
}
