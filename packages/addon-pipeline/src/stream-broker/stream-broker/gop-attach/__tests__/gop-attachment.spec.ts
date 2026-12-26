/**
 * How the attach reads pictures: parameter sets, reordering, the RTP clock. The bitstreams are
 * real encoder output; what the encoders wrote was read back with an independent tool.
 */
import { describe, expect, it } from 'vitest'
import {
  type CameraPicture,
  cameraPictures,
  indicesOf,
  range,
  RecordingConsumer,
  REORDERED,
  specLogger,
  UNSTATED,
} from '../../../__tests__/fixtures/gop-stream.js'
import { nalType, picturesOf, readBitstream } from '../../../__tests__/fixtures/slow-client.js'
import { GopAttachment, type GopAttachHandlers } from '../gop-attachment.js'
import {
  type GopVideoCodec,
  opensPicture,
  readH264PocLsb,
  readH264Sps,
  readH265ReorderPictures,
  readPictureHead,
} from '../picture-head.js'
import { ReorderProbe, type ReorderVerdict } from '../reorder-probe.js'

function heads(name: string, codec: GopVideoCodec): ReturnType<typeof readPictureHead>[] {
  return cameraPictures(name, { codec }).map((picture) => readPictureHead(picture.annexB, codec))
}

function verdicts(
  name: string,
  codec: GopVideoCodec,
  ticks: readonly number[],
): readonly ReorderVerdict[] {
  const probe = new ReorderProbe(codec)
  const pictures = heads(name, codec)
  return ticks.map((tick, i) => {
    probe.observe(pictures[i]!, tick)
    return probe.verdict
  })
}

describe('the head of a picture', () => {
  it.each([
    [UNSTATED, { profileIdc: 100, pocType: 0, pocLsbBits: 6, reorderFrames: null }],
    [REORDERED, { profileIdc: 100, pocType: 0, pocLsbBits: 6, reorderFrames: 2 }],
    ['intra-refresh.h264', { profileIdc: 100, pocType: 2, reorderFrames: 0 }],
  ])('H.264 parameter set of %s', (name, facts) => {
    expect(readH264Sps(heads(name, 'h264')[0]!.sps!)).toMatchObject(facts)
  })

  it('H.264 picture order counts, in decode order', () => {
    const pictures = heads(REORDERED, 'h264')
    const sps = readH264Sps(pictures[0]!.sps!)!
    expect(pictures.slice(0, 8).map((head) => readH264PocLsb(head.slice!, sps))).toEqual([
      0, 6, 2, 4, 12, 8, 10, 18,
    ])
  })

  it('H.265 reordering, and the first slice of a picture', () => {
    const [first] = picturesOf('h265', readBitstream('closed-gop-multi-slice.h265'))
    const slices = first!.filter((nal) => nalType('h265', nal) < 32)
    expect(readH265ReorderPictures(heads('closed-gop-multi-slice.h265', 'h265')[0]!.sps!)).toBe(2)
    expect(slices.map((slice) => opensPicture(slice, 'h265'))).toEqual([true, false, false])
  })

  it('a parameter set cut short is unread, not guessed', () => {
    const { sps } = heads(REORDERED, 'h264')[0]!
    expect(readH264Sps(sps!.subarray(0, 5))).toBeNull()
    expect(readH265ReorderPictures(Buffer.from([0x42, 0x01, 0x01]))).toBeNull()
  })
})

