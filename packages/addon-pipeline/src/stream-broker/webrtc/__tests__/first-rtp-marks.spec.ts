import { describe, expect, it, vi } from 'vitest'
import { FirstRtpMarks } from '../first-rtp-marks.js'
import { asLogger } from '../types.js'

function setup() {
  const info = vi.fn()
  const logger = asLogger({ debug: vi.fn(), info, warn: vi.fn(), error: vi.fn() })
  let now = 10_000
  const marks = new FirstRtpMarks({
    logger,
    sessionId: 's-1',
    deviceId: 615,
    createdAt: 7_000,
    now: () => now,
  })
  return { marks, info, advance: (ms: number) => (now += ms) }
}

const VIDEO = {
  path: 'source-rtp' as const,
  codec: 'H264',
  negotiated: 'H264',
  audio: { negotiated: true, senderMime: 'audio/PCMU', audioRtpSent: false },
}

describe('FirstRtpMarks', () => {
  it('logs the first video RTP once, tagged with the device, measured from session start', () => {
    const { marks, info, advance } = setup()
    marks.onVideoRtp(VIDEO)
    advance(500)
    marks.onVideoRtp(VIDEO)
    const first = info.mock.calls.filter(([m]) => m === 'first video RTP sent')
    expect(first).toHaveLength(1)
    expect(first[0]?.[1]).toMatchObject({
      tags: { deviceId: 615 },
      meta: { sessionId: 's-1', sinceCreatedMs: 3_000, path: 'source-rtp' },
    })
  })

  it('names the audio track state with the same tags and clock', () => {
    const { marks, info } = setup()
    marks.onVideoRtp(VIDEO)
    const line = info.mock.calls.find(([m]) => m === 'audio track state at first video RTP')
    expect(line?.[1]).toMatchObject({
      tags: { deviceId: 615 },
      meta: {
        sessionId: 's-1',
        audioNegotiated: true,
        audioSenderMime: 'audio/PCMU',
        sourceHasAudio: false,
        sinceCreatedMs: 3_000,
      },
    })
  })

  it('says "none" when no audio codec was negotiated', () => {
    const { marks, info } = setup()
    marks.onVideoRtp({
      ...VIDEO,
      audio: { negotiated: false, senderMime: null, audioRtpSent: false },
    })
    const line = info.mock.calls.find(([m]) => m === 'audio track state at first video RTP')
    expect(line?.[1]).toMatchObject({ meta: { audioNegotiated: false, audioSenderMime: 'none' } })
  })
})
