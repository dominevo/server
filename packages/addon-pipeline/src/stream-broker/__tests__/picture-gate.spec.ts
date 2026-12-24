/**
 * The rules of the picture gate, one by one, on hand-built packets (D1245).
 * The proof on real bitstreams is `rtsp-drop-at-picture-boundary.spec.ts`.
 */
import { describe, expect, it } from 'vitest'
import { MAX_PICTURE_BACKLOG, PictureGate } from '../rtsp/picture-gate.js'
import {
  type PictureCodec,
  PictureBoundaryTracker,
  pictureCodecOf,
} from '../rtsp/rtp-picture-boundary.js'
import { MAX_MISSED_KEYFRAMES, MAX_WRITE_BUFFER, type RtpPacket } from '../rtsp/rtsp-types.js'

const OVER = MAX_WRITE_BUFFER + 1

interface Shape {
  readonly ts: number
  readonly marker?: boolean
  /** Contributing sources and a header extension, which move the payload. */
  readonly longHeader?: boolean
}

function rtp(
  payload: readonly number[],
  { ts, marker = false, longHeader = false }: Shape,
): RtpPacket {
  const header = Buffer.alloc(12)
  header[0] = longHeader ? 0x92 : 0x80
  header[1] = (marker ? 0x80 : 0) | 96
  header.writeUInt32BE(ts, 4)
  const extra = longHeader
    ? Buffer.from([...Array<number>(8).fill(0xff), 0, 0, 0, 1, 1, 2, 3, 4])
    : []
  return {
    data: Buffer.concat([header, Buffer.from(extra), Buffer.from(payload), Buffer.alloc(8)]),
    marker,
  }
}

// H.264: P slice, IDR slice, I slice of a non-IDR picture, SPS, PPS, SEI.
const P = [0x41, 0x9a]
const P_NEXT_SLICE = [0x41, 0x1a]
const IDR = [0x65, 0x88]
const I = [0x41, 0x88]
const SPS = [0x67, 0x42]
const PPS = [0x68, 0xce]
const SEI = [0x06, 0x05]
// H.265: trailing, CRA, RASL, RADL, IDR; VPS, prefix SEI, suffix SEI.
const h265 = (type: number, first = true): readonly number[] => [type << 1, 1, first ? 0x80 : 0]
const TRAIL = 1
const RADL = 7
const RASL = 9
const IDR_W_RADL = 19
const CRA = 21
const VPS = 32
const SEI_PREFIX = 39
const SEI_SUFFIX = 40

function driver(codec: PictureCodec | null) {
  const gate = new PictureGate(codec)
  const offer = (packet: RtpPacket, backlogBytes = 0): string => {
    const d = gate.offer({ packet, backlogBytes, prime: false, keyframeStart: false })
    if (d.kind === 'send') return d.before.length > 0 ? `send+${String(d.before.length)}` : 'send'
    return d.kind === 'held' ? 'held' : d.reason
  }
  return { gate, offer }
}

/** A gate that was cut at a P picture and whose socket has drained since. */
function cutGate(codec: PictureCodec) {
  const d = driver(codec)
  const p = codec === 'h264' ? P : h265(TRAIL)
  d.offer(rtp(p, { ts: 1, marker: true }))
  expect(d.offer(rtp(p, { ts: 2, marker: true }), OVER)).toBe('dropped-backlog')
  return d
}

