/** Where the dashboards are mounted, and that neither address opens without a login. */
import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProtectedRoute } from '../../layouts/ProtectedRoute'
import { reportSdkConnectionState } from '../../lib/connection-health'
import { VIEWER_EMBED_FLAG } from '../../lib/viewer-embed'
import { createFakePort } from '../data/fake-port'
import { DashboardsPortContext } from '../data/use-dashboards'
import { adminDashboardRoutes, standaloneDashboardRoutes } from '../routes'

const session = vi.hoisted(() => ({ user: { id: 'alice', isAdmin: false }, signedIn: true }))

vi.mock('../../contexts/auth-context', () => ({
  useAuth: () => ({ user: session.signedIn ? session.user : null, loading: false }),
}))
vi.mock('../view/DashboardPage', async () => {
  const { useDashboardsPort } = await import('../data/use-dashboards')
  return {
    DashboardPage: ({ base }: { readonly base: string }) => {
      const given = useDashboardsPort() === port ? 'the one port' : 'another port'
      return (
        <p>
          dashboards at {base}, {given}
        </p>
      )
    },
  }
})
vi.mock('../../hooks/useAppShell', () => ({ useAppShell: () => undefined }))
vi.mock('../../hooks/useOwnLanguage', () => ({ useApplyUiLanguage: () => undefined }))
vi.mock('../../components/pipeline/display-palette-gate', () => ({
  DisplayPaletteGate: ({ children }: { readonly children: React.ReactNode }) => children,
}))

const port = createFakePort({ caller: 'alice', people: [{ id: 'alice' }] })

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
    <DashboardsPortContext.Provider value={port}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<p>log in</p>} />
          {standaloneDashboardRoutes}
          <Route element={<AdminLayout />}>{adminDashboardRoutes}</Route>
        </Routes>
      </MemoryRouter>
    </DashboardsPortContext.Provider>,
  )
}

afterEach(() => {
  cleanup()
  session.signedIn = true
})

describe('the dashboards routes, over the one port above the router', () => {
  it.each([
    '/dashboard',
    '/dashboard/dash1',
    '/dashboard/dash1/pagehome',
  ])('opens %s with the whole window, for a person who is no administrator', async (path) => {
    openAt(path)
    expect(await screen.findByText('dashboards at /dashboard, the one port')).toBeTruthy()
    expect(screen.queryByText('admin menu')).toBeNull()
  })

  it('leaves the top of the screen to the viewer when it is inside the app', async () => {
    const top = (text: HTMLElement): string => text.closest('main')?.parentElement?.className ?? ''
    openAt('/dashboard')
    expect(top(await screen.findByText(/dashboards at/))).toContain('safe-area-inset-top')
    cleanup()
    Reflect.set(window, VIEWER_EMBED_FLAG, true)
    openAt('/dashboard')
    expect(top(await screen.findByText(/dashboards at/))).not.toContain('safe-area-inset-top')
    Reflect.deleteProperty(window, VIEWER_EMBED_FLAG)
  })

  it('opens /dashboards inside the admin layout', async () => {
    openAt('/dashboards/dash1')
    expect(await screen.findByText('dashboards at /dashboards, the one port')).toBeTruthy()
    expect(screen.getByText('admin menu')).toBeTruthy()
  })

  it.each(['/dashboard/dash1', '/dashboards'])('asks for a login at %s', (path) => {
    session.signedIn = false
    openAt(path)
    expect(screen.getByText('log in')).toBeTruthy()
    expect(screen.queryByText(/dashboards at/)).toBeNull()
  })

  it('says at /dashboard that the hub is away, which no admin layout does there', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('down')))
    openAt('/dashboard')
    await screen.findByText(/dashboards at/)
    expect(screen.queryByRole('status')).toBeNull()
    act(() => reportSdkConnectionState('disconnected'))
    expect(await screen.findByText(/Server unreachable/)).toBeTruthy()
    // In a row of its own: over the page it would lie on Cancel and Save.
    const banner = screen.getByRole('status')
    expect(banner.className).not.toContain('fixed')
    expect(banner.closest('main')).toBeNull()
    act(() => reportSdkConnectionState('connected'))
    expect(screen.queryByRole('status')).toBeNull()
    vi.unstubAllGlobals()
  })
})
