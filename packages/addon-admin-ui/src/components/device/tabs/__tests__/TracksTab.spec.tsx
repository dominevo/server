/// <reference types="@testing-library/jest-dom" />
/**
 * The Tracks tab with its "Show unconfirmed" switch (planning#1377), against a fake device proxy.
 *
 * Disarm: pass `notifiedOnly: false` with the switch off, and (a) fails; swallow the label
 * rejection, and (b) fails; draw the label buttons whatever `canLabel` says, and (c) fails; render
 * the empty state while the discard read is pending, and (e) fails.
 */
import type { DiscardedTrack, Track } from '@dominevo/types'
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

expect.extend(jestDomMatchers)

interface FakeAnalytics {
  getActiveTracks: ReturnType<typeof vi.fn>
  listTracks: ReturnType<typeof vi.fn>
  listDiscardedTracks: ReturnType<typeof vi.fn>
  labelDiscardedTrack: ReturnType<typeof vi.fn>
  getTrack: ReturnType<typeof vi.fn>
}

const fake: { analytics: FakeAnalytics } = {
  analytics: {
    getActiveTracks: vi.fn(),
    listTracks: vi.fn(),
    listDiscardedTracks: vi.fn(),
    labelDiscardedTrack: vi.fn(),
    getTrack: vi.fn(),
  },
}

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useSystem: () => ({ trpcClient: {} }),
  useDeviceProxy: () => ({ pipelineAnalytics: fake.analytics }),
}))
vi.mock('../TrackNotifications', () => ({ TrackNotifications: () => null }))

import { TracksTab } from '../TracksTab'

function track(trackId: string, lastSeen: number): Track {
  return {
    trackId,
    deviceId: 101,
    className: 'person',
    firstSeen: lastSeen - 1_000,
    lastSeen,
    positions: [],
    snapshots: [],
    zonesVisited: [],
    totalDistance: 0,
    state: 'left',
    active: false,
  }
}

const DISCARD: DiscardedTrack = {
  ...track('d1', 1_700_000_000_000),
  discard: {
    reason: 'scored-below-threshold',
    decidedAt: 1,
    notified: false,
    collapsedCount: 1,
    cell: '0:0',
    bestScore: 0.3,
    appliedMinConfidence: 0.4,
  },
}

function renderTab(props: { canLabel?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <TracksTab deviceId={101} {...props} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  fake.analytics.getActiveTracks.mockReset().mockResolvedValue([])
  fake.analytics.listTracks.mockReset().mockResolvedValue([])
  fake.analytics.listDiscardedTracks.mockReset().mockResolvedValue([DISCARD])
  fake.analytics.labelDiscardedTrack.mockReset().mockResolvedValue(DISCARD)
  fake.analytics.getTrack.mockReset().mockResolvedValue(null)
})

