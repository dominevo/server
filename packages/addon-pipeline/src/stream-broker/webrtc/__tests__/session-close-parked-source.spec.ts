/**
 * close() must never wait on the frame source before tearing down the peer
 * connection (planning#995). An RTP-repacketizing session pushes no video, and
 * with no audio either the push source sits parked on its pull; only
 * `closeSource()` releases it, and that runs from `onClosed` — which close()
 * used to reach only AFTER awaiting `source.return()`. Mutual wait: the pc was
 * never closed and the session leaked for the life of the process.
 */
import { describe, expect, it, vi } from 'vitest'
import { AdaptiveSession } from '../session.js'
import { createPushFrameSource } from '../broker-webrtc-server.js'

interface CloseHarness {
  sessionId: string
  deviceId: number
  closed: boolean
  state: string
  logger: {
    info: ReturnType<typeof vi.fn>
    warn: ReturnType<typeof vi.fn>
    debug: ReturnType<typeof vi.fn>
    error: ReturnType<typeof vi.fn>
  }
  source: AsyncGenerator<unknown, void, undefined>
  pc: { close: () => Promise<void> } | null
  onClosed: (() => void) | null
  feedAbort: AbortController | null
  close(): Promise<void>
}

describe('AdaptiveSession.close with a parked push source', () => {
  it('closes the pc and runs onClosed although the source never yields', async () => {
    const push = createPushFrameSource(undefined, () => false)
    // Start the feed loop: the generator is now parked awaiting a frame.
    const parked = push.source.next()
    // Documented test-harness boundary: a bare prototype instance carrying only the fields close() reads.
    const session = Object.create(AdaptiveSession.prototype) as CloseHarness
    const pcClose = vi.fn(async () => {})
    const onClosed = vi.fn(() => push.close())
    Object.assign(session, {
      sessionId: 'sess-1',
      deviceId: 7,
      closed: false,
      state: 'connected',
      logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
      source: push.source,
      pc: { close: pcClose },
      onClosed,
      feedAbort: new AbortController(),
      recordedPliFollowUp: { dispose: vi.fn() },
      nackTotals: { requested: 0 },
      inboundStun: null,
      statsTimer: null,
      sourceSilenceTimer: null,
      activeRtpReplay: null,
      sourceRtpHold: { releaseAll: vi.fn() },
      detachTranscodeEgress: null,
      transcodeEgressPending: null,
    })
    const outcome = await Promise.race([
      session.close().then(() => 'closed'),
      new Promise<string>((r) => setTimeout(() => r('hung'), 500)),
    ])
    expect(outcome).toBe('closed')
    expect(pcClose).toHaveBeenCalledTimes(1)
    expect(onClosed).toHaveBeenCalledTimes(1)
    await parked
  })
})
