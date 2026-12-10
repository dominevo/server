// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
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
    useTurnProviderGetTurnServers: () => h.servers,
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
})
