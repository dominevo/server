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
}

const fake: { analytics: FakeAnalytics } = {
  analytics: {
    getActiveTracks: vi.fn(),
    listTracks: vi.fn(),
    listDiscardedTracks: vi.fn(),
    labelDiscardedTrack: vi.fn(),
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