describe('where a picture starts', () => {
  const startsOf = (codec: PictureCodec, packets: readonly RtpPacket[]): readonly boolean[] => {
    const tracker = new PictureBoundaryTracker(codec)
    return packets.map((p) => tracker.classify(p.data, p.marker).startsUnit)
  }

  it('H.264: further slices and FU fragments continue it, even after a marker on every slice', () => {
    expect(
      startsOf('h264', [
        rtp(P, { ts: 1, marker: true }),
        rtp(P_NEXT_SLICE, { ts: 1, marker: true }),
        rtp([0x5c, 0x81, 0x1a], { ts: 1 }), // FU-A first fragment, not the first slice
        rtp([0x5c, 0x01], { ts: 1 }),
        rtp([0x5c, 0x41], { ts: 1, marker: true }),
        rtp([0x5c, 0x81, 0x9a], { ts: 2 }),
        rtp([0x5c, 0x41], { ts: 2, marker: true }),
      ]),
    ).toEqual([true, false, false, false, false, true, false])
  })

  it('parameter sets open the next picture even under the previous timestamp', () => {
    expect(
      startsOf('h264', [
        rtp(P, { ts: 1, marker: true }),
        rtp(SPS, { ts: 1 }),
        rtp(PPS, { ts: 1 }),
        rtp(SEI, { ts: 2 }),
        rtp(IDR, { ts: 2, marker: true }),
      ]),
    ).toEqual([true, true, false, false, false])
  })

  it('no marker at all: the timestamp alone bounds the picture', () => {
    expect(
      startsOf('h264', [rtp(P, { ts: 1 }), rtp(P_NEXT_SLICE, { ts: 1 }), rtp(P, { ts: 2 })]),
    ).toEqual([true, false, true])
  })

  it('a stuck timestamp: marker, then a first slice', () => {
    expect(
      startsOf('h265', [
        rtp(h265(TRAIL), { ts: 1, marker: true }),
        rtp(h265(TRAIL, false), { ts: 1, marker: true }),
        rtp(h265(TRAIL), { ts: 1, marker: true }),
      ]),
    ).toEqual([true, false, true])
  })

  it('H.265: a suffix SEI ends its picture, a prefix SEI opens the next', () => {
    expect(
      startsOf('h265', [
        rtp(h265(TRAIL), { ts: 1 }),
        rtp(h265(SEI_SUFFIX), { ts: 1, marker: true }),
        rtp(h265(SEI_PREFIX), { ts: 2 }),
        rtp(h265(TRAIL), { ts: 2, marker: true }),
      ]),
    ).toEqual([true, false, true, false])
  })

  it('reads an aggregation packet whole, behind CSRCs and a header extension', () => {
    const stapA = [0x78, 0, 2, ...SPS, 0, 2, ...PPS, 0, 2, ...IDR]
    const tracker = new PictureBoundaryTracker('h264')
    const packet = rtp(stapA, { ts: 1, longHeader: true })
    expect(tracker.classify(packet.data, false)).toMatchObject({
      startsUnit: true,
      startsPicture: true,
      randomAccess: true,
    })
  })

  it('takes the codec of the video track, whatever the audio track is', () => {
    const audio = 'm=audio 0 RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\n'
    const video = (name: string) => `m=video 0 RTP/AVP 96\r\na=rtpmap:96 ${name}/90000\r\n`
    expect(pictureCodecOf(`v=0\r\n${audio}${video('H265')}`)).toBe('h265')
    expect(pictureCodecOf(`v=0\r\n${video('h264')}${audio}`)).toBe('h264')
    expect(pictureCodecOf(`v=0\r\n${video('JPEG')}${audio}`)).toBeNull()
    expect(pictureCodecOf('v=0\r\nm=video 0 RTP/AVP 96\r\n')).toBeNull()
  })
})

