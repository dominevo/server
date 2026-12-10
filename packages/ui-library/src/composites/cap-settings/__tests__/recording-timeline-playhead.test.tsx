// @vitest-environment jsdom
/**
 * The recording timeline's playhead is owned by the playback machine and fed
 * the frame the browser PRESENTED: a report still in flight from before a seek
 * does not drag the playhead back, a drag target wins mid-drag and commits
 * once, playback that started elsewhere is followed, and the 200 ms presented
 * epoch beats the hub's send cursor.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The timeline window ends at "now", and a drag target sits 15 min past the
// window start, which the availability clamp snaps back to the window start
// when "now" is under 15 min past local midnight: pin the clock to midday.
const NOW = new Date(2026, 11, 10, 12, 0, 0, 0).getTime()
const MIDNIGHT = new Date(NOW).setHours(0, 0, 0, 0)

vi.mock('../../../generated/system-hooks', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordingGetAvailability: (input: { fromMs: number; toMs: number }) => ({
    data: {
      read: 'read',
      ranges: input.fromMs > 0 ? [{ startMs: input.fromMs, endMs: input.toMs }] : [],
    },
    isLoading: false,
  }),
  useRecordingGetDaysWithRecordings: () => ({ data: { read: 'read', days: [] } }),
  usePipelineAnalyticsGetEventDensity: () => ({ data: [], isLoading: false }),
  usePipelineAnalyticsGetObjectEvents: () => ({ data: [], isLoading: false }),
  usePipelineAnalyticsGetMotionEvents: () => ({ data: [], isLoading: false }),
  usePipelineAnalyticsGetAudioEvents: () => ({ data: [], isLoading: false }),
}))
vi.mock('../../training/send-frame-to-training', () => ({
  SendFrameToTrainingButton: () => null,
}))
vi.mock('../CoverageTrack', () => ({
  CoverageTrack: (props: {
    windowFrom: number
    playheadMs: number | null
    onSeek: (ms: number) => void
    onScrubStart?: () => void
    onScrubMove?: (ms: number) => void
    onScrubEnd?: (ms: number) => void
  }) => (
    <div>
      <span data-testid="playhead">{String(props.playheadMs)}</span>
      <button type="button" onClick={() => props.onSeek(props.windowFrom + 600_000)}>
        seek
      </button>
      <button type="button" onClick={() => props.onScrubStart?.()}>
        drag-start
      </button>
      <button type="button" onClick={() => props.onScrubMove?.(props.windowFrom + 900_000)}>
        drag-move
      </button>
      <button type="button" onClick={() => props.onScrubEnd?.(props.windowFrom + 900_000)}>
        drag-end
      </button>
    </div>
  ),
}))
vi.mock('../EventHeatmap', () => ({ EventHeatmap: () => null }))
vi.mock('../EventBucketStrip', () => ({ EventBucketStrip: () => null }))

const { RecordingTimeline } = await import('../RecordingTimeline')
const { RecordedPlaybackProvider, useRecordedPlayback } = await import(
  '../../../contexts/recorded-playback'
)

type FrameCb = (now: number, meta?: { rtpTimestamp?: number }) => void
const sent: string[] = []
let frameCb: FrameCb | null = null
const video = {
  requestVideoFrameCallback(cb: FrameCb): number {
    frameCb = cb
    return 1
  },
  cancelVideoFrameCallback(): void {
    frameCb = null
  },
}
const channel = {
  readyState: 'open',
  onopen: null as (() => void) | null,
  onclose: null as (() => void) | null,
  onmessage: null as ((e: { data: string }) => void) | null,
  send: (data: string) => {
    sent.push(data)
  },
}

function Player() {
  const { bindControlChannel, registerVideo } = useRecordedPlayback()
  useEffect(() => {
    bindControlChannel?.(channel as unknown as RTCDataChannel)
  }, [bindControlChannel])
  useEffect(() => registerVideo(() => video), [registerVideo])
  return null
}

function server(msg: Record<string, unknown>): void {
  act(() => channel.onmessage?.({ data: JSON.stringify(msg) }))
}
const state = (s: string): void => server({ t: 'state', state: s })
const position = (msg: Record<string, unknown>): void => server({ t: 'position', ...msg })
const playhead = (): string => screen.getByTestId('playhead').textContent ?? ''
const commands = (): { t: string; epoch?: number }[] =>
  sent.map((raw) => JSON.parse(raw) as { t: string; epoch?: number })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  sent.length = 0
  frameCb = null
  channel.readyState = 'open'
  vi.spyOn(console, 'debug').mockImplementation(() => {})
  render(
    <RecordedPlaybackProvider>
      <Player />
      <RecordingTimeline deviceId={107} />
    </RecordedPlaybackProvider>,
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('RecordingTimeline playhead', () => {
  it('follows recorded playback that did not start from the timeline', () => {
    state('playing')
    position({ epochMs: MIDNIGHT + 4_000_000 })
    expect(playhead()).toBe(String(MIDNIGHT + 4_000_000))
    expect(commands()).toEqual([])
  })

  it('shows the PRESENTED frame, which trails the hub send cursor', () => {
    state('playing')
    position({ epochMs: MIDNIGHT + 4_000_000, rtpTs: 900_000 })
    act(() => frameCb?.(0, { rtpTimestamp: 900_000 - 45_000 }))
    expect(playhead()).toBe(String(MIDNIGHT + 4_000_000 - 500))
  })

  it('drops a report still in flight from before a seek, then lands on the seeked one', () => {
    state('playing')
    position({ epochMs: MIDNIGHT + 4_000_000 })
    fireEvent.click(screen.getByText('seek'))
    const target = Number(playhead())
    expect(commands().at(-1)).toEqual({ t: 'seek', epoch: target })

    // The old position arrives after the seek: it must not win.
    position({ epochMs: MIDNIGHT + 4_001_000 })
    expect(playhead()).toBe(String(target))
    // The server's answer to the seek lands.
    position({ epochMs: target + 200 })
    expect(playhead()).toBe(String(target + 200))
  })

  it('a drag shows its target, ignores reports mid-drag, and commits ONE scrubCommit', () => {
    state('playing')
    position({ epochMs: MIDNIGHT + 4_000_000 })
    fireEvent.click(screen.getByText('drag-start'))
    fireEvent.click(screen.getByText('drag-move'))
    const dragTarget = playhead()
    position({ epochMs: MIDNIGHT + 4_002_000 })
    expect(playhead()).toBe(dragTarget)

    fireEvent.click(screen.getByText('drag-end'))
    const commits = commands().filter((c) => c.t === 'scrubCommit')
    expect(commits).toHaveLength(1)
    expect(String(commits[0]?.epoch)).toBe(dragTarget)
  })

  it('going live clears the playhead', () => {
    state('playing')
    position({ epochMs: MIDNIGHT + 4_000_000 })
    state('live')
    expect(playhead()).toBe('null')
  })
})
