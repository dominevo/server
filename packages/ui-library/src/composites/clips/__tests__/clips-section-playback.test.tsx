// @vitest-environment jsdom
/**
 * Selecting a clip plays it over the hero player's WebRTC session — never HLS.
 *
 * The panel sends `playClip` (deviceId, clipId, the source row's `addonId` as
 * `provider`, `offsetMs: 0`, the chosen profile) down the `dominevo-control`
 * channel; the broker's clip feeder stops at the clip's last frame. The test
 * watches the frames written to a fake open channel, because that is the wire
 * contract the broker consumes.
 *
 * It also pins the thing that is silently wrong when missing: a clip served as
 * a different twin than the one asked for SAYS so rather than pretending it was
 * the asked-for quality.
 */
import { useEffect } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const PLAYBACK = {
  playbackUrl: '/addon/provider-reolink/clip/107/abc.mp4',
  format: 'mp4',
  served: 'low',
}

const SOURCES = [
  {
    source: 'native:reolink:onboard',
    label: 'SD card',
    // Stamped by the dispatcher on every row, and what the section names on
    // every `listClips` call (D554 amended).
    addonId: 'provider-reolink',
    availability: { state: 'ok' },
  },
]
const CLIPS = [
  {
    id: 'native:reolink:onboard:592:abc',
    source: 'native:reolink:onboard',
    kind: 'native',
    timeRange: {
      startMs: Date.parse('2026-09-20T10:00:00Z'),
      endMs: Date.parse('2026-09-20T10:01:40Z'),
    },
    thumbnailUnavailable: { reason: 'unsupported' },
  },
]

const playbackInputs: unknown[] = []

vi.mock('../../../hooks/use-capability-presence', () => ({
  useCapabilityPresence: () => 'present',
}))

vi.mock('../../../generated/system-hooks', () => ({
  useVideoclipsListSources: () => ({ status: 'success', data: SOURCES }),
  useVideoclipsListClips: () => ({ status: 'success', data: CLIPS }),
  usePipelineAnalyticsGetEventDensity: () => ({ status: 'success', data: [] }),
  useVideoclipsGetClipPlayback: (input: unknown) => {
    playbackInputs.push(input)
    return { status: 'success', data: PLAYBACK }
  },
}))

const { ClipsSection } = await import('../ClipsSection.js')
const { RecordedPlaybackProvider, useRecordedPlayback } = await import(
  '../../../contexts/recorded-playback.js'
)

const sent: string[] = []

/** Binds an already-open fake control channel, as the player does on connect. */
function OpenChannel() {
  const { bindControlChannel } = useRecordedPlayback()
  useEffect(() => {
    const channel = {
      readyState: 'open',
      send: (data: string) => {
        sent.push(data)
      },
    }
    // A structural stand-in for RTCDataChannel; only the used members exist.
    bindControlChannel?.(channel as unknown as RTCDataChannel)
  }, [bindControlChannel])
  return null
}

function renderSection() {
  return render(
    <RecordedPlaybackProvider>
      <OpenChannel />
      <ClipsSection deviceId={107} />
    </RecordedPlaybackProvider>,
  )
}

describe('ClipsSection — selecting a clip', () => {
  it('sends playClip with the source addonId as provider over the control channel', () => {
    sent.length = 0
    renderSection()
    fireEvent.click(screen.getAllByRole('button', { name: /native:reolink:onboard/ })[0]!)
    const commands = sent.map((raw) => JSON.parse(raw))
    expect(commands).toContainEqual({
      t: 'playClip',
      deviceId: 107,
      clipId: 'native:reolink:onboard:592:abc',
      provider: 'provider-reolink',
      offsetMs: 0,
      profile: 'low',
    })
  })

  it('asks for a twin on the ONE quality scale, and says which one was served', () => {
    renderSection()
    fireEvent.click(screen.getAllByRole('button', { name: /native:reolink:onboard/ })[0]!)
    expect(playbackInputs.at(-1)).toMatchObject({
      deviceId: 107,
      clipId: 'native:reolink:onboard:592:abc',
      profile: 'low',
    })
    expect(screen.queryByText(/this clip has no/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'high' }))
    expect(playbackInputs.at(-1)).toMatchObject({ profile: 'high' })
    expect(screen.getByText(/this clip has no high twin/i)).toBeTruthy()
  })
})
