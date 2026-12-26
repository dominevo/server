import { RtpHeader, RtpPacket } from 'werift'
import type { EncodedPacket } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranscodeEgressLeg } from '../transcode-egress-leg'
import { makeRealSenderSession, type RealSenderSession } from './session-real-sender-fixture'

/**
 * planning#1633: every RTP camera hands its session the broker's source
 * pre-buffer, a transcoding session included. A PLI replayed it onto a wire
 * that carries the encoder's stream, so the viewer got the camera's own packets
 * (H.265 under an H.264 negotiation, or a profile it had refused).
 */
const SOURCE_MARK = 0x5a
const ENCODER_MARK = 0x07
const START = Buffer.from([0, 0, 0, 1])

function sourcePacket(seq: number, nalHeader: readonly number[]): Buffer {
  const header = new RtpHeader({
    payloadType: 96,
    sequenceNumber: seq,
    timestamp: 90_000,
    marker: true,
    ssrc: 7,
  })
  const payload = Buffer.concat([Buffer.from(nalHeader), Buffer.alloc(400, SOURCE_MARK)])
  return new RtpPacket(header, payload).serialize()
}

function encoderKeyframe(): EncodedPacket {
  return {
    type: 'video',
    data: Buffer.concat([
      START,
      Buffer.from([0x67, 0x42, 0xc0, 0x1f]),
      START,
      Buffer.from([0x68, 1]),
      START,
      Buffer.from([0x65]),
      Buffer.alloc(5_000, ENCODER_MARK),
    ]),
    pts: 0,
    dts: 0,
    keyframe: true,
    codec: 'H264',
  }
}

interface Transcoding {
  readonly s: RealSenderSession
  readonly bootstrap: ReturnType<typeof vi.fn>
  readonly emit: (packet: EncodedPacket) => void
}

async function transcoding(
  sourceCodec: 'H264' | 'H265',
  nalHeader: readonly number[],
): Promise<Transcoding> {
  let sink: ((packet: EncodedPacket) => void) | null = null
  const leg: TranscodeEgressLeg = {
    camStreamId: 'egress:1',
    pipelineKey: 'egress:key-1',
    encoder: 'libx264',
    decodeHwAccel: null,
    attachVideo: (onPacket) => {
      sink = onPacket
      return () => {
        sink = null
      }
    },
    release: async () => {},
  }
  const bootstrap = vi.fn(() => [sourcePacket(1, nalHeader), sourcePacket(2, nalHeader)])
  const s = makeRealSenderSession('webrtc-browser', {
    options: {
      sourceCodec,
      transcodeToBaseline: true,
      rtpBootstrap: bootstrap,
      acquireTranscodeEgress: async () => leg,
    },
  })
  s.session.startFeedingFrames()
  await vi.advanceTimersByTimeAsync(0)
  expect(sink).not.toBeNull()
  return { s, bootstrap, emit: (packet) => sink?.(packet) }
}

const isIdr = (p: { payload: Buffer }): boolean => {
  const type = p.payload[0]! & 0x1f
  return type === 5 || (type === 28 && (p.payload[1]! & 0x1f) === 5)
}

describe.each([
  ['an H.265 camera, an H.264-only client', 'H265' as const, [0x26, 0x01]],
  ['an H.264 High camera, a Baseline-only client', 'H264' as const, [0x65]],
])('PLI on a transcoding session: %s', (_name, codec, nalHeader) => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("answers with the encoder's keyframe, never with a source packet", async () => {
    const { s, bootstrap, emit } = await transcoding(codec, nalHeader)
    emit(encoderKeyframe())
    const before = s.wire.length
    expect(before).toBeGreaterThan(0)
    s.pli()
    vi.advanceTimersByTime(500)
    const answer = s.wire.slice(before)
    expect(answer.some(isIdr)).toBe(true)
    expect(answer.at(-1)?.payload.at(-1)).toBe(ENCODER_MARK)
    expect(answer.some((p) => p.payload.includes(SOURCE_MARK))).toBe(false)
    expect(bootstrap).not.toHaveBeenCalled()
    await s.session.close()
  })

  it('before the encoder has produced anything: nothing goes out, and its first frame is a keyframe', async () => {
    const { s, bootstrap, emit } = await transcoding(codec, nalHeader)
    s.pli()
    vi.advanceTimersByTime(500)
    expect(s.wire).toEqual([])
    expect(bootstrap).not.toHaveBeenCalled()
    const line = s.logs.find((l) => l.message === 'PLI received but no cached keyframe yet')
    expect(line?.tags).toEqual({ deviceId: 615 })
    expect(line?.meta).toMatchObject({ needsTranscode: true })
    // A delta frame first: the framer holds it back until a keyframe.
    emit({ ...encoderKeyframe(), data: Buffer.concat([START, Buffer.from([0x41, 1, 2])]) })
    expect(s.wire).toEqual([])
    emit(encoderKeyframe())
    expect(s.wire.some(isIdr)).toBe(true)
    await s.session.close()
  })
})
