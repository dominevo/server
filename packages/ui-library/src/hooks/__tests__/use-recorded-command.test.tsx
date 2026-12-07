// @vitest-environment jsdom
/**
 * A recorded-playback intent asked while the live player is stopped is HELD,
 * the session is requested, and the commands are sent when the control channel
 * opens. The newest intent wins across consumers, an owner that unmounts takes
 * its intent with it, and an intent that cannot be delivered says why — a held
 * intent is never dropped silently.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RecordedPlaybackProvider, useRecordedPlayback } from '../../contexts/recorded-playback'
import {
  PLAYER_GRACE_MS,
  SESSION_OPEN_TIMEOUT_MS,
  useRecordedCommand,
} from '../use-recorded-command'

interface FakeChannel {
  readyState: string
  onopen: (() => void) | null
  onmessage: ((e: { data: string }) => void) | null
  send: (data: string) => void
}

const sent: string[] = []
let starts = 0
let channel: FakeChannel

function makeChannel(): FakeChannel {
  return {
    readyState: 'connecting',
    onopen: null,
    onmessage: null,
    send: (data) => {
      sent.push(data)
    },
  }
}

function openChannel(): void {
  act(() => {
    channel.readyState = 'open'
    channel.onopen?.()
  })
}

/** Plays the StreamPanel's part: registers a starter that binds a not-yet-open channel. */
function Host({ withStarter }: { readonly withStarter: boolean }) {
  const { registerSessionStarter, bindControlChannel } = useRecordedPlayback()
  useEffect(() => {
    if (!withStarter) return undefined
    return registerSessionStarter(() => {
      starts += 1
      // A structural stand-in for RTCDataChannel; only the used members exist.
      bindControlChannel?.(channel as unknown as RTCDataChannel)
    })
  }, [withStarter, registerSessionStarter, bindControlChannel])
  return null
}

function Consumer({ name, epoch }: { readonly name: string; readonly epoch: number }) {
  const handle = useRecordedCommand(107)
  return (
    <div>
      <button type="button" onClick={() => handle.submit([{ t: 'seek', epoch }])}>
        go-{name}
      </button>
      <span data-testid={`pending-${name}`}>{String(handle.pending)}</span>
      <span data-testid={`failure-${name}`}>{handle.failure ?? ''}</span>
      <span data-testid={`playback-${name}`}>{handle.playbackError ?? ''}</span>
    </div>
  )
}

function Failing() {
  const { reportSessionError } = useRecordedPlayback()
  return (
    <button type="button" onClick={() => reportSessionError('camera offline')}>
      fail
    </button>
  )
}

function Broker() {
  const { bindControlChannel } = useRecordedPlayback()
  return (
    <button
      type="button"
      onClick={() => {
        act(() => {
          channel.onmessage?.({ data: JSON.stringify({ t: 'state', state: 'error' }) })
        })
      }}
    >
      broker-error {String(bindControlChannel !== null)}
    </button>
  )
}

function renderIt(withStarter: boolean) {
  return render(
    <RecordedPlaybackProvider>
      <Host withStarter={withStarter} />
      <Consumer name="a" epoch={1234} />
      <Failing />
      <Broker />
    </RecordedPlaybackProvider>,
  )
}

