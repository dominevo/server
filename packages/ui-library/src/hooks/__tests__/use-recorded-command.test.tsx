// @vitest-environment jsdom
/**
 * A recorded-playback command asked while the live player is stopped is HELD,
 * the session is requested, and the command is sent when the control channel
 * opens. A session that fails says why — a held intent is never dropped silently.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RecordedPlaybackProvider, useRecordedPlayback } from '../../contexts/recorded-playback'
import { SESSION_OPEN_TIMEOUT_MS, useRecordedCommand } from '../use-recorded-command'

interface FakeChannel {
  readyState: string
  onopen: (() => void) | null
  send: (data: string) => void
}

const sent: string[] = []
let starts = 0
let channel: FakeChannel

function makeChannel(): FakeChannel {
  return {
    readyState: 'connecting',
    onopen: null,
    send: (data) => {
      sent.push(data)
    },
  }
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

function Consumer() {
  const handle = useRecordedCommand()
  return (
    <div>
      <button type="button" onClick={() => handle.submit([{ t: 'seek', epoch: 1234 }])}>
        go
      </button>
      <span data-testid="pending">{String(handle.pending)}</span>
      <span data-testid="failure">{handle.failure ?? ''}</span>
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

function renderIt(withStarter: boolean) {
  return render(
    <RecordedPlaybackProvider>
      <Host withStarter={withStarter} />
      <Consumer />
      <Failing />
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
    fireEvent.click(screen.getByText('go'))
    expect(starts).toBe(1)
    expect(sent).toEqual([])
    expect(screen.getByTestId('pending').textContent).toBe('true')

    act(() => {
      channel.readyState = 'open'
      channel.onopen?.()
    })
    expect(sent.map((raw) => JSON.parse(raw))).toEqual([{ t: 'seek', epoch: 1234 }])
    expect(screen.getByTestId('pending').textContent).toBe('false')
  })

  it('names the reason and logs it when the session reports an error', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderIt(true)
    fireEvent.click(screen.getByText('go'))
    fireEvent.click(screen.getByText('fail'))
    expect(screen.getByTestId('failure').textContent).toContain('camera offline')
    expect(screen.getByTestId('pending').textContent).toBe('false')
    expect(warn).toHaveBeenCalled()
    expect(sent).toEqual([])
  })

  it('reports a session that never opens', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderIt(true)
    fireEvent.click(screen.getByText('go'))
    act(() => {
      vi.advanceTimersByTime(SESSION_OPEN_TIMEOUT_MS + 1)
    })
    expect(screen.getByTestId('failure').textContent).toMatch(/did not open in time/)
    expect(warn).toHaveBeenCalled()
  })

  it('says so when there is no player to start', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderIt(false)
    fireEvent.click(screen.getByText('go'))
    expect(screen.getByTestId('failure').textContent).toMatch(/no live player/)
    expect(warn).toHaveBeenCalled()
  })
})
