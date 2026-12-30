/** What the specs of the view share: the page with a fake port, a fake hub and the dialogs. */
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type RenderResult, render } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useMenuFold } from '../../../hooks/use-menu-fold'
import type { DashboardsPort } from '../../data/port'
import { AdminDashboardHost } from '../../admin/AdminDashboardHost'
import { DashboardsPortContext } from '../../data/use-dashboards'
import { DashboardPage } from '../DashboardPage'

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}

/** The menu of the admin layout, open by the person's choice. */
function Menu() {
  const { folded, toggle } = useMenuFold(false, () => undefined)
  return (
    <>
      <output data-testid="menu">{folded ? 'folded' : 'open'}</output>
      <button type="button" onClick={toggle}>
        Menu arrow
      </button>
    </>
  )
}

function BrowserBack() {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => void navigate(-1)}>
      Browser back
    </button>
  )
}

export function openAt(path: string, port: DashboardsPort): RenderResult {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <DashboardsPortContext.Provider value={port}>
        <AdminDashboardHost>
          <ConfirmDialogProvider>
            <MemoryRouter initialEntries={[path]}>
              <Address />
              <Menu />
              <BrowserBack />
              <Link to="/devices">Devices</Link>
              <Routes>
                <Route
                  path="/dashboard/:id?/:pageId?"
                  element={<DashboardPage base="/dashboard" />}
                />
                <Route
                  path="/dashboards/:id?/:pageId?"
                  element={<DashboardPage base="/dashboards" />}
                />
                <Route path="*" element={<p>Elsewhere</p>} />
              </Routes>
            </MemoryRouter>
          </ConfirmDialogProvider>
        </AdminDashboardHost>
      </DashboardsPortContext.Provider>
    </QueryClientProvider>,
  )
}