beforeEach(() => {
  sent.length = 0
  starts = 0
  channel = makeChannel()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useRecordedCommand', () => {
  it('starts the session, holds the command, sends it once the channel opens', () => {
    renderIt(true)
    fireEvent.click(screen.getByText('go-a'))
    expect(starts).toBe(1)
    expect(sent).toEqual([])
    expect(screen.getByTestId('pending-a').textContent).toBe('true')

    openChannel()
    expect(sent.map((raw) => JSON.parse(raw))).toEqual([{ t: 'seek', epoch: 1234 }])
    expect(screen.getByTestId('pending-a').textContent).toBe('false')
  })

  it('names the reason and logs it, tagged with the device, when the session errors', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderIt(true)
    fireEvent.click(screen.getByText('go-a'))
    fireEvent.click(screen.getByText('fail'))
    expect(screen.getByTestId('failure-a').textContent).toContain('camera offline')
    expect(screen.getByTestId('pending-a').textContent).toBe('false')
    expect(warn).toHaveBeenCalledWith(
      '[recorded-playback] intent dropped',
      expect.objectContaining({ tags: { deviceId: 107 } }),
    )
    expect(sent).toEqual([])
  })

  it('reports a session that never opens', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderIt(true)
    fireEvent.click(screen.getByText('go-a'))
    act(() => {
      vi.advanceTimersByTime(SESSION_OPEN_TIMEOUT_MS + 1)
    })
    expect(screen.getByTestId('failure-a').textContent).toMatch(/did not open in time/)
    expect(warn).toHaveBeenCalled()
  })

  it('says so when no player ever registers', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderIt(false)
    fireEvent.click(screen.getByText('go-a'))
    expect(screen.getByTestId('pending-a').textContent).toBe('true')
    act(() => {
      vi.advanceTimersByTime(PLAYER_GRACE_MS + 1)
    })
    expect(screen.getByTestId('failure-a').textContent).toMatch(/no live player/)
    expect(screen.getByTestId('pending-a').textContent).toBe('false')
    expect(warn).toHaveBeenCalled()
  })

  it('starts a player that mounts AFTER the intent was asked (open race)', () => {
    function Late() {
      const [mounted, setMounted] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setMounted(true)}>
            mount-player
          </button>
          <Host withStarter={mounted} />
        </>
      )
    }
    render(
      <RecordedPlaybackProvider>
        <Late />
        <Consumer name="a" epoch={77} />
      </RecordedPlaybackProvider>,
    )
    fireEvent.click(screen.getByText('go-a'))
    expect(starts).toBe(0)
    fireEvent.click(screen.getByText('mount-player'))
    expect(starts).toBe(1)
    openChannel()
    expect(sent.map((raw) => JSON.parse(raw))).toEqual([{ t: 'seek', epoch: 77 }])
  })

  it('the newest intent wins across consumers: the older one is never delivered', () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    render(
      <RecordedPlaybackProvider>
        <Host withStarter />
        <Consumer name="clip" epoch={1} />
        <Consumer name="timeline" epoch={2} />
      </RecordedPlaybackProvider>,
    )
    fireEvent.click(screen.getByText('go-clip'))
    fireEvent.click(screen.getByText('go-timeline'))
    expect(screen.getByTestId('pending-clip').textContent).toBe('false')
    expect(screen.getByTestId('pending-timeline').textContent).toBe('true')
    openChannel()
    expect(sent.map((raw) => JSON.parse(raw))).toEqual([{ t: 'seek', epoch: 2 }])
  })

  it('an owner that unmounts mid-hold takes its intent with it', () => {
    function Toggle() {
      const [shown, setShown] = useState(true)
      return (
        <>
          <button type="button" onClick={() => setShown(false)}>
            unmount
          </button>
          {shown ? <Consumer name="a" epoch={9} /> : null}
        </>
      )
    }
    render(
      <RecordedPlaybackProvider>
        <Host withStarter />
        <Toggle />
      </RecordedPlaybackProvider>,
    )
    fireEvent.click(screen.getByText('go-a'))
    fireEvent.click(screen.getByText('unmount'))
    openChannel()
    expect(sent).toEqual([])
  })

  it('names the broker error for the intent that was delivered', () => {
    renderIt(true)
    fireEvent.click(screen.getByText('go-a'))
    openChannel()
    expect(screen.getByTestId('playback-a').textContent).toBe('')
    fireEvent.click(screen.getByText(/broker-error/))
    expect(screen.getByTestId('playback-a').textContent).toMatch(/could not play this recording/)
  })

  it('a stale session error does not fail a NEW intent at once', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderIt(true)
    fireEvent.click(screen.getByText('fail'))
    fireEvent.click(screen.getByText('go-a'))
    expect(screen.getByTestId('failure-a').textContent).toBe('')
    expect(screen.getByTestId('pending-a').textContent).toBe('true')
    openChannel()
    expect(sent).toHaveLength(1)
  })
})
