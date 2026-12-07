// @vitest-environment jsdom
/**
 * "Open clip" in the event detail is a modal with a WebRTC player limited to
 * that clip: it sends `playClip` for the clip over the session's control
 * channel (offset 0, source addonId as provider) — it opens no new tab. It
 * waits for a player that mounts late, and names a broker `error` instead of
 * leaving a blank player.
 */
import { RecordedPlaybackProvider, useRecordedPlayback } from '@dominevo/ui-library'
import { act, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sent: string[] = []
let panelDelayMs = 0
let channel: { readyState: string; onmessage: ((e: { data: string }) => void) | null } | null = null

vi.mock('../../device/PanelContent', () => ({
  /** Stands in for the StreamPanel: its starter opens an already-open control channel. */
  StreamPanelContent: function FakePanel() {
    const { bindControlChannel, registerSessionStarter } = useRecordedPlayback()
    useEffect(() => {
      let unregister: (() => void) | null = null
      const timer = setTimeout(() => {
        unregister = registerSessionStarter(() => {
          const fake = {
            readyState: 'open',
            onmessage: null as ((e: { data: string }) => void) | null,
            send: (data: string) => {
              sent.push(data)
            },
          }
          channel = fake
          // A structural stand-in for RTCDataChannel; only the used members exist.
          bindControlChannel?.(fake as unknown as RTCDataChannel)
        })
      }, panelDelayMs)
      return () => {
        clearTimeout(timer)
        unregister?.()
      }
    }, [bindControlChannel, registerSessionStarter])
    return null
  },
}))

const { ClipPlayerDialog } = await import('../ClipPlayerDialog')

function renderDialog() {
  return render(
    <RecordedPlaybackProvider>
      <ClipPlayerDialog
        deviceId={107}
        clipId="native:reolink:onboard:592:abc"
        provider="provider-reolink"
        title="Front door"
        onClose={() => {}}
      />
    </RecordedPlaybackProvider>,
  )
}

beforeEach(() => {
  sent.length = 0
  panelDelayMs = 0
  channel = null
})

describe('ClipPlayerDialog', () => {
  it('plays the clip over the WebRTC session and opens no window', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    renderDialog()
    await waitFor(() => {
      expect(sent.map((raw) => JSON.parse(raw))).toContainEqual({
        t: 'playClip',
        deviceId: 107,
        clipId: 'native:reolink:onboard:592:abc',
        provider: 'provider-reolink',
        offsetMs: 0,
      })
    })
    expect(open).not.toHaveBeenCalled()
  })

  it('still plays when the player registers AFTER the dialog asked (open race)', async () => {
    panelDelayMs = 300
    renderDialog()
    await waitFor(
      () => {
        expect(sent).toHaveLength(1)
      },
      { timeout: 1200 },
    )
    expect(JSON.parse(sent[0] ?? '{}')).toMatchObject({ t: 'playClip', deviceId: 107 })
  })

  it('names the reason when the broker cannot play the clip', async () => {
    renderDialog()
    await waitFor(() => expect(sent).toHaveLength(1))
    act(() => {
      channel?.onmessage?.({ data: JSON.stringify({ t: 'state', state: 'error' }) })
    })
    expect(await screen.findByText(/could not play this recording/)).toBeTruthy()
  })
})
