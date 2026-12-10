// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  query: vi.fn(),
  presence: 'present' as 'pending' | 'present' | 'absent' | 'unknown',
  servers: { status: 'success', data: [] } as {
    status: string
    data?: unknown
  },
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useCapabilityPresence: () => h.presence,
    useTurnProviderGetTurnServers: (...args: unknown[]) => {
      h.query(...args)
      return h.servers
    },
  }
})

import { TurnMissingNotice } from '../TurnMissingNotice'

const renderNotice = (withLink = true) =>
  render(
    <MemoryRouter>
      <TurnMissingNotice withLink={withLink} />
    </MemoryRouter>,
  )

afterEach(cleanup)

describe('TurnMissingNotice', () => {
  it('shows the warning and a link when no TURN server is configured', () => {
    h.presence = 'present'
    h.servers = { status: 'success', data: [] }
    renderNotice()
    expect(screen.getByTestId('turn-missing-notice')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Configure TURN' })).toBeTruthy()
  })

  it('omits the link on the TURN tab itself', () => {
    h.servers = { status: 'success', data: [] }
    renderNotice(false)
    expect(screen.queryByRole('button', { name: 'Configure TURN' })).toBeNull()
  })

  it('renders nothing when a TURN server is configured', () => {
    h.servers = {
      status: 'success',
      data: [{ urls: 'turn:t.example.com:3478' }],
    }
    renderNotice()
    expect(screen.queryByTestId('turn-missing-notice')).toBeNull()
  })

  it('renders nothing while the answer is unknown', () => {
    h.servers = { status: 'error' }
    renderNotice()
    expect(screen.queryByTestId('turn-missing-notice')).toBeNull()
    h.presence = 'pending'
    renderNotice()
    expect(screen.queryByTestId('turn-missing-notice')).toBeNull()
  })

  it('gates the credential-minting query on the provider being present', () => {
    for (const presence of ['pending', 'absent', 'present'] as const) {
      h.query.mockClear()
      h.presence = presence
      renderNotice()
      const options = h.query.mock.calls[0]?.[1] as {
        enabled: boolean
        staleTime: number
        refetchOnWindowFocus: boolean
      }
      expect(options.enabled).toBe(presence === 'present')
      expect(options.staleTime).toBe(5 * 60 * 1000)
      expect(options.refetchOnWindowFocus).toBe(false)
      cleanup()
    }
  })
})
