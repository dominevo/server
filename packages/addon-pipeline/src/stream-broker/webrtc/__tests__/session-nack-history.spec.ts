/**
 * How many sent packets a live view keeps for a NACK, on the real stack and through the options the
 * session really gives it. A keyframe of a 4K camera is hundreds of packets: the library's own default
 * of 128 forgets the start of one before the client asks for it again.
 *
 * Disarm: no `retransmissionHistory` in `buildPcOptions` -> 128 on every sender.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { NACK_HISTORY_PACKETS } from '../nack-resend-governor.js'
import { LiveClient, LiveView } from '../peer-identity/__tests__/fixtures/live-rig.js'
import { isObject } from '../peer-identity/werift-structures.js'

let view: LiveView | undefined
let client: LiveClient | undefined
afterEach(async () => {
  await client?.close()
  await view?.session.close()
})

/** What the library resolved for one sender; it shows this beside its public face. */
const depthOf = (sender: unknown): number | undefined => {
  if (!isObject(sender) || !isObject(sender.retransmissionHistory)) return undefined
  const { options } = sender.retransmissionHistory
  return isObject(options) && typeof options.maxPackets === 'number'
    ? options.maxPackets
    : undefined
}
const kept = (of: LiveView): readonly (number | undefined)[] =>
  of.peers.flatMap((peer) => peer.getTransceivers().map((one) => depthOf(one.sender)))

describe('the packets a live view keeps for a NACK', () => {
  it('are 4096 on every sender, when the client offers', async () => {
    view = new LiveView()
    client = new LiveClient()
    await client.offer(view)
    expect(NACK_HISTORY_PACKETS).toBe(4096)
    expect(kept(view)).toEqual([NACK_HISTORY_PACKETS, NACK_HISTORY_PACKETS])
  })

  it('are 4096 on every sender, when the hub offers', async () => {
    view = new LiveView()
    client = new LiveClient()
    await client.answer(view)
    const depths = kept(view)
    expect(depths.length).toBeGreaterThan(0)
    expect(new Set(depths)).toEqual(new Set([NACK_HISTORY_PACKETS]))
  })
})
