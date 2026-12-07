// @vitest-environment jsdom
/**
 * The hero player is the ONLY place recordings and clips play, so it registers
 * how to start its own session: a stopped player is started by a recorded
 * intent, and after a FAILED attempt the retry is a real reconnect (the player
 * is torn down and brought back), not a no-op on an already-"playing" panel.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let mounts = 0
let reportError: ((message: string) => void) | null = null

vi.mock('../camera-stream-player', () => ({
  CameraStreamPlayer: ({ onError }: { onError?: (message: string) => void }) => {
    useEffect(() => {
      mounts += 1
    }, [])
    reportError = onError ?? null
    return <div data-testid="player" />
  },
}))

import { RecordedPlaybackProvider } from '../../contexts/recorded-playback'
import { useRecordedCommand } from '../../hooks/use-recorded-command'
import { StreamPanel, type StreamPanelProps } from '../stream-panel'

const never = vi.fn()

function Asker() {
  const handle = useRecordedCommand(107)
  return (
    <div>
      <button type="button" onClick={() => handle.submit([{ t: 'seek', epoch: 1 }])}>
        ask
      </button>
      <span data-testid="failure">{handle.failure ?? ''}</span>
    </div>
  )
}

function renderPanel(): void {
  const props = {
    serverUrl: 'http://hub',
    createSession: never,
    sendAnswer: never,
    handleOffer: never,
    getIceServers: never,
    addIceCandidate: never,
    getIceCandidates: never,
    closeSession: never,
    getSessionState: never,
    showPlayStop: true,
    autoPlay: false,
  } as unknown as StreamPanelProps
  render(
    <RecordedPlaybackProvider>
      <StreamPanel {...props} />
      <Asker />
    </RecordedPlaybackProvider>,
  )
}

beforeEach(() => {
  mounts = 0
  reportError = null
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('StreamPanel session starter', () => {
  it('a recorded intent starts a stopped player', () => {
    renderPanel()
    expect(screen.queryByTestId('player')).toBeNull()
    fireEvent.click(screen.getByText('ask'))
    expect(screen.getByTestId('player')).toBeTruthy()
    expect(mounts).toBe(1)
  })

  it('after a failed session the next intent reconnects the player and the failure is named', () => {
    renderPanel()
    fireEvent.click(screen.getByText('ask'))
    act(() => reportError?.('camera offline'))
    expect(screen.getByTestId('failure').textContent).toContain('camera offline')

    fireEvent.click(screen.getByText('ask'))
    // Torn down first, then brought back — a real reconnect.
    expect(screen.queryByTestId('player')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(60)
    })
    expect(screen.getByTestId('player')).toBeTruthy()
    expect(mounts).toBe(2)
  })
})
