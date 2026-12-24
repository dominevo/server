/** What the specs of the view share: the page with a fake port, a fake hub and the dialogs. */
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type RenderResult, render } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import type { DashboardsPort } from '../../data/port'
import { DashboardsPortContext } from '../../data/use-dashboards'
import { DashboardPage } from '../DashboardPage'

function Address() {
  return <output data-testid="address">{useLocation().pathname}</output>
}

export function openAt(path: string, port: DashboardsPort): RenderResult {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <DashboardsPortContext.Provider value={port}>
        <ConfirmDialogProvider>
          <MemoryRouter initialEntries={[path]}>
            <Address />
            <Routes>
              <Route
                path="/dashboard/:id?/:pageId?"
                element={<DashboardPage base="/dashboard" />}
              />
              <Route path="*" element={null} />
            </Routes>
          </MemoryRouter>
        </ConfirmDialogProvider>
      </DashboardsPortContext.Provider>
    </QueryClientProvider>,
  )
}
