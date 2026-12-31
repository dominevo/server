/// <reference types="@testing-library/jest-dom" />
/**
 * The discarded-tracks view of the Detection page (planning#1377), against a fake hub.
 *
 * Disarm: read a failed report as `[]` and "could not be read" fails; write the bar from anything
 * but the Apply press and the write cases fail; refetch the queue after a label and "stays where it
 * is" fails; clear the cards before the next batch arrived and "keeps them when the read fails" fails.
 */
import type { DiscardBarProposal, DiscardedTrack, DiscardReportRow } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

expect.extend(jestDomMatchers)

const hub = vi.hoisted(() => ({
  report: vi.fn(),
  queue: vi.fn(),
  media: vi.fn(),
  label: vi.fn(),
  write: vi.fn(),
  form: vi.fn(),
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useSystem: () => ({
    trpcClient: {
      pipelineAnalytics: {
        getDiscardReport: { query: hub.report },
        listDiscardLabelQueue: { query: hub.queue },
        listDiscardedTrackMedia: { query: hub.media },
        labelDiscardedTrack: { mutate: hub.label },
      },
      deviceManager: {
        updateDeviceField: { mutate: hub.write },
        getDeviceSettingsAggregate: { query: hub.form },
      },
    },
  }),
}))
vi.mock('../../../hooks/useDevice', () => ({
  useDeviceList: () => ({
    data: [
      { id: 101, name: 'North camera', type: 'camera', stableId: 'a', parentDeviceId: null },
      { id: 102, name: 'South camera', type: 'camera', stableId: 'b', parentDeviceId: null },
    ],
  }),
}))
vi.mock('../../../lib/authed-media', () => ({
  useAuthedImage: (url: string | undefined) => ({ src: url ?? null, failed: false }),
}))

import { DiscardReportView } from '../DiscardReportView'

function row(proposal: DiscardBarProposal, over: Partial<DiscardReportRow> = {}): DiscardReportRow {
  return {
    deviceId: 101,
    discarded: 300,
    labelled: 34,
    wasReal: 11,
    correctDiscard: 23,
    bar: 0.4,
    gateEnabled: true,
    proposal,
    distribution: [{ from: 0.35, wasReal: 9, correctDiscard: 2 }],
    ...over,
  }
}

const LOWER: DiscardBarProposal = {
  kind: 'lower',
  bar: 0.35,
  realRecovered: 9,
  realTotal: 11,
  wrongAdmitted: 2,
  wrongTotal: 23,
}

function discarded(trackId: string): DiscardedTrack {
  return {
    trackId,
    deviceId: 101,
    className: 'person',
    firstSeen: 1_000,
    lastSeen: 2_000,
    positions: [],
    snapshots: [],
    zonesVisited: [],
    totalDistance: 0,
    state: 'left',
    active: false,
    discard: {
      reason: 'scored-below-threshold',
      decidedAt: 2_000,
      notified: false,
      collapsedCount: 1,
      cell: '0:0',
      bestScore: 0.38,
      appliedMinConfidence: 0.4,
    },
  }
}

function Address() {
  return <output data-testid="address">{useLocation().search}</output>
}

