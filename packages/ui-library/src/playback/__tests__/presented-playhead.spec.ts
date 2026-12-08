import { describe, expect, it } from 'vitest'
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
})
