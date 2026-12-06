/**
 * `/app/:pagePath` shows an addon page ALONE (viewer shell, D1096); `/addon/:pagePath`
 * keeps the admin chrome. Both routes mount the same page loader, and the bare one
 * still speaks the shell bridge.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReactNode } from 'react'
import { AppLayout } from '../AppLayout'
import { bareAppRoutes } from '../BareAppLayout'

const viewport = vi.hoisted(() => ({ mobile: false }))
const session = vi.hoisted(() => ({ isAdmin: true }))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useAddonPagesListPages: () => ({ data: [] }),
    useAddonsListUpdates: () => ({ data: [] }),
    useLiveEvent: () => undefined,
    useIsMobile: () => viewport.mobile,
    useIsMidWidth: () => false,
    useThemeMode: () => ({
      mode: 'dark',
      resolvedMode: 'dark',
      setMode: () => undefined,
      toggleMode: () => undefined,
    }),
  }
})
vi.mock('../../components/pipeline/display-palette-gate', () => ({
  DisplayPaletteGate: ({ children }: { children: ReactNode }) => (
    <div data-testid="palette-gate">{children}</div>
  ),
  DisplayPaletteNotice: () => null,
}))
vi.mock('../../components/search/GlobalSearch', () => ({
  GlobalSearch: ({
    floating,
    request,
  }: {
    floating?: boolean
    request?: { query: string } | null
  }) =>
    floating === true ? <div data-testid="floating-search">{request?.query ?? ''}</div> : null,
}))
vi.mock('../../components/system/PasskeyEnrollmentPrompt', () => ({
  PasskeyEnrollmentPrompt: () => null,
}))
vi.mock('../../components/system/ServerNamePrompt', () => ({ ServerNamePrompt: () => null }))
vi.mock('../../components/users/LanguageMenu', () => ({
  LanguageMenu: () => <div data-testid="language-menu" />,
}))
vi.mock('../../components/users/ThemeMenu', () => ({
  ThemeMenu: () => <div data-testid="theme-menu" />,
}))
vi.mock('../../components/ui/AlertBell', () => ({
  AlertBell: () => <div data-testid="alert-bell" />,
}))
vi.mock('../../components/activity/ActivityButton', () => ({
  ActivityButton: () => <div data-testid="activity-button" />,
}))
vi.mock('../../components/ui/CriticalAlertsOnLoadPanel', () => ({
  CriticalAlertsOnLoadPanel: () => null,
}))
vi.mock('../../components/release-identity-footer', () => ({ ReleaseIdentityFooter: () => null }))
vi.mock('../../components/PageRequiresCapability', () => ({
  NavItemCapabilityGate: ({ children }: { children: (absent: boolean) => ReactNode }) => (
    <>{children(false)}</>
  ),
}))
vi.mock('../../contexts/auth-context', () => ({
  useAuth: () => ({
    user: { isAdmin: session.isAdmin, username: 'admin' },
    loading: false,
    mustChangePassword: false,
    logout: () => undefined,
  }),
}))
vi.mock('../../hooks/use-server-name', () => ({
  useServerName: () => ({ info: { name: 'Home hub' } }),
}))
vi.mock('../../hooks/useConnectionHealth', () => ({ useConnectionHealth: () => null }))
vi.mock('../../lib/connection-health', () => ({ describeConnectionHealth: () => null }))
vi.mock('../AddonPageLoader', () => ({
  flattenPages: () => [],
  AddonPageLoader: () => <div data-testid="addon-page" />,
}))
vi.mock('../AddonPageFrame', () => ({
  ShellContentBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('../KeepAliveOutlet', () => ({ KeepAliveOutlet: () => <Outlet /> }))
vi.mock('../../hooks/useOwnLanguage', () => ({
  useApplyUiLanguage: () => undefined,
  useOwnLanguage: () => ({
    language: 'en',
    saving: false,
    error: null,
    setLanguage: () => Promise.resolve(),
  }),
}))

const READY = { dominevo: 'app-bridge', v: 1, type: 'ready', path: '/app/homematic' }

function mountAt(path: string) {
  const page = <div data-testid="addon-page" />
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          {bareAppRoutes}
          <Route path="/access-denied" element={<div data-testid="access-denied" />} />
          <Route element={<AppLayout />}>
            <Route path="/addon/:pagePath" element={page} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const originalParent = Object.getOwnPropertyDescriptor(window, 'parent')
const postMessage = vi.fn()

beforeEach(() => {
  postMessage.mockClear()
  session.isAdmin = true
  Object.defineProperty(window, 'parent', { value: { postMessage }, configurable: true })
})

afterEach(() => {
  window.localStorage.clear()
  if (originalParent !== undefined) Object.defineProperty(window, 'parent', originalParent)
})

describe('a page shown alone', () => {
  it('App.tsx mounts the bare route group', () => {
    const app = readFileSync(join(__dirname, '..', '..', 'App.tsx'), 'utf-8')
    expect(app).toContain('{bareAppRoutes}')
  })

  it('a non-admin user is sent to /access-denied, not shown the page', () => {
    session.isAdmin = false
    mountAt('/app/homematic')
    expect(screen.getByTestId('access-denied')).not.toBeNull()
    expect(screen.queryByTestId('addon-page')).toBeNull()
  })

  it('/app/<id>: the page sits inside the display palette', () => {
    mountAt('/app/homematic')
    expect(screen.getByTestId('palette-gate').contains(screen.getByTestId('addon-page'))).toBe(true)
  })

  it('/app/<id>: the page, with no sidebar and no navigation', () => {
    const { container } = mountAt('/app/homematic')
    expect(screen.getByTestId('addon-page')).not.toBeNull()
    expect(container.querySelector('aside')).toBeNull()
    expect(container.querySelector('nav')).toBeNull()
    expect(container.querySelector('header')).toBeNull()
    expect(screen.queryByTestId('nav-devices')).toBeNull()
  })

  it('/addon/<id>: the same page keeps the admin chrome', () => {
    const { container } = mountAt('/addon/homematic')
    expect(screen.getByTestId('addon-page')).not.toBeNull()
    expect(container.querySelector('aside')).not.toBeNull()
    expect(screen.getByTestId('nav-devices')).not.toBeNull()
  })

  it('/app/<id> still announces ready to the shell with its path', () => {
    mountAt('/app/homematic')
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining(READY), expect.anything())
  })
})
