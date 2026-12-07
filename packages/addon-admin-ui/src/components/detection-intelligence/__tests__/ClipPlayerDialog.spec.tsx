// @vitest-environment jsdom
/**
 * "Open clip" in the event detail is a modal with a WebRTC player limited to
 * that clip: it sends `playClip` for the clip over the session's control
 * channel (offset 0, source addonId as provider) — it opens no new tab.
 */
import { RecordedPlaybackProvider, useRecordedPlayback } from '@dominevo/ui-library'
import { render, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { describe, expect, it, vi } from 'vitest'

const sent: string[] = []

vi.mock('../../device/PanelContent', () => ({
  /** Stands in for the StreamPanel: its starter opens an already-open control channel. */
  StreamPanelContent: function FakePanel() {
    const { bindControlChannel, registerSessionStarter } = useRecordedPlayback()
    useEffect(
      () =>
        registerSessionStarter(() => {
          const channel = {
            readyState: 'open',
            send: (data: string) => {
              sent.push(data)
            },
          }
          // A structural stand-in for RTCDataChannel; only the used members exist.
          bindControlChannel?.(channel as unknown as RTCDataChannel)
        }),
      [bindControlChannel, registerSessionStarter],
    )
    return null
  },
}))

const { ClipPlayerDialog } = await import('../ClipPlayerDialog')

describe('ClipPlayerDialog', () => {
  it('plays the clip over the WebRTC session and opens no window', async () => {
    sent.length = 0
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    render(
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
})
