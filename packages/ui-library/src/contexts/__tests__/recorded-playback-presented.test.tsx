// @vitest-environment jsdom
/**
 * The recorded-playback provider names the frame the browser PRESENTED (not the
 * hub's send cursor), forgets that mapping on every pointer move, and carries a
 * half-delivered intent across a channel that closed under it.
 */
import { act, render, screen } from '@testing-library/react'
import { StrictMode, useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RecordedPlaybackProvider, useRecordedPlayback } from '../recorded-playback'

interface FakeChannel {
  readyState: string
  onopen: (() => void) | null
  onclose: (() => void) | null
  onmessage: ((e: { data: string }) => void) | null
  send: (data: string) => void
}

type FrameCb = (now: number, meta?: { rtpTimestamp?: number }) => void

const sent: string[] = []
let channel: FakeChannel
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

function makeChannel(onSend?: (data: string) => void): FakeChannel {
  const ch: FakeChannel = {
    readyState: 'open',
    onopen: null,
    onclose: null,
    onmessage: null,
    send: (data) => {
      sent.push(data)
      onSend?.(data)
    },
  }
  return ch
}

let api: ReturnType<typeof useRecordedPlayback>

function Probe() {
  const recorded = useRecordedPlayback()
  api = recorded
  useEffect(() => recorded.registerVideo(() => video), [recorded.registerVideo])
  return (
    <div>
      <span data-testid="presented">{String(recorded.presentedMs)}</span>
      <span data-testid="position">{String(recorded.positionMs)}</span>
      <span data-testid="failure">{recorded.intentFailure?.message ?? ''}</span>
      <span data-testid="held">{String(recorded.heldIntentId)}</span>
    </div>
  )
}

function bind(ch: FakeChannel): void {
  act(() => api.bindControlChannel?.(ch as unknown as RTCDataChannel))
}

function position(msg: Record<string, unknown>): void {
  act(() => channel.onmessage?.({ data: JSON.stringify({ t: 'position', ...msg }) }))
}

function present(rtpTimestamp: number): void {
  act(() => {
    const cb = frameCb
    frameCb = null
    cb?.(0, { rtpTimestamp })
  })
}

beforeEach(() => {
  sent.length = 0
  frameCb = null
  channel = makeChannel()
  vi.spyOn(console, 'debug').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('presented frame', () => {
  it('names the frame on screen, behind the hub send cursor', () => {
    render(
      <RecordedPlaybackProvider>
        <Probe />
      </RecordedPlaybackProvider>,
    )
    bind(channel)
    position({ epochMs: 10_000, rtpTs: 900_000 })
    expect(screen.getByTestId('position').textContent).toBe('10000')
    present(900_000 - 45_000)
    expect(screen.getByTestId('presented').textContent).toBe('9500')
  })

  it('a seek forgets the old mapping until the hub answers with a new position', () => {
    render(
      <RecordedPlaybackProvider>
        <Probe />
      </RecordedPlaybackProvider>,
    )
    bind(channel)
    position({ epochMs: 10_000, rtpTs: 0 })
    present(0)
    expect(screen.getByTestId('presented').textContent).toBe('10000')

    act(() => void api.send({ t: 'seek', epoch: 500_000 }))
    expect(screen.getByTestId('presented').textContent).toBe('null')
    // A frame still in flight from before the seek maps to nothing.
    present(9_000)
    expect(screen.getByTestId('presented').textContent).toBe('null')
  })

  it('stays null when the hub sends no RTP stamp (the caller keeps the send cursor)', () => {
    render(
      <RecordedPlaybackProvider>
        <Probe />
      </RecordedPlaybackProvider>,
    )
    bind(channel)
    position({ epochMs: 10_000 })
    expect(frameCb).toBeNull()
    expect(screen.getByTestId('presented').textContent).toBe('null')
  })
})

describe('an intent across a channel that closed mid-delivery', () => {
  it('is held again whole and delivered on the next channel, not failed', () => {
    render(
      <RecordedPlaybackProvider>
        <Probe />
      </RecordedPlaybackProvider>,
    )
    // The channel dies right after the first command went out.
    const dying = makeChannel(() => {
      dying.readyState = 'closed'
    })
    channel = dying
    bind(dying)

    act(() => {
      api.submitIntent(
        [
          { t: 'seek', epoch: 1234 },
          { t: 'setRate', rate: 1 },
        ],
        107,
      )
    })
    expect(sent.map((raw) => JSON.parse(raw))).toEqual([{ t: 'seek', epoch: 1234 }])
    expect(screen.getByTestId('failure').textContent).toBe('')
    expect(screen.getByTestId('held').textContent).not.toBe('null')

    sent.length = 0
    const next = makeChannel()
    channel = next
    bind(next)
    // The WHOLE batch is replayed: the seek already sent reached the dead session.
    expect(sent.map((raw) => JSON.parse(raw))).toEqual([
      { t: 'seek', epoch: 1234 },
      { t: 'setRate', rate: 1 },
    ])
    expect(screen.getByTestId('held').textContent).toBe('null')
    expect(screen.getByTestId('failure').textContent).toBe('')
  })
})

describe('a re-held intent is superseded by what the operator did since', () => {
  function holdAfterDeath(): void {
    const dying = makeChannel(() => {
      dying.readyState = 'closed'
    })
    channel = dying
    bind(dying)
    act(() => {
      api.submitIntent(
        [
          { t: 'seek', epoch: 1234 },
          { t: 'setRate', rate: 1 },
        ],
        107,
      )
    })
    expect(screen.getByTestId('held').textContent).not.toBe('null')
    sent.length = 0
  }

  it.each([
    ['goLive', { t: 'goLive' }],
    ['a plain seek', { t: 'seek', epoch: 99 }],
    ['a drag commit', { t: 'scrubCommit', epoch: 99 }],
  ] as const)('%s clears it, so the reconnect does not undo it', (_name, cmd) => {
    render(
      <RecordedPlaybackProvider>
        <Probe />
      </RecordedPlaybackProvider>,
    )
    holdAfterDeath()
    act(() => void api.send(cmd))
    expect(screen.getByTestId('held').textContent).toBe('null')

    const next = makeChannel()
    channel = next
    bind(next)
    expect(sent).toEqual([])
  })

  it('a command that does not move the pointer leaves it held', () => {
    render(
      <RecordedPlaybackProvider>
        <Probe />
      </RecordedPlaybackProvider>,
    )
    holdAfterDeath()
    act(() => void api.send({ t: 'setProfile', profile: 'low' }))
    expect(screen.getByTestId('held').textContent).not.toBe('null')
  })
})

describe('presented clock under StrictMode', () => {
  it('still produces presentedMs after the dev double-mount', () => {
    render(
      <StrictMode>
        <RecordedPlaybackProvider>
          <Probe />
        </RecordedPlaybackProvider>
      </StrictMode>,
    )
    bind(channel)
    position({ epochMs: 10_000, rtpTs: 900_000 })
    present(900_000 - 45_000)
    expect(screen.getByTestId('presented').textContent).toBe('9500')
  })

  it('a position without an RTP stamp clears the previous presented epoch', () => {
    render(
      <RecordedPlaybackProvider>
        <Probe />
      </RecordedPlaybackProvider>,
    )
    bind(channel)
    position({ epochMs: 10_000, rtpTs: 0 })
    present(0)
    expect(screen.getByTestId('presented').textContent).toBe('10000')
    position({ epochMs: 11_000 })
    expect(screen.getByTestId('presented').textContent).toBe('null')
  })
})
