/** Where the dashboards are mounted, and that neither address opens without a login. */
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProtectedRoute } from '../../layouts/ProtectedRoute'
import { adminDashboardRoutes, standaloneDashboardRoutes } from '../routes'

const session = vi.hoisted(() => ({ user: { id: 'alice', isAdmin: false }, signedIn: true }))

vi.mock('../../contexts/auth-context', () => ({
  useAuth: () => ({ user: session.signedIn ? session.user : null, loading: false }),
}))
vi.mock('../view/DashboardPage', () => ({
  DashboardPage: ({ base }: { readonly base: string }) => <p>dashboards at {base}</p>,
}))
vi.mock('../../hooks/useAppShell', () => ({ useAppShell: () => undefined }))
vi.mock('../../hooks/useOwnLanguage', () => ({ useApplyUiLanguage: () => undefined }))
vi.mock('../../components/pipeline/display-palette-gate', () => ({
  DisplayPaletteGate: ({ children }: { readonly children: React.ReactNode }) => children,
}))

function AdminLayout() {
  return (
    <ProtectedRoute>
      <nav>admin menu</nav>
      <Outlet />
    </ProtectedRoute>
  )
}

function openAt(path: string): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<p>log in</p>} />
        {standaloneDashboardRoutes}
        <Route element={<AdminLayout />}>{adminDashboardRoutes}</Route>
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  session.signedIn = true
})

describe('the dashboards routes', () => {
  it.each([
    '/dashboard',
    '/dashboard/dash1',
    '/dashboard/dash1/pagehome',
  ])('opens %s with the whole window, for a person who is no administrator', async (path) => {
    openAt(path)
    expect(await screen.findByText('dashboards at /dashboard')).toBeTruthy()
    expect(screen.queryByText('admin menu')).toBeNull()
  })

  it('opens /dashboards inside the admin layout', async () => {
    openAt('/dashboards/dash1')
    expect(await screen.findByText('dashboards at /dashboards')).toBeTruthy()
    expect(screen.getByText('admin menu')).toBeTruthy()
  })

  it.each(['/dashboard/dash1', '/dashboards'])('asks for a login at %s', (path) => {
    session.signedIn = false
    openAt(path)
    expect(screen.getByText('log in')).toBeTruthy()
    expect(screen.queryByText(/dashboards at/)).toBeNull()
  })
})
