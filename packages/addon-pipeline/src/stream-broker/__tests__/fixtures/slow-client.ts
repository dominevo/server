/**
 * A slow RTSP client, end to end, with no clock in it.
 *
 * Real H.264 / H.265 bitstreams (ffmpeg test sources, three slices per picture)
 * are packetized into RTP, sent through a real `RtspSession` whose socket
 * reports a SCRIPTED backlog per packet, and what reached the socket is put
 * back together and decoded by libav. The decoder is the judge: it says how
 * many pictures it was asked to decode without their references.
 */
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import type { Socket } from 'node:net'
import { join } from 'node:path'
import { vi } from 'vitest'
import { RtpDepacketizer } from '../../rtsp/rtp-depacketizer.js'
import { RtpPacketizer } from '../../rtsp/rtp-packetizer.js'
import { RtspSession } from '../../rtsp/rtsp-session.js'
import type { RtpPacket } from '../../rtsp/rtsp-types.js'

export type BitstreamCodec = 'h264' | 'h265'

/** One RTP packet, with what the broker's own access-unit flag would say. */
export interface SourcePacket {
  readonly packet: RtpPacket
  readonly keyframeStart: boolean
  /** Any packet of a keyframe. */
  readonly keyframe: boolean
  readonly picture: number
}

export interface DecodeVerdict {
  readonly frames: number
  /** Every libav message at ERROR or worse. */
  readonly errors: readonly string[]
}

const TICKS_PER_PICTURE = 6_000

export function nalType(codec: BitstreamCodec, nal: Buffer): number {
  return codec === 'h264' ? (nal[0] ?? 0) & 0x1f : ((nal[0] ?? 0) >> 1) & 0x3f
}

function isSlice(codec: BitstreamCodec, type: number): boolean {
  return codec === 'h264' ? type >= 1 && type <= 5 : type < 32
}

function isKeySlice(codec: BitstreamCodec, type: number): boolean {
  return codec === 'h264' ? type === 5 : type >= 16 && type <= 21
}

/** Group a bitstream's NALs into pictures: a non-slice after a slice, or a first slice, opens one. */
export function picturesOf(codec: BitstreamCodec, bytes: Buffer): readonly (readonly Buffer[])[] {
  const pictures: Buffer[][] = []
  let sliceSeen = true
  for (const nal of RtpPacketizer.splitAnnexB(bytes)) {
    const slice = isSlice(codec, nalType(codec, nal))
    const first = slice && ((nal[codec === 'h264' ? 1 : 2] ?? 0) & 0x80) !== 0
    const opens = sliceSeen && (!slice || first)
    if (opens) pictures.push([])
    if (opens) sliceSeen = false
    if (slice) sliceSeen = true
    pictures[pictures.length - 1]?.push(nal)
  }
  return pictures
}

export function packetsOf(codec: BitstreamCodec, bytes: Buffer): readonly SourcePacket[] {
  const packetizer = new RtpPacketizer(codec, 96)
  return picturesOf(codec, bytes).flatMap((nals, picture) => {
    const key = nals.some((nal) => isKeySlice(codec, nalType(codec, nal)))
    const packets = nals.flatMap((nal, i) =>
      packetizer.packetize(nal, picture * TICKS_PER_PICTURE, i === nals.length - 1),
    )
    return packets.map((packet, i) => ({
      packet,
      keyframeStart: key && i === 0,
      keyframe: key,
      picture,
    }))
  })
}

export function readBitstream(name: string): Buffer {
  return readFileSync(join(__dirname, name))
}

export interface ScriptedClient {
  readonly session: RtspSession
  readonly destroy: ReturnType<typeof vi.fn>
  /** The RTP packets the socket took on the video channel, in order. */
  readonly received: () => readonly Buffer[]
  readonly receivedAudio: () => readonly Buffer[]
  setBacklog: (bytes: number) => void
}

export function sdpFor(codec: BitstreamCodec): string {
  return (
    `v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 ${codec.toUpperCase()}/90000\r\na=control:trackID=0\r\n` +
    'm=audio 0 RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\na=control:trackID=1\r\n'
  )
}

export function scriptedClient(sdp: string, userAgent = 'recorder'): ScriptedClient {
  const writes: Buffer[] = []
  let backlog = 0
  const destroy = vi.fn()
  const base = Object.assign(new EventEmitter(), {
    write(chunk: Buffer | string): boolean {
      writes.push(Buffer.from(chunk))
      return true
    },
    cork: () => undefined,
    uncork: () => undefined,
    destroy,
    unshift: () => undefined,
    remoteAddress: '127.0.0.1',
    remotePort: 55555,
  })
  Object.defineProperty(base, 'writableLength', { get: () => backlog })
  Object.defineProperty(base, 'destroyed', { get: () => false })
  // The mock stands in for a `net.Socket`; the fields RtspSession reads are the ones above.
  const socket = base as unknown as Socket
  const session = new RtspSession(socket, sdp, undefined, false)
  const request = (text: string): void => {
    socket.emit('data', Buffer.from(`${text}\r\nUser-Agent: ${userAgent}\r\n\r\n`))
  }
  request(
    'SETUP rtsp://h/t/trackID=0 RTSP/1.0\r\nCSeq: 1\r\nTransport: RTP/AVP/TCP;interleaved=0-1',
  )
  request(
    'SETUP rtsp://h/t/trackID=1 RTSP/1.0\r\nCSeq: 2\r\nTransport: RTP/AVP/TCP;interleaved=2-3',
  )
  request('PLAY rtsp://h/t RTSP/1.0\r\nCSeq: 3')
  writes.length = 0
  const channel = (id: number): readonly Buffer[] =>
    writes.filter((_, i) => i % 2 === 1 && writes[i - 1]?.[1] === id)
  return {
    session,
    destroy,
    received: () => channel(0),
    receivedAudio: () => channel(2),
    setBacklog: (bytes) => {
      backlog = bytes
    },
  }
}

/** The Annex-B stream a client rebuilds from the RTP it was sent. */
export function rebuild(codec: BitstreamCodec, rtp: readonly Buffer[]): Buffer {
  const parts: Buffer[] = []
  const depacketizer = new RtpDepacketizer(codec, ({ annexB }) => {
    parts.push(Buffer.from(annexB))
  })
  for (const packet of rtp) depacketizer.processPacket(packet)
  return Buffer.concat(parts)
}

/** Decode a stream and report what the decoder complained about. */
export async function decodeAndJudge(codec: BitstreamCodec, bytes: Buffer): Promise<DecodeVerdict> {
  const nav = await import('node-av')
  const C = await import('node-av/constants')
  const errors: string[] = []
  nav.Log.setCallback((_level, message) => errors.push(message.trim()), {
    maxLevel: C.AV_LOG_ERROR,
  })
  let frames = 0
  try {
    const demuxer = await nav.Demuxer.open(bytes, { format: codec === 'h264' ? 'h264' : 'hevc' })
    const stream = demuxer.video()
    if (!stream) return { frames, errors: ['no video stream'] }
    const decoder = await nav.Decoder.create(stream, {
      exitOnError: false,
      context: { threadCount: 1 },
    })
    for await (const frame of decoder.frames(demuxer.packets(stream.index))) {
      if (!frame) continue
      frames += 1
      frame.free()
    }
    decoder[Symbol.dispose]()
    demuxer[Symbol.dispose]()
    // The callback is delivered on the event loop; one turn drains what is queued.
    await new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)))
  } finally {
    nav.Log.setCallback(null)
  }
  return { frames, errors }
}