describe('TracksTab unconfirmed tracks', () => {
  it('asks for notified discards only with the switch off, and every discard with it on', async () => {
    renderTab()
    await waitFor(() => expect(fake.analytics.listDiscardedTracks).toHaveBeenCalled())
    expect(fake.analytics.listDiscardedTracks).toHaveBeenLastCalledWith(
      expect.objectContaining({ notifiedOnly: true }),
    )
    fireEvent.click(screen.getByRole('switch', { name: 'Show unconfirmed' }))
    await waitFor(() =>
      expect(fake.analytics.listDiscardedTracks).toHaveBeenLastCalledWith(
        expect.objectContaining({ notifiedOnly: false }),
      ),
    )
  })

  it('says the label was not saved when labelDiscardedTrack rejects', async () => {
    fake.analytics.labelDiscardedTrack.mockRejectedValue(new Error('boom'))
    renderTab({ canLabel: true })
    fireEvent.click(await screen.findByText(/Unconfirmed · /))
    fireEvent.click(await screen.findByRole('button', { name: 'It was real' }))
    expect(await screen.findByText('The label was not saved')).toBeInTheDocument()
    expect(fake.analytics.labelDiscardedTrack).toHaveBeenCalledWith({
      trackId: 'd1',
      label: 'was-real',
    })
  })

  it('offers no label buttons without the labelling permission', async () => {
    renderTab({ canLabel: false })
    fireEvent.click(await screen.findByText(/Unconfirmed · /))
    await screen.findByText('Best score 0.30 against a bar of 0.40')
    expect(screen.queryByRole('button', { name: 'It was real' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Correct discard' })).not.toBeInTheDocument()
  })

  it('shows the error box when the discard read fails, not an empty list', async () => {
    fake.analytics.listDiscardedTracks.mockRejectedValue(new Error('down'))
    renderTab()
    expect(await screen.findByText('Unconfirmed tracks could not be read')).toBeInTheDocument()
    expect(screen.queryByText('No completed tracks yet')).not.toBeInTheDocument()
  })

  it('does not say there are no tracks while the discard read is still pending', async () => {
    let answer: (rows: readonly DiscardedTrack[]) => void = () => {}
    fake.analytics.listDiscardedTracks.mockReturnValue(
      new Promise<readonly DiscardedTrack[]>((resolve) => {
        answer = resolve
      }),
    )
    renderTab()
    await waitFor(() => expect(fake.analytics.listDiscardedTracks).toHaveBeenCalled())
    await waitFor(() => expect(fake.analytics.listTracks).toHaveBeenCalled())
    expect(screen.queryByText('No completed tracks yet')).not.toBeInTheDocument()
    answer([])
    expect(await screen.findByText('No completed tracks yet')).toBeInTheDocument()
  })
})

describe('TracksTab kept tracks are listed light (planning#1742)', () => {
  const listed: Track = { ...track('k1', 1_700_000_000_000), observations: 7 }
  const full: Track = {
    ...listed,
    positions: [
      { x: 0.125, y: 0.5, timestamp: 1_700_000_000_000, bbox: { x: 1, y: 2, w: 3, h: 4 } },
    ],
  }

  beforeEach(() => {
    fake.analytics.listTracks.mockResolvedValue([listed])
    fake.analytics.listDiscardedTracks.mockResolvedValue([])
  })

  it('asks for the slim list and counts the points without reading them', async () => {
    renderTab()
    expect(await screen.findByText('7 pts')).toBeInTheDocument()
    expect(fake.analytics.listTracks).toHaveBeenCalledWith({ limit: 20, projection: 'slim' })
    expect(fake.analytics.getTrack).not.toHaveBeenCalled()
  })

  it('reads the points of the one row that is opened', async () => {
    fake.analytics.getTrack.mockResolvedValue(full)
    renderTab()
    fireEvent.click(await screen.findByText('7 pts'))
    expect(await screen.findByText('0.125')).toBeInTheDocument()
    expect(fake.analytics.getTrack).toHaveBeenCalledWith({ trackId: 'k1' })
  })

  it('says the points could not be read, not that there are none', async () => {
    fake.analytics.getTrack.mockRejectedValue(new Error('down'))
    renderTab()
    fireEvent.click(await screen.findByText('7 pts'))
    expect(
      await screen.findByText('The points of this track could not be read'),
    ).toBeInTheDocument()
  })

  it('shows no count on a row that carries none, and still reads its points', async () => {
    fake.analytics.listTracks.mockResolvedValue([track('k2', 1_700_000_000_000)])
    fake.analytics.getTrack.mockResolvedValue({ ...full, trackId: 'k2' })
    renderTab()
    const distance = await screen.findByText('0cm')
    expect(screen.queryByText(/\d+ pts/)).not.toBeInTheDocument()
    fireEvent.click(distance)
    expect(await screen.findByText('0.125')).toBeInTheDocument()
  })

  it('draws an opened discarded row from the points it carries, with no read', async () => {
    fake.analytics.listTracks.mockResolvedValue([])
    fake.analytics.listDiscardedTracks.mockResolvedValue([
      { ...DISCARD, positions: full.positions },
    ])
    renderTab()
    fireEvent.click(await screen.findByText('1 pts'))
    expect(await screen.findByText('0.125')).toBeInTheDocument()
    expect(fake.analytics.getTrack).not.toHaveBeenCalled()
  })

  it('says the track is gone, with no empty table, when getTrack answers null', async () => {
    renderTab()
    fireEvent.click(await screen.findByText('7 pts'))
    expect(await screen.findByText('This track is no longer available')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})