describe('what a client that is behind is sent', () => {
  it('finishes the picture in progress, and says how many it finished', () => {
    const { gate, offer } = driver('h264')
    expect(offer(rtp(P, { ts: 1 }))).toBe('send')
    expect(offer(rtp(P_NEXT_SLICE, { ts: 1 }), OVER)).toBe('send')
    expect(offer(rtp(P_NEXT_SLICE, { ts: 1, marker: true }), OVER)).toBe('send')
    expect(offer(rtp(P, { ts: 2, marker: true }), OVER)).toBe('dropped-backlog')
    expect(gate.takeDropStats()).toMatchObject({
      cuts: 1,
      packets: 1,
      picturesFinishedOverBacklog: 1,
      picturesCutInside: 0,
    })
    expect(gate.takeDropStats()).toMatchObject({ cuts: 0, packets: 0, bytes: 0 })
  })

  it('at the hard bound cuts inside the picture, counts it apart, and does not close', () => {
    const { gate, offer } = driver('h264')
    offer(rtp(IDR, { ts: 1 }))
    expect(offer(rtp(P_NEXT_SLICE, { ts: 1 }), MAX_PICTURE_BACKLOG)).toBe('send')
    expect(offer(rtp(P_NEXT_SLICE, { ts: 1 }), MAX_PICTURE_BACKLOG + 1)).toBe('dropped-mid-picture')
    expect(offer(rtp(P_NEXT_SLICE, { ts: 1, marker: true }))).toBe('dropped-latched')
    expect(gate.takeDropStats()).toMatchObject({ cuts: 1, picturesCutInside: 1, packets: 2 })
  })

  it('resumes at a keyframe WITH its parameter sets, and drops those of a P picture', () => {
    const { offer } = cutGate('h264')
    expect(offer(rtp(PPS, { ts: 3 }))).toBe('held')
    expect(offer(rtp(P, { ts: 3, marker: true }))).toBe('dropped-latched')
    expect(offer(rtp(SPS, { ts: 3 }))).toBe('held')
    expect(offer(rtp(PPS, { ts: 4 }))).toBe('held')
    expect(offer(rtp(IDR, { ts: 4, marker: true }))).toBe('send+2')
    expect(offer(rtp(P, { ts: 5, marker: true }))).toBe('send')
  })

  it('does not resume in the middle of a keyframe whose first slice was missed', () => {
    const { offer } = cutGate('h264')
    expect(offer(rtp([0x65, 0x08], { ts: 3, marker: true }))).toBe('dropped-latched')
  })

  it('H.264 without IDR pictures: an I picture after an SPS is a resume point, a P is not', () => {
    const { offer } = cutGate('h264')
    offer(rtp(SPS, { ts: 3 }))
    expect(offer(rtp(P, { ts: 3, marker: true }))).toBe('dropped-latched')
    expect(offer(rtp(I, { ts: 4, marker: true }))).toBe('dropped-latched')
    offer(rtp(SPS, { ts: 5 }))
    expect(offer(rtp(I, { ts: 5, marker: true }))).toBe('send+1')
  })

  it('H.265 CRA: skips RASL pictures with their SEI, keeps RADL, until a trailing picture', () => {
    const { offer } = cutGate('h265')
    offer(rtp(h265(VPS), { ts: 3 }))
    expect(offer(rtp(h265(CRA), { ts: 3, marker: true }))).toBe('send+1')
    offer(rtp(h265(SEI_PREFIX), { ts: 4 }))
    expect(offer(rtp(h265(RASL), { ts: 4 }))).toBe('dropped-latched')
    expect(offer(rtp(h265(RASL, false), { ts: 4, marker: true }))).toBe('dropped-latched')
    expect(offer(rtp(h265(RADL), { ts: 5, marker: true }))).toBe('send')
    expect(offer(rtp(h265(SEI_PREFIX), { ts: 6 }))).toBe('held')
    expect(offer(rtp(h265(TRAIL), { ts: 6, marker: true }))).toBe('send+1')
    // Past the leading pictures nothing is held any more.
    expect(offer(rtp(h265(SEI_PREFIX), { ts: 7 }))).toBe('send')
  })

  it('H.265 CRA of a client that was never cut: every leading picture goes out', () => {
    const { offer } = driver('h265')
    offer(rtp(h265(TRAIL), { ts: 1, marker: true }))
    expect(offer(rtp(h265(CRA), { ts: 2, marker: true }))).toBe('send')
    expect(offer(rtp(h265(RASL), { ts: 3, marker: true }))).toBe('send')
  })

  it('counts a missed keyframe once per picture and closes at the bound', () => {
    const { offer } = driver('h265')
    offer(rtp(h265(TRAIL), { ts: 1, marker: true }))
    const outcomes: string[] = []
    for (let k = 0; k < MAX_MISSED_KEYFRAMES; k += 1) {
      const ts = 10 + k
      offer(rtp(h265(VPS), { ts }), OVER)
      outcomes.push(offer(rtp(h265(IDR_W_RADL), { ts }), OVER))
      if (k < MAX_MISSED_KEYFRAMES - 1) {
        expect(offer(rtp(h265(IDR_W_RADL, false), { ts, marker: true }), OVER)).toBe(
          'dropped-latched',
        )
      }
    }
    expect(outcomes).toEqual(['dropped-backlog', 'dropped-backlog', 'closed-backlog'])
  })

  it('a join burst clears the cut, and never counts towards the close', () => {
    const { gate } = cutGate('h264')
    const prime = (packet: RtpPacket, backlogBytes: number) =>
      gate.offer({ packet, backlogBytes, prime: true, keyframeStart: false })
    expect(prime(rtp(IDR, { ts: 9, marker: true }), 0).kind).toBe('send')
    for (let k = 0; k < MAX_MISSED_KEYFRAMES + 1; k += 1) {
      expect(prime(rtp(IDR, { ts: 10 + k, marker: true }), OVER)).toEqual({
        kind: 'drop',
        reason: 'dropped-backlog',
      })
    }
  })
})
