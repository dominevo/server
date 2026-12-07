// @vitest-environment jsdom
/**
 * A click on the coverage bar or on an event while the live player is STOPPED
 * is not dropped and does not fall back to a second player: the timeline asks
 * the player for its WebRTC session, holds the seek, and sends it when the
 * control channel opens. With no player to start, the reason is shown and the
 * event's busy mark clears — it never spins forever.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const MIDNIGHT = new Date().setHours(0, 0, 0, 0)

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
  usePipelineAnalyticsGetObjectEvents: () => ({
    data: [
      {
        id: 1,
        timestamp: MIDNIGHT + 5_000,
        label: 'person',
        className: 'person',
        mediaUrl: null,
      },
    ],
    isLoading: false,
  }),
  usePipelineAnalyticsGetMotionEvents: () => ({ data: [], isLoading: false }),
  usePipelineAnalyticsGetAudioEvents: () => ({ data: [], isLoading: false }),
}))

vi.mock('../../training/send-frame-to-training', () => ({
  SendFrameToTrainingButton: () => null,
}))
vi.mock('../CoverageTrack', () => ({
  CoverageTrack: (props: { windowFrom: number; onSeek: (ms: number) => void }) => (
    <button type="button" onClick={() => props.onSeek(props.windowFrom + 60_000)}>
      coverage-click
    </button>
  ),
}))
vi.mock('../EventHeatmap', () => ({
  EventHeatmap: (props: {
    buckets: readonly { index: number }[]
    onSelectBucket: (i: number) => void
  }) => (
    <button type="button" onClick={() => props.onSelectBucket(props.buckets[0]?.index ?? 0)}>
      select-bucket
    </button>
  ),
}))
vi.mock('../EventBucketStrip', () => ({
  EventBucketStrip: (props: {
    clips: readonly { id: string; kind: string; timestamp: number }[]
    busyKey: string | null
    onPlay: (clip: unknown) => void
  }) => (
    <div>
      <span data-testid="busy">{props.busyKey ?? 'none'}</span>
      <button type="button" onClick={() => props.onPlay(props.clips[0])}>
        play-event
      </button>
    </div>
  ),
}))

const { RecordingTimeline } = await import('../RecordingTimeline')
const { RecordedPlaybackProvider, useRecordedPlayback } = await import(
  '../../../contexts/recorded-playback'
)
const { PLAYER_GRACE_MS } = await import('../../../hooks/use-recorded-command')

const sent: string[] = []
let starts = 0
const channel = {
  readyState: 'connecting',
  onopen: null as (() => void) | null,
  onmessage: null,
  send: (data: string) => {
    sent.push(data)
  },
}

function Player() {
  const { registerSessionStarter, bindControlChannel } = useRecordedPlayback()
  useEffect(
    () =>
      registerSessionStarter(() => {
        starts += 1
        // A structural stand-in for RTCDataChannel; only the used members exist.
        bindControlChannel?.(channel as unknown as RTCDataChannel)
      }),
    [registerSessionStarter, bindControlChannel],
  )
  return null
}

function renderTimeline(withPlayer: boolean) {
  return render(
    <RecordedPlaybackProvider>
      {withPlayer ? <Player /> : null}
      <RecordingTimeline
        deviceId={107}
        densityPoints={[{ atMs: MIDNIGHT + 5_000, kind: 'object' }]}
      />
    </RecordedPlaybackProvider>,
  )
}

beforeEach(() => {
  sent.length = 0
  starts = 0
  channel.readyState = 'connecting'
  channel.onopen = null
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('RecordingTimeline with the live player stopped', () => {
  it('a coverage click starts the session and seeks once the channel opens', () => {
    renderTimeline(true)
    fireEvent.click(screen.getByText('coverage-click'))
    expect(starts).toBe(1)
    expect(sent).toEqual([])
    expect(screen.getByText('Starting live session…')).toBeTruthy()

    act(() => {
      channel.readyState = 'open'
      channel.onopen?.()
    })
    const commands = sent.map((raw) => JSON.parse(raw))
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({ t: 'seek' })
  })

  it('an event click with no player says why and never leaves the busy mark spinning', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderTimeline(false)
    fireEvent.click(screen.getByText('select-bucket'))
    fireEvent.click(screen.getByText('play-event'))
    expect(screen.getByTestId('busy').textContent).toBe('object:1')

    act(() => {
      vi.advanceTimersByTime(PLAYER_GRACE_MS + 1)
    })
    expect(screen.getByTestId('busy').textContent).toBe('none')
    expect(screen.getByText(/no live player/)).toBeTruthy()
  })

  it('a later coverage seek does not spin the previously clicked event', () => {
    renderTimeline(true)
    fireEvent.click(screen.getByText('select-bucket'))
    fireEvent.click(screen.getByText('play-event'))
    expect(screen.getByTestId('busy').textContent).toBe('object:1')
    fireEvent.click(screen.getByText('coverage-click'))
    expect(screen.getByTestId('busy').textContent).toBe('none')
  })
})
