// @vitest-environment jsdom
/**
 * Services (Integrations → Services) — a SectionedPage strip on `?section=` with ONE instances
 * table per kind (Exporters / Email / Brokers / Calendars). No kind draws a pill row of addons beside it: a
 * provider without records is a fixed row of the table itself.
 */
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../components/instances/InstancesTable', () => ({
  InstancesTable: ({
    functionCap,
    install,
  }: {
    functionCap: string
    install?: { capability: string }
  }) => (
    <div
      data-testid="provider-instances"
      data-cap={functionCap}
      data-install={install?.capability ?? ''}
    />
  ),
}))

import { ServicesPage } from '../Integrations'

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <ServicesPage />
    </MemoryRouter>,
  )
}

describe('Services SectionedPage', () => {
  it('renders four kind sections', () => {
    renderAt('/integrations?tab=services')
    const tabs = screen.getByRole('tablist', { name: 'Services sections' })
    for (const label of ['Exporters', 'Email', 'Brokers', 'Calendars']) {
      expect(within(tabs).getByRole('tab', { name: label })).toBeTruthy()
    }
  })

  it.each([
    ['exporters', 'device-export'],
    ['email', 'smtp-provider'],
    ['brokers', 'broker'],
    ['calendars', 'calendar-source'],
  ])('%s is one instances table of %s, with the add-provider link and no addon pill row', (tab, cap) => {
    renderAt(`/integrations?tab=services&section=${tab}`)
    const table = screen.getByTestId('provider-instances')
    expect(table.dataset.cap).toBe(cap)
    expect(table.dataset.install).toBe(cap)
    expect(screen.queryByRole('navigation', { name: /integrations/i })).toBeNull()
  })
})
