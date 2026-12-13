import { describe, it, expect, vi } from 'vitest'
import type { EncodedPacket, IScopedLogger, StreamSource } from '@dominevo/types'
import { StreamBroker } from '../stream-broker/stream-broker'
import { AUDIO_RING_CEILING_BYTES, audioRingMaxBytes } from '../stream-broker/event-audio-clip'

/**
 * Clip retention — the ring `renderPreBufferClip` cuts from.
 *
 * The AnnexB `preBuffer` is deliberately EMPTY for RTP sources (the WebRTC
 * join path reads it, and RTSP cameras bootstrap from the raw-RTP ring
 * instead), which is most cameras. Retention therefore keeps its own ring, so
 * a notification clip works on an RTSP camera without changing what a
 * late-joining viewer is flushed.
 */
function logger(): IScopedLogger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn().mockReturnThis(),
    withTags: vi.fn().mockReturnThis(),
  } as unknown as IScopedLogger
}

const rtspSource: StreamSource = { type: 'rtsp', url: 'rtsp://cam/main', videoCodec: 'h264' }

function video(pts: number, keyframe = false): EncodedPacket {
  return { type: 'video', data: Buffer.from([pts & 0xff]), pts, dts: pts, keyframe, codec: 'h264' }
}

async function brokerOn(source: StreamSource): Promise<StreamBroker> {
  const broker = new StreamBroker('dev-1', logger())
  await broker.start(source)
  return broker
}

