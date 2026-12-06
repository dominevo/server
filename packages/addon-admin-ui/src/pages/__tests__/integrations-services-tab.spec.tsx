// @vitest-environment jsdom
/**
 * /integrations: tabs `integrations` (default) and `services` (exporters, email, brokers and
 * calendars, formerly Connectivity at /system/integrations). A services kind is `?section=`.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter, useSearchParams } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../IntegrationsCatalog', () => ({
  IntegrationsCatalogPage: () => <p>catalog-content</p>,
}))
vi.mock('../system/Integrations', () => ({
  ServicesPage: () => {
    const [params] = useSearchParams()
    return <p>services-content section={params.get('section') ?? 'none'}</p>
  },
}))

import { IntegrationsPage } from '../Integrations'

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <IntegrationsPage />
    </MemoryRouter>,
  )
}

describe('Integrations tabs', () => {
  it('opens on the integrations catalog', () => {
    renderAt('/integrations')
    expect(screen.getByText('catalog-content')).toBeTruthy()
  })

  it('?tab=services&section=email shows that services section', () => {
    renderAt('/integrations?tab=services&section=email')
    expect(screen.getByText('services-content section=email')).toBeTruthy()
    expect(screen.queryByText('catalog-content')).toBeNull()
  })

  it('offers both tabs', () => {
    renderAt('/integrations?tab=services')
    expect(screen.getByRole('tab', { name: 'Integrations' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Services' })).toBeTruthy()
  })
})
