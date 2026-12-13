// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handleIncomingTrack } from '../camera-stream-attach'

class FakeTrack {
  enabled = true
  constructor(readonly kind: 'audio' | 'video') {}
}

class FakeMediaStream {
  private readonly tracks: FakeTrack[] = []
  addTrack(track: FakeTrack): void {
    this.tracks.push(track)
  }
  getAudioTracks(): FakeTrack[] {
    return this.tracks.filter((t) => t.kind === 'audio')
  }
  getTracks(): FakeTrack[] {
    return [...this.tracks]
  }
}

interface FakeVideo {
  srcObject: unknown
  muted: boolean
  play: ReturnType<typeof vi.fn>
}

function asTrack(t: FakeTrack): MediaStreamTrack {
  return t as unknown as MediaStreamTrack
}

describe('handleIncomingTrack (seamless reconnect, video first then audio)', () => {
  beforeEach(() => {
    vi.stubGlobal('MediaStream', FakeMediaStream)
  })

  function setup(muted: boolean) {
    const stream = new FakeMediaStream()
    const video: FakeVideo = {
      srcObject: null,
      muted: false,
      play: vi.fn().mockResolvedValue(undefined),
    }
    let swappedIn = false
    const swapIn = vi.fn(() => {
      swappedIn = true
      video.srcObject = stream
      video.muted = muted
      video.play()
    })
    const deliver = (track: FakeTrack): void =>
      handleIncomingTrack({
        stream: stream as unknown as MediaStream,
        track: asTrack(track),
        video: video as unknown as HTMLVideoElement,
        muted,
        seamless: true,
        swappedIn,
        swapIn,
      })
    return { stream, video, swapIn, deliver }
  }

  it('swaps in on the first (video) track only', () => {
    const { swapIn, deliver } = setup(false)
    deliver(new FakeTrack('video'))
    expect(swapIn).toHaveBeenCalledTimes(1)
  })

  it('re-attaches the stream and plays when the audio track arrives after the swap', () => {
    const { stream, video, swapIn, deliver } = setup(false)
    deliver(new FakeTrack('video'))
    video.play.mockClear()
    const audio = new FakeTrack('audio')
    deliver(audio)
    expect(swapIn).toHaveBeenCalledTimes(1)
    expect(video.srcObject).toBe(stream)
    expect(stream.getTracks()).toContain(audio)
    expect(video.play).toHaveBeenCalledTimes(1)
    expect(video.muted).toBe(false)
    expect(audio.enabled).toBe(true)
  })

  it('applies the current mute state to a late audio track', () => {
    const { video, deliver } = setup(true)
    deliver(new FakeTrack('video'))
    const audio = new FakeTrack('audio')
    deliver(audio)
    expect(video.muted).toBe(true)
    expect(audio.enabled).toBe(false)
  })

  it('logs a play() rejection instead of throwing', async () => {
    const stream = new FakeMediaStream()
    const rejected = vi.fn()
    const video: FakeVideo = {
      srcObject: null,
      muted: false,
      play: vi.fn().mockRejectedValue(new Error('x')),
    }
    handleIncomingTrack({
      stream: stream as unknown as MediaStream,
      track: asTrack(new FakeTrack('audio')),
      video: video as unknown as HTMLVideoElement,
      muted: false,
      seamless: true,
      swappedIn: true,
      swapIn: vi.fn(),
      onPlayRejected: rejected,
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(rejected).toHaveBeenCalledTimes(1)
  })
})