describe('clip retention', () => {
  it('fills its own ring on an RTSP source, where the pre-buffer stays empty', async () => {
    const broker = await brokerOn(rtspSource)
    broker.setClipRetention(10)
    broker.pushEncodedPacket(video(0, true))
    broker.pushEncodedPacket(video(500))
    broker.pushEncodedPacket(video(1000))

    expect(broker.getClipBuffer()).toHaveLength(3)
    // Unchanged: the WebRTC join path still sees nothing here on RTP sources.
    expect(broker.getPreBuffer()).toHaveLength(0)
    await broker.stop()
  })

  it('retains NOTHING until asked — retention is opt-in per broker', async () => {
    const broker = await brokerOn(rtspSource)
    broker.pushEncodedPacket(video(0, true))
    broker.pushEncodedPacket(video(500))
    expect(broker.getClipBuffer()).toHaveLength(0)
    await broker.stop()
  })

  // The pre-roll is exactly the packets BEFORE the last keyframe — the ring's
  // own `getPackets()` cuts there, which would leave a clip that starts after
  // the moment it is supposed to show.
  it('keeps the packets before the most recent keyframe', async () => {
    const broker = await brokerOn(rtspSource)
    broker.setClipRetention(10)
    broker.pushEncodedPacket(video(0, true))
    broker.pushEncodedPacket(video(500))
    broker.pushEncodedPacket(video(1000))
    broker.pushEncodedPacket(video(1500, true))
    broker.pushEncodedPacket(video(2000))

    const held = broker.getClipBuffer()
    expect(held).toHaveLength(5)
    expect(held[0]?.pts).toBe(0)
    await broker.stop()
  })

  it('drops the ring when retention is turned off', async () => {
    const broker = await brokerOn(rtspSource)
    broker.setClipRetention(10)
    broker.pushEncodedPacket(video(0, true))
    broker.setClipRetention(0)
    expect(broker.getClipBuffer()).toHaveLength(0)
    broker.pushEncodedPacket(video(500))
    expect(broker.getClipBuffer()).toHaveLength(0)
    await broker.stop()
  })

  // Across a redial the source re-bases its pts (RFC 3550); stitching the two
  // epochs into one clip would play garbage.
  it('clears the ring on teardown', async () => {
    const broker = await brokerOn(rtspSource)
    broker.setClipRetention(10)
    broker.pushEncodedPacket(video(0, true))
    expect(broker.getClipBuffer()).toHaveLength(1)
    await broker.stop()
    expect(broker.getClipBuffer()).toHaveLength(0)
  })

  describe('the audio ring (planning#1172)', () => {
    const pushSource: StreamSource = { type: 'push', url: '', videoCodec: 'h264' }
    function audio(codec: string, byte: number): EncodedPacket {
      return {
        type: 'audio',
        data: Buffer.from([byte, byte, byte]),
        pts: 0,
        dts: 0,
        keyframe: false,
        codec,
      }
    }

    it('retains raw audio frames beside the clip ring, with nobody listening', async () => {
      const broker = await brokerOn(pushSource)
      broker.pushAudioInfo({ codec: 'pcmu', sampleRate: 8000, channels: 1 })
      broker.setClipRetention(10)
      broker.pushEncodedPacket(audio('pcmu', 1))
      broker.pushEncodedPacket(audio('pcmu', 2))
      expect(broker.getAudioClipBuffer()).toHaveLength(2)
      expect(broker.getAudioClipFormat()).toMatchObject({ codec: 'pcmu', sampleRate: 8000 })
      // stamped with the arrival wall clock, so it lines up with a video window
      expect(Math.abs(broker.getAudioClipBuffer()[0]!.pts - Date.now())).toBeLessThan(2000)
      await broker.stop()
    })

    it('ignores audio the broker is muting', async () => {
      const broker = await brokerOn(pushSource)
      broker.pushAudioInfo({ codec: 'pcmu', sampleRate: 8000, channels: 1 })
      broker.setClipRetention(10)
      broker.setAudioMuted(true)
      broker.pushEncodedPacket(audio('pcmu', 1))
      expect(broker.getAudioClipBuffer()).toHaveLength(0)
      await broker.stop()
    })

    it('holds no audio before retention is asked, and frees it with the clip ring', async () => {
      const broker = await brokerOn(pushSource)
      broker.pushAudioInfo({ codec: 'pcmu', sampleRate: 8000, channels: 1 })
      broker.pushEncodedPacket(audio('pcmu', 1))
      expect(broker.getAudioClipBuffer()).toHaveLength(0)
      broker.setClipRetention(10)
      broker.pushEncodedPacket(audio('pcmu', 2))
      expect(broker.getAudioClipBuffer()).toHaveLength(1)
      broker.setClipRetention(0)
      expect(broker.getAudioClipBuffer()).toHaveLength(0)
      await broker.stop()
    })

    it('cuts an RTP packet at its real header: CSRC, extension and padding (planning#1172)', async () => {
      const broker = await brokerOn(pushSource)
      broker.pushAudioInfo({ codec: 'pcmu', sampleRate: 8000, channels: 1 })
      broker.setClipRetention(10)
      const payload = [0xaa, 0xbb, 0xcc, 0xdd]
      const rtp = Buffer.from([
        0xb2, // V=2, P=1, X=1, CC=2
        0,
        0,
        1,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0, // sequence, timestamp, ssrc
        0x11,
        0x11,
        0x11,
        0x11,
        0x11,
        0x11,
        0x11,
        0x11, // 2 CSRC
        0xbe,
        0xde,
        0x00,
        0x01,
        0x22,
        0x22,
        0x22,
        0x22, // extension, 1 word
        ...payload,
        0,
        0,
        3, // 3 bytes of padding
      ])
      broker.retainAudioRtp(rtp)
      const frames = broker.getAudioClipBuffer()
      expect(frames).toHaveLength(1)
      expect([...frames[0]!.data]).toEqual(payload)
      await broker.stop()
    })

    it('sizes the audio ring from the retention and a bitrate bound, not a flat cap (planning#1172)', async () => {
      const broker = await brokerOn(pushSource)
      broker.pushAudioInfo({ codec: 'pcmu', sampleRate: 8000, channels: 1 })
      broker.setClipRetention(5)
      // 5 s of G.711 (8 kB/s) is 40 kB: all of it survives
      for (let i = 0; i < 250; i += 1) {
        broker.pushEncodedPacket({ ...audio('pcmu', 1), data: Buffer.alloc(160, 1) })
      }
      expect(broker.getAudioClipBuffer()).toHaveLength(250)
      // far more than 5 s of any audio codec is not kept: the budget follows the seconds
      for (let i = 0; i < 4000; i += 1) {
        broker.pushEncodedPacket({ ...audio('pcmu', 2), data: Buffer.alloc(1000, 2) })
      }
      const bytes = broker.getAudioClipBuffer().reduce((n, p) => n + p.data.length, 0)
      expect(bytes).toBeLessThanOrEqual(audioRingMaxBytes(5))
      expect(audioRingMaxBytes(5)).toBeLessThan(512 * 1024)
      expect(audioRingMaxBytes(30)).toBeGreaterThanOrEqual(30 * 32_000)
      expect(audioRingMaxBytes(600)).toBe(AUDIO_RING_CEILING_BYTES)
      await broker.stop()
    })

    it('stamps when the newest clip video packet arrived, on the audio ring clock (planning#1172)', async () => {
      const broker = await brokerOn(pushSource)
      broker.setClipRetention(10)
      expect(broker.getClipVideoArrivalMs()).toBeNull()
      broker.pushEncodedPacket({
        type: 'video',
        data: Buffer.from([0, 0, 0, 1, 0x65]),
        pts: 123,
        dts: 123,
        keyframe: true,
        codec: 'h264',
      })
      // video pts is the stream timeline; the arrival stamp is wall clock like the audio frames
      expect(Math.abs((broker.getClipVideoArrivalMs() ?? 0) - Date.now())).toBeLessThan(2000)
      broker.setClipRetention(0)
      expect(broker.getClipVideoArrivalMs()).toBeNull()
      await broker.stop()
    })

    it('does not retain Opus, which an mp4 clip cannot carry', async () => {
      const broker = await brokerOn(pushSource)
      broker.pushAudioInfo({ codec: 'opus', sampleRate: 48000, channels: 2 })
      broker.setClipRetention(10)
      broker.pushEncodedPacket(audio('opus', 1))
      expect(broker.getAudioClipBuffer()).toHaveLength(0)
      expect(broker.getAudioClipFormat()?.codec).toBe('opus')
      await broker.stop()
    })
  })
})
