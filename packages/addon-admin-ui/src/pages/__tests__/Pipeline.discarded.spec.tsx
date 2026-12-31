/// <reference types="@testing-library/jest-dom" />
/**
 * Who is offered the Detection page's discarded view (planning#1377): its methods are the
 * administrator's.
 *
 * Disarm: draw the tab whoever asks, or open `?view=discarded` for them, and the second case fails.
 */
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

expect.extend(jestDomMatchers)

const auth = vi.hoisted(() => ({ isAdmin: true }))

vi.mock('../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { isAdmin: auth.isAdmin } }),
}))
vi.mock('../../components/discard-report/DiscardReportView', () => ({
  DiscardReportView: () => <div>discarded view</div>,
}))
vi.mock('../../components/pipeline/ClusterDetail', () => ({ ClusterDetail: () => null }))
vi.mock('../../components/pipeline/NodeDetail', () => ({ NodeDetail: () => null }))
vi.mock('../../components/pipeline/NodeList', () => ({ NodeList: () => null }))
vi.mock('../../components/pipeline/cameras/CamerasOverview', () => ({
  CamerasOverview: () => null,
}))

import { PipelinePage } from '../Pipeline'

function Address() {
  return <output data-testid="address">{useLocation().search}</output>
}

function open(search: string) {
  render(
    <MemoryRouter initialEntries={[`/detection${search}`]}>
      <PipelinePage />
      <Address />
    </MemoryRouter>,
  )
}

const tab = () => screen.queryByRole('tab', { name: 'Unconfirmed' })

describe('the discarded view of the Detection page', () => {
  beforeEach(() => {
    auth.isAdmin = true
  })

  it('is a tab, and an address, for an administrator', () => {
    open('?view=discarded')
    expect(tab()).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('discarded view')).toBeInTheDocument()
  })

  it('is neither for anyone else: the link lands on the default view', () => {
    auth.isAdmin = false
    open('?view=discarded')
    expect(tab()).not.toBeInTheDocument()
    expect(screen.queryByText('discarded view')).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Nodes' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('address')).toHaveTextContent('?view=nodes&node=__cluster__')
  })
})
