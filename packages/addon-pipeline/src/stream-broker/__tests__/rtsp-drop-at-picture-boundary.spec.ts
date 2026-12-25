/**
 * A slow client never receives half a picture (D1245).
 *
 * The session used to drop from the CURRENT packet once the socket was 2 MiB
 * behind, wherever in a picture that packet was. The client then decoded a
 * picture with missing slices, or a keyframe cut in half that every following
 * picture referred to. Here the decoder is asked, on real bitstreams, at every
 * place a backlog can begin.
 */
import { describe, expect, it } from 'vitest'
import { MAX_WRITE_BUFFER } from '../rtsp/rtsp-types.js'
import {
  type BitstreamCodec,
  decodeAndJudge,
  packetsOf,
  readBitstream,
  rebuild,
  scriptedClient,
  sdpFor,
} from './fixtures/slow-client.js'

interface Bitstream {
  readonly name: string
  readonly codec: BitstreamCodec
}

const BITSTREAMS: readonly Bitstream[] = [
  { name: 'closed-gop-multi-slice.h265', codec: 'h265' },
  { name: 'open-gop.h265', codec: 'h265' },
  { name: 'closed-gop-multi-slice.h264', codec: 'h264' },
]

/** Packets the backlog lasts for. Shorter than a GOP, longer than a picture. */
const STALL_PACKETS = 9
/** Distance between two starting points of the sweep; coprime with the packets per picture. */
const SWEEP_STEP = 5

interface StallRun {
  readonly sent: number
  readonly bytes: Buffer
  /** Pictures the client got a part of, and not all. */
  readonly partialPictures: readonly number[]
}

function runStall({ name, codec }: Bitstream, from: number): StallRun {
  const client = scriptedClient(sdpFor(codec))
  const source = packetsOf(codec, readBitstream(name))
  source.forEach(({ packet, keyframeStart }, i) => {
    client.setBacklog(i >= from && i < from + STALL_PACKETS ? MAX_WRITE_BUFFER + 1 : 0)
    client.session.sendRtp(packet, false, keyframeStart)
  })
  const received = client.received()
  const sequence = (rtp: Buffer): number => rtp.readUInt16BE(2)
  const got = new Set(received.map(sequence))
  const missing = source.filter(({ packet }) => !got.has(sequence(packet.data)))
  const partial = missing
    .map(({ picture }) => picture)
    .filter((p) => source.some((s) => s.picture === p && got.has(sequence(s.packet.data))))
  return {
    sent: received.length,
    bytes: rebuild(codec, received),
    partialPictures: [...new Set(partial)],
  }
}

describe('a slow client is cut at picture boundaries only', () => {
  it.each(BITSTREAMS)('$name: the uncut stream decodes with no complaint', async (stream) => {
    const verdict = await decodeAndJudge(stream.codec, runStall(stream, Infinity).bytes)
    expect(verdict).toEqual({ frames: 60, errors: [] })
  })

  it.each(
    BITSTREAMS,
  )('$name: no picture is decoded without its references, wherever the backlog begins', async (stream) => {
    const total = packetsOf(stream.codec, readBitstream(stream.name)).length
    const complaints: string[] = []
    const partial: string[] = []
    let cuts = 0
    for (let from = 1; from < total; from += SWEEP_STEP) {
      const run = runStall(stream, from)
      if (run.sent < total) cuts += 1
      partial.push(...run.partialPictures.map((p) => `from ${String(from)}: picture ${String(p)}`))
      const { errors, frames } = await decodeAndJudge(stream.codec, run.bytes)
      expect(frames).toBeGreaterThan(0)
      complaints.push(...errors.map((e) => `from ${String(from)}: ${e}`))
    }
    // The sweep must really have dropped something, or it proves nothing.
    expect(cuts).toBeGreaterThan(5)
    // libav conceals a truncated picture without a word, so it is asked apart.
    expect.soft(partial.length, partial.slice(0, 5).join('\n')).toBe(0)
    expect(complaints.length, complaints.slice(0, 5).join('\n')).toBe(0)
  }, 60_000)

  // One IDR, then parameter sets, a recovery point SEI and P pictures only, every 20 pictures.
  it('an intra-refresh stream resumes at its next recovery point', async () => {
    const stream: Bitstream = { name: 'intra-refresh.h264', codec: 'h264' }
    const source = packetsOf(stream.codec, readBitstream(stream.name))
    const from = source.findIndex(({ picture }) => picture === 25)
    const client = scriptedClient(sdpFor(stream.codec))
    const got = new Set<number>()
    source.forEach(({ packet, picture, keyframeStart }, i) => {
      client.setBacklog(i >= from && picture < 28 ? MAX_WRITE_BUFFER + 1 : 0)
      const before = client.received().length
      client.session.sendRtp(packet, false, keyframeStart)
      if (client.received().length > before) got.add(picture)
    })
    const lost = [...new Set(source.map(({ picture }) => picture))].filter((p) => !got.has(p))
    expect([lost[0], lost.at(-1)]).toEqual([25, 39])
    const { frames } = await decodeAndJudge(stream.codec, rebuild(stream.codec, client.received()))
    // libav holds its output back until the refresh that began at the restart is complete.
    expect(frames).toBeGreaterThan(60)
  })
})
