/**
 * The scan modal's background proposals: an unanswered query shows no pill (not
 * "0"), an empty answer none either, N proposals a pill of N; Adopt and Dismiss
 * go through the existing adoption mutation and the dismiss mutation.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

interface FakeProposal {
  readonly id: string
  readonly addonId: string
  readonly candidate: {
    readonly stableId: string
    readonly suggestedName: string
    readonly type: string
    readonly prefilledConfig: Record<string, unknown>
    readonly setupIntegration?: boolean
  }
}

const state: { proposals: FakeProposal[] | undefined } = { proposals: undefined }
interface AdoptAnswer {
  readonly id: number
  readonly name: string
  readonly integration: {
    readonly id: string
    readonly name: string
    readonly created: boolean
  } | null
}
const adoptMutate = vi.fn(
  async (_input: unknown): Promise<AdoptAnswer> => ({ id: 1, name: 'Board', integration: null }),
)
const dismissMutate = vi.fn(async (_input: unknown) => ({ dismissed: true }))
const refetch = vi.fn()

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    useDeviceManagerListDiscoveryProposals: () => ({
      data: state.proposals === undefined ? undefined : { proposals: state.proposals },
      refetch,
    }),
    useDeviceManagerAdoptDevice: () => ({ mutateAsync: adoptMutate }),
    useDeviceManagerDismissDiscoveryProposal: () => ({ mutateAsync: dismissMutate }),
  }
})

import {
  DiscoveredProposalsSection,
  DiscoveryProposalPill,
  useDiscoveryProposals,
} from '../DiscoveredProposalsSection'

function Pill(): ReactElement {
  return <DiscoveryProposalPill count={useDiscoveryProposals().count} />
}

function proposal(n: number, over: Partial<FakeProposal['candidate']> = {}): FakeProposal {
  return {
    id: `provider-esphome::esp-${n}`,
    addonId: 'provider-esphome',
    candidate: {
      stableId: `esp-${n}`,
      suggestedName: `Board ${n}`,
      type: 'container',
      prefilledConfig: {},
      ...over,
    },
  }
}

function at<T>(list: readonly T[], index: number): T {
  const item = list[index]
  if (item === undefined) throw new Error(`no item at ${index}`)
  return item
}

describe('discovered proposals', () => {
  it('shows no pill and no section while unanswered, and none for an empty answer', () => {
    state.proposals = undefined
    const { container, rerender } = render(
      <>
        <Pill />
        <DiscoveredProposalsSection onSetupIntegration={vi.fn()} />
      </>,
    )
    expect(container.textContent).toBe('')
    state.proposals = []
    rerender(
      <>
        <Pill />
        <DiscoveredProposalsSection onSetupIntegration={vi.fn()} />
      </>,
    )
    expect(container.textContent).toBe('')
  })

  it('the pill count follows the proposals', () => {
    state.proposals = [proposal(1)]
    const { rerender } = render(<Pill />)
    expect(screen.getByTestId('discovery-pill').textContent).toBe('1')
    state.proposals = [proposal(1), proposal(2), proposal(3)]
    rerender(<Pill />)
    expect(screen.getByTestId('discovery-pill').textContent).toBe('3')
  })

  it('Adopt goes through adoptDevice and Dismiss through dismissDiscoveryProposal', async () => {
    state.proposals = [proposal(1), proposal(2)]
    render(<DiscoveredProposalsSection onSetupIntegration={vi.fn()} />)
    const rows = screen.getAllByTestId('discovery-proposal')
    expect(rows).toHaveLength(2)

    fireEvent.click(at(screen.getAllByRole('button', { name: 'Adopt' }), 0))
    await vi.waitFor(() => expect(adoptMutate).toHaveBeenCalledTimes(1))
    expect(adoptMutate).toHaveBeenCalledWith({
      addonId: 'provider-esphome',
      candidate: state.proposals[0]?.candidate,
    })

    fireEvent.click(within(at(rows, 1)).getByRole('button', { name: 'Dismiss' }))
    await vi.waitFor(() =>
      expect(dismissMutate).toHaveBeenCalledWith({ id: 'provider-esphome::esp-2' }),
    )
  })

  it('a proposal that is an integration opens the setup form instead of adopting', () => {
    adoptMutate.mockClear()
    const onSetup = vi.fn()
    state.proposals = [
      proposal(9, { setupIntegration: true, prefilledConfig: { host: '192.0.2.9' } }),
    ]
    render(<DiscoveredProposalsSection onSetupIntegration={onSetup} />)
    fireEvent.click(screen.getByRole('button', { name: 'Adopt' }))
    expect(adoptMutate).not.toHaveBeenCalled()
    expect(onSetup).toHaveBeenCalledWith(
      expect.objectContaining({ addonId: 'provider-esphome', originStableId: 'esp-9' }),
    )
  })

  it('says under which integration the device went, even once the list is empty', async () => {
    const answers: readonly AdoptAnswer['integration'][] = [
      { id: 'i1', name: 'Boards', created: false },
      { id: 'i2', name: 'ESPHome', created: true },
      null,
    ]
    const shown: string[] = []
    for (const integration of answers) {
      adoptMutate.mockResolvedValueOnce({ id: 7, name: 'Kitchen', integration })
      refetch.mockImplementationOnce(() => {
        state.proposals = []
      })
      state.proposals = [proposal(1)]
      const view = render(<DiscoveredProposalsSection onSetupIntegration={vi.fn()} />)
      fireEvent.click(screen.getByRole('button', { name: 'Adopt' }))
      shown.push((await screen.findByRole('status')).textContent ?? '')
      expect(screen.queryAllByTestId('discovery-proposal')).toHaveLength(0)
      view.unmount()
    }
    expect(shown).toEqual([
      'Kitchen was added to the integration Boards.',
      'Kitchen was added. The integration ESPHome was created for it.',
      'Kitchen was added.',
    ])
  })

  it('a refusal shows its reason on the row, and the next try clears it', async () => {
    adoptMutate.mockRejectedValueOnce(new Error('The integration "Boards" is switched off.'))
    state.proposals = [proposal(1), proposal(2)]
    render(<DiscoveredProposalsSection onSetupIntegration={vi.fn()} />)
    const row = at(screen.getAllByTestId('discovery-proposal'), 0)
    fireEvent.click(within(row).getByRole('button', { name: 'Adopt' }))
    expect((await within(row).findByRole('alert')).textContent).toContain(
      'The integration "Boards" is switched off.',
    )
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.queryByRole('status')).toBeNull()

    fireEvent.click(within(row).getByRole('button', { name: 'Adopt' }))
    await screen.findByRole('status')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
