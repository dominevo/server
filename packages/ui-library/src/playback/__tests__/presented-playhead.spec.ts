import { afterEach, describe, expect, it, vi } from 'vitest'
import { PRESENTED_REPORT_MS, PresentedPlayhead } from '../presented-playhead'

type Cb = (now: number, meta?: { rtpTimestamp?: number }) => void

function fakeVideo(withRtp = true) {
  let pending: Cb | null = null
  return {
    requestVideoFrameCallback(cb: Cb): number {
      pending = cb
      return 1
    },
    cancelVideoFrameCallback(): void {
      pending = null
    },
    present(rtpTimestamp: number): void {
      const cb = pending
      pending = null
      cb?.(0, withRtp ? { rtpTimestamp } : {})
    },
    get armed(): boolean {
      return pending !== null
    },
  }
}

function setup(withRtp = true) {
  const video = fakeVideo(withRtp)
  const reports: number[] = []
  let now = 0
  const clock = new PresentedPlayhead({
    video: () => video,
    onPresented: (e) => reports.push(e),
    now: () => now,
  })
  return { video, reports, clock, advance: (ms: number) => (now += ms) }
}

describe('PresentedPlayhead', () => {
  afterEach(() => vi.useRealTimers())

  it('reports the epoch of the PRESENTED frame, not the send cursor', () => {
    const { video, reports, clock } = setup()
    clock.onPosition({ epochMs: 10_000, rtpTs: 900_000 })
    video.present(900_000 - 45_000)
    expect(reports).toEqual([9_500])
  })

  it('throttles to one report per PRESENTED_REPORT_MS and keeps listening', () => {
    const { video, reports, clock, advance } = setup()
    clock.onPosition({ epochMs: 10_000, rtpTs: 0 })
    video.present(0)
    advance(PRESENTED_REPORT_MS - 1)
    video.present(9_000)
    advance(1)
    video.present(18_000)
    expect(reports).toEqual([10_000, 10_200])
  })

  it('a pointer move drops the anchor: a frame presented before the next position maps to nothing', () => {
    const { video, reports, clock, advance } = setup()
    clock.onPosition({ epochMs: 10_000, rtpTs: 0 })
    clock.invalidate()
    advance(1_000)
    video.present(0)
    expect(reports).toEqual([])
    clock.onPosition({ epochMs: 50_000, rtpTs: 90_000 })
    video.present(90_000)
    expect(reports).toEqual([50_000])
  })

  it('reports nothing without an RTP stamp from the hub, from the engine, or a frame callback', () => {
    const noHubStamp = setup()
    noHubStamp.clock.onPosition({ epochMs: 1 })
    expect(noHubStamp.video.armed).toBe(false)

    const noEngineStamp = setup(false)
    noEngineStamp.clock.onPosition({ epochMs: 1, rtpTs: 5 })
    noEngineStamp.video.present(5)
    expect(noEngineStamp.reports).toEqual([])

    const reports: number[] = []
    const clock = new PresentedPlayhead({ video: () => ({}), onPresented: (e) => reports.push(e) })
    clock.onPosition({ epochMs: 1, rtpTs: 5 })
    expect(reports).toEqual([])
  })

  it('dispose cancels the pending frame callback', () => {
    const { video, clock } = setup()
    clock.onPosition({ epochMs: 1, rtpTs: 5 })
    expect(video.armed).toBe(true)
    clock.dispose()
    expect(video.armed).toBe(false)
  })

  it('reports the last frame the throttle held back once the window ends', () => {
    vi.useFakeTimers()
    const { video, reports, clock, advance } = setup()
    clock.onPosition({ epochMs: 10_000, rtpTs: 0 })
    video.present(0)
    advance(50)
    video.present(4_500) // 50 ms of media: held back by the 200 ms window
    expect(reports).toEqual([10_000])
    advance(PRESENTED_REPORT_MS - 50)
    vi.advanceTimersByTime(PRESENTED_REPORT_MS - 50)
    expect(reports).toEqual([10_000, 10_050])
  })

  it('a pointer move drops the held-back frame too', () => {
    vi.useFakeTimers()
    const { video, reports, clock, advance } = setup()
    clock.onPosition({ epochMs: 10_000, rtpTs: 0 })
    video.present(0)
    advance(50)
    video.present(4_500)
    clock.invalidate()
    advance(PRESENTED_REPORT_MS)
    vi.advanceTimersByTime(PRESENTED_REPORT_MS)
    expect(reports).toEqual([10_000])
  })

  it('cancels the pending callback on the OLD element when the <video> is replaced', () => {
    const first = fakeVideo()
    const second = fakeVideo()
    let current = first
    const reports: number[] = []
    const clock = new PresentedPlayhead({
      video: () => current,
      onPresented: (e) => reports.push(e),
    })
    clock.onPosition({ epochMs: 10_000, rtpTs: 0 })
    expect(first.armed).toBe(true)
    current = second
    clock.onPosition({ epochMs: 10_500, rtpTs: 45_000 })
    expect(first.armed).toBe(false)
    expect(second.armed).toBe(true)
    second.present(45_000)
    expect(reports).toEqual([10_500])
  })

  it('a position without an RTP stamp cancels the pending callback', () => {
    const { video, clock } = setup()
    clock.onPosition({ epochMs: 1, rtpTs: 5 })
    expect(video.armed).toBe(true)
    clock.onPosition({ epochMs: 2 })
    expect(video.armed).toBe(false)
  })
})