describe('whether a stream reorders', () => {
  it('is decided by the parameter set alone when that rules it out', () => {
    expect(verdicts('intra-refresh.h264', 'h264', [0])).toEqual(['none'])
  })

  it('takes two pictures when the parameter set does not say', () => {
    expect(verdicts(UNSTATED, 'h264', [0, 1])).toEqual(['undecided', 'none'])
  })

  it('takes a third picture when the second one left a gap', () => {
    expect(verdicts(REORDERED, 'h264', [0, 1, 2])).toEqual(['undecided', 'undecided', 'reordered'])
  })

  it('reads H.265 off the timestamps, whatever the parameter set allows', () => {
    const name = 'closed-gop-multi-slice.h265'
    expect(verdicts(name, 'h265', [0, 3, 1])).toEqual(['undecided', 'undecided', 'reordered'])
    expect(verdicts(name, 'h265', [0, 1, 2])).toEqual(['undecided', 'undecided', 'none'])
  })

  it('knows the leading pictures of an open H.265 GOP', () => {
    const pictures = heads('open-gop.h265', 'h265')
    const leading = pictures.findIndex(
      (head) => head.slice !== null && [8, 9].includes(nalType('h265', head.slice)),
    )
    const probe = new ReorderProbe('h265')
    probe.observe(pictures[leading - 1]!, 0)
    probe.observe(pictures[leading]!, 1)
    expect(probe.verdict).toBe('reordered')
  })

  it('does not mistake a camera that sets its clock back for one that reorders', () => {
    const name = 'closed-gop-multi-slice.h265'
    expect(verdicts(name, 'h265', [9_000, 9_001, 9_002, 100, 101]).at(-1)).toBe('none')
  })
})

/** An attachment on its own, already joined, fed RTP by hand. */
function attached(
  handlers: GopAttachHandlers,
  sdpParameterSets: readonly Buffer[] | null = null,
): GopAttachment {
  const attachment = new GopAttachment(
    {
      deviceId: 104,
      brokerId: '104/low',
      consumerKind: 'webrtc-browser',
      logger: specLogger(),
      codec: () => 'h264',
      sdpParameterSets: () => sdpParameterSets,
      now: () => 0,
      onClose: () => {},
    },
    handlers,
  )
  attachment.joinLive()
  return attachment
}

function feed(attachment: GopAttachment, pictures: readonly CameraPicture[]): void {
  for (const picture of pictures) for (const packet of picture.packets) attachment.pushRtp(packet)
}

describe('a run', () => {
  it('goes on over the wrap of the RTP clock', () => {
    const pictures = cameraPictures(UNSTATED, { firstTimestamp: 2 ** 32 - 3 * 3_600 })
    const consumer = new RecordingConsumer()
    feed(attached(consumer), pictures)
    expect(consumer.units.map((unit) => unit.mediaMs)).toEqual(
      range(0, pictures.length).map((i) => i * 40),
    )
  })

  it('opens with the parameter sets of the SDP when the camera sends none in band', () => {
    const source = picturesOf('h264', readBitstream(UNSTATED))
    const sets = source[0]!.filter((nal) => [7, 8].includes(nalType('h264', nal)))
    const pictures = cameraPictures(UNSTATED).map((picture) => ({
      ...picture,
      packets: picture.packets.filter((packet) => ![7, 8].includes(packet[12]! & 0x1f)),
    }))
    expect(sets).toHaveLength(2)

    const consumer = new RecordingConsumer()
    feed(attached(consumer, sets), pictures)
    expect(consumer.starts[0]?.parameterSets).toBe('sdp')
    const head = readPictureHead(consumer.units[0]!.data, 'h264')
    expect(head.sps).not.toBeNull()
    expect(head.hasPps).toBe(true)

    const without = new RecordingConsumer()
    feed(attached(without), pictures)
    expect(without.starts[0]?.parameterSets).toBe('missing')
  })

  it('tells the consumer when a stream starts to reorder later on', () => {
    const plain = cameraPictures(UNSTATED).slice(0, 12)
    const reordered = cameraPictures(REORDERED, { firstTimestamp: 90_000 + 12 * 3_600 })
    const consumer = new RecordingConsumer()
    const attachment = attached(consumer)
    feed(attachment, plain)
    expect(consumer.starts[0]?.reordering).toBe('none')
    feed(attachment, reordered.slice(0, 4))
    expect(consumer.reorderings).toBe(1)
    // Said before the picture that showed it: the third of the new GOP.
    expect(consumer.calls.indexOf('reordering')).toBe(consumer.calls.length - 3)
    expect(indicesOf(consumer.units.slice(12), reordered)).toEqual(range(0, 4))
  })
})