function renderView(search = '?view=discarded') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = (refreshToken: number) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/detection${search}`]}>
        <DiscardReportView refreshToken={refreshToken} />
        <Address />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const { rerender } = render(view(0))
  let presses = 0
  return { pressRefresh: () => rerender(view(++presses)) }
}

/** The device's settings form, as far as it says who owns the bar. */
const OWNED_FORM = {
  sections: [
    {
      id: 'gate',
      title: 'Gate',
      fields: [
        {
          type: 'number',
          key: 'confirmationGateMinConfidence',
          label: 'Bar',
          writerCapName: 'owner-cap',
          writerAddonId: 'owner-addon',
        },
      ],
    },
  ],
}

async function cardAt(index: number) {
  const card = (await screen.findAllByTestId('discard-card'))[index]
  if (card === undefined) throw new Error('no card')
  return card
}

const pressWasReal = async (index: number) =>
  fireEvent.click(within(await cardAt(index)).getByRole('button', { name: 'It was real' }))

const loadNext = () => screen.queryByRole('button', { name: 'Load the next 20' })

const address = () => screen.getByTestId('address').textContent

beforeEach(() => {
  hub.report.mockReset().mockResolvedValue([row(LOWER)])
  hub.queue.mockReset().mockResolvedValue([discarded('t1'), discarded('t2')])
  hub.media.mockReset().mockResolvedValue([])
  hub.label
    .mockReset()
    .mockImplementation(async (input: { trackId: string; label: string | null }) => {
      const base = discarded(input.trackId)
      return {
        ...base,
        discard: { ...base.discard, ...(input.label === null ? {} : { label: input.label }) },
        retrainPicture: 'added',
      }
    })
  hub.write.mockReset().mockResolvedValue({ success: true })
  hub.form.mockReset().mockResolvedValue(OWNED_FORM)
})

describe('the report', () => {
  it('gives every proposal kind and keep reason its own words', async () => {
    hub.report.mockResolvedValue(
      (
        [
          LOWER,
          { kind: 'needs-labels', missing: 14 },
          { kind: 'keep', reason: 'too-few-real' },
          { kind: 'keep', reason: 'too-many-wrong' },
          { kind: 'keep', reason: 'gate-off' },
          { kind: 'keep', reason: 'bar-at-floor' },
          { kind: 'cannot-measure' },
        ] satisfies DiscardBarProposal[]
      ).map((proposal, i) => row(proposal, { deviceId: 200 + i })),
    )
    renderView()
    for (const words of [
      'recovers 9 real of 11, lets in 2 false',
      '14 more labels needed',
      'almost all discards are right',
      'lowering it would let in too many false ones',
      'there is no bar to change',
      'the bar is already at its lowest',
      'the camera settings could not be read',
    ]) {
      expect(await screen.findByText(words, { exact: false })).toBeInTheDocument()
    }
  })

  it('says a bar it could not read is not known, never 0 or off', async () => {
    hub.report.mockResolvedValue([
      row({ kind: 'cannot-measure' }, { bar: null, gateEnabled: null }),
    ])
    renderView()
    expect(await screen.findByText('not known')).toBeInTheDocument()
    expect(screen.queryByText('0.00')).not.toBeInTheDocument()
    expect(screen.queryByText(/filter off/i)).not.toBeInTheDocument()
  })

  it('tells a failed read apart from nothing discarded', async () => {
    hub.report.mockRejectedValue(new Error('down'))
    renderView()
    expect(await screen.findByText('The discard report could not be read')).toBeInTheDocument()
    expect(screen.queryByText('Nothing was discarded')).not.toBeInTheDocument()
  })

  it('says nothing was discarded only once the report answered with nothing', async () => {
    hub.report.mockReturnValue(new Promise(() => {}))
    renderView()
    await waitFor(() => expect(hub.report).toHaveBeenCalled())
    expect(screen.queryByText('Nothing was discarded')).not.toBeInTheDocument()
  })

  it('opens the proposal and the queue of a camera in the address', async () => {
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'See and apply' }))
    expect(address()).toBe('?view=discarded&camera=101')
    fireEvent.click(screen.getByRole('button', { name: 'Back to the report' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Label the next 20' }))
    expect(address()).toBe('?view=discarded&label=all')
    await waitFor(() => expect(hub.queue).toHaveBeenCalledWith({ limit: 20 }))
  })
})

describe('the queue', () => {
  it('keeps a labelled card where it is, counts down and takes a label back', async () => {
    renderView('?view=discarded&label=101')
    expect(await screen.findByText('2 to look at')).toBeInTheDocument()
    const first = screen.getAllByTestId('discard-card')[0]
    if (first === undefined) throw new Error('no card')
    fireEvent.click(within(first).getByRole('button', { name: 'It was real' }))
    expect(await screen.findByText('1 to look at')).toBeInTheDocument()
    expect(screen.getAllByTestId('discard-card')[0]).toBe(first)
    expect(hub.queue).toHaveBeenCalledTimes(1)
    expect(hub.queue).toHaveBeenCalledWith({ deviceId: 101, limit: 20 })
    expect(hub.label).toHaveBeenCalledWith({ deviceId: 101, trackId: 't1', label: 'was-real' })
    fireEvent.click(within(first).getByRole('button', { name: 'Clear label' }))
    expect(await screen.findByText('2 to look at')).toBeInTheDocument()
  })

  it('badges a card only when there is more to say than its score', async () => {
    const plain = discarded('t1')
    const repeated = discarded('t2')
    hub.queue.mockResolvedValue([
      plain,
      { ...repeated, discard: { ...repeated.discard, collapsedCount: 4 } },
    ])
    renderView('?view=discarded&label=101')
    const [once, four] = await screen.findAllByTestId('discard-card')
    if (once === undefined || four === undefined) throw new Error('no cards')
    expect(within(once).queryByText(/Unconfirmed · /)).not.toBeInTheDocument()
    expect(within(four).getByText('×4')).toBeInTheDocument()
  })

  it('still labels a card whose picture is gone', async () => {
    renderView('?view=discarded&label=101')
    const cards = await screen.findAllByTestId('discard-card')
    const first = cards[0]
    if (first === undefined) throw new Error('no card')
    expect(await within(first).findByText('The picture is gone')).toBeInTheDocument()
    expect(within(first).getByRole('button', { name: 'It was real' })).toBeEnabled()
  })

  it.each([
    ['unavailable', 'Label saved, but the picture did not reach the retraining pictures'],
    ['kept-by-hand', 'It was worked on by hand, so the picture stays among the retraining ones'],
  ])('says what happened to the retraining picture: %s', async (retrainPicture, words) => {
    hub.label.mockResolvedValue({ ...discarded('t1'), retrainPicture })
    hub.queue.mockResolvedValue([discarded('t1')])
    renderView('?view=discarded&label=101')
    fireEvent.click(await screen.findByRole('button', { name: 'Correct discard' }))
    expect(await screen.findByText(words)).toBeInTheDocument()
  })

  it('says a label that failed was not saved', async () => {
    hub.label.mockRejectedValue(new Error('boom'))
    hub.queue.mockResolvedValue([discarded('t1')])
    renderView('?view=discarded&label=101')
    fireEvent.click(await screen.findByRole('button', { name: 'It was real' }))
    expect(await screen.findByText('The label was not saved')).toBeInTheDocument()
    expect(screen.getByText('1 to look at')).toBeInTheDocument()
  })

  it('tells a failed queue apart from an empty one', async () => {
    hub.queue.mockRejectedValue(new Error('down'))
    renderView('?view=discarded&label=101')
    expect(await screen.findByText('The queue could not be read')).toBeInTheDocument()
    expect(screen.queryByText('Nothing left to label')).not.toBeInTheDocument()
  })

  it('reads the next batch once every card is dealt with', async () => {
    renderView('?view=discarded&label=101')
    await pressWasReal(0)
    await screen.findByText('1 to look at')
    expect(loadNext()).not.toBeInTheDocument()
    await pressWasReal(1)
    await screen.findByText('0 to look at')
    hub.queue.mockResolvedValue([discarded('t3')])
    fireEvent.click(screen.getByRole('button', { name: 'Load the next 20' }))
    expect(await screen.findByText('1 to look at')).toBeInTheDocument()
    expect(screen.getAllByTestId('discard-card')).toHaveLength(1)
  })

  it('keeps the labelled cards when the next batch could not be read', async () => {
    renderView('?view=discarded&label=101')
    await pressWasReal(0)
    await screen.findByText('1 to look at')
    await pressWasReal(1)
    await screen.findByText('0 to look at')
    hub.queue.mockRejectedValue(new Error('down'))
    fireEvent.click(screen.getByRole('button', { name: 'Load the next 20' }))
    expect(await screen.findByText('The queue could not be read')).toBeInTheDocument()
    expect(screen.getByText('0 to look at')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Clear label' })).toHaveLength(2)
    expect(loadNext()).toBeInTheDocument()
  })

  it('counts a record the hub no longer answers for as dealt with', async () => {
    hub.label.mockResolvedValue(null)
    hub.queue.mockResolvedValue([discarded('t1')])
    renderView('?view=discarded&label=101')
    await pressWasReal(0)
    expect(await screen.findByText('0 to look at')).toBeInTheDocument()
    expect(screen.getByText(/the record is no longer there, or/)).toBeInTheDocument()
    expect(loadNext()).toBeInTheDocument()
  })

  it('reads a failed queue again on Refresh', async () => {
    hub.queue.mockRejectedValueOnce(new Error('down'))
    const page = renderView('?view=discarded&label=101')
    await screen.findByText('The queue could not be read')
    page.pressRefresh()
    expect(await screen.findAllByTestId('discard-card')).toHaveLength(2)
    expect(screen.queryByText('The queue could not be read')).not.toBeInTheDocument()
  })

  it('keeps a card just labelled where it was when Refresh reads again', async () => {
    const page = renderView('?view=discarded&label=101')
    await pressWasReal(1)
    await screen.findByText('1 to look at')
    const labelled = await cardAt(1)
    hub.queue.mockResolvedValue([discarded('t1'), discarded('t3')])
    page.pressRefresh()
    expect(await screen.findByText('2 to look at')).toBeInTheDocument()
    expect(screen.getAllByTestId('discard-card')).toHaveLength(3)
    expect(await cardAt(1)).toBe(labelled)
    expect(within(labelled).getByRole('button', { name: 'Clear label' })).toBeInTheDocument()
  })

  it('tells a failed picture read apart from a picture that is gone', async () => {
    hub.media.mockRejectedValue(new Error('down'))
    hub.queue.mockResolvedValue([discarded('t1')])
    renderView('?view=discarded&label=101')
    expect(await screen.findByText('The picture could not be read')).toBeInTheDocument()
    expect(screen.queryByText('The picture is gone')).not.toBeInTheDocument()
  })
})

describe('the proposal', () => {
  it('writes the bar only on Apply, then reads the report again', async () => {
    renderView('?view=discarded&camera=101')
    const apply = await screen.findByRole('button', { name: 'Apply 0.35' })
    expect(hub.write).not.toHaveBeenCalled()
    expect(hub.report).toHaveBeenCalledTimes(1)
    fireEvent.click(apply)
    expect(await screen.findByText('Bar applied: 0.35')).toBeInTheDocument()
    expect(hub.write).toHaveBeenCalledWith({
      deviceId: 101,
      writerCapName: 'owner-cap',
      writerAddonId: 'owner-addon',
      key: 'confirmationGateMinConfidence',
      value: 0.35,
    })
    await waitFor(() => expect(hub.report).toHaveBeenCalledTimes(2))
  })

  it('says a failed Apply changed nothing and keeps the old value', async () => {
    hub.write.mockRejectedValue(new Error('boom'))
    renderView('?view=discarded&camera=101')
    fireEvent.click(await screen.findByRole('button', { name: 'Apply 0.35' }))
    expect(await screen.findByText('The bar was not changed')).toBeInTheDocument()
    expect(screen.getByText('Lower the bar from 0.40 to 0.35')).toBeInTheDocument()
    expect(hub.report).toHaveBeenCalledTimes(1)
  })

  it('leaves the bar alone on Leave', async () => {
    renderView('?view=discarded&camera=101')
    fireEvent.click(await screen.findByRole('button', { name: 'Leave 0.40' }))
    expect(address()).toBe('?view=discarded')
    expect(hub.write).not.toHaveBeenCalled()
  })

  it('writes the bar to whoever the device form says owns it', async () => {
    renderView('?view=discarded&camera=101')
    fireEvent.click(await screen.findByRole('button', { name: 'Apply 0.35' }))
    await screen.findByText('Bar applied: 0.35')
    expect(hub.form).toHaveBeenCalledWith({ deviceId: 101 })
  })

  it('writes nothing when the form names no owner', async () => {
    hub.form.mockResolvedValue({ sections: [] })
    renderView('?view=discarded&camera=101')
    fireEvent.click(await screen.findByRole('button', { name: 'Apply 0.35' }))
    expect(await screen.findByText('The bar was not changed')).toBeInTheDocument()
    expect(hub.write).not.toHaveBeenCalled()
  })
})
