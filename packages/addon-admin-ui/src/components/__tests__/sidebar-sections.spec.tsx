/**
 * The sidebar is DATA (planning#959): `AppLayout` renders whatever sections
 * `NAV_SECTION_SPECS` holds, hides a section none of whose items the user may
 * see, and keeps Alerts and Activity as labelled rows plus one user menu in the
 * footer. Only collaborators that fetch or portal are stubbed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import { AppLayout } from '../../layouts/AppLayout'

const auth = vi.hoisted(() => ({ isAdmin: true }))

vi.mock('../../lib/nav-data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/nav-data')>()
  return {
    ...actual,
    NAV_SECTION_SPECS: [
      ...actual.NAV_SECTION_SPECS,
      {
        key: 'fixture-fifth',
        labelKey: 'nav.fixtureFifth',
        fallback: 'Fifth fixture group',
        items: [
          {
            labelKey: 'nav.fixtureFifthPage',
            fallback: 'Fifth page',
            icon: 'puzzle',
            path: '/fifth',
          },
        ],
      },
      {
        key: 'fixture-staff',
        labelKey: 'nav.fixtureStaff',
        fallback: 'Staff only group',
        items: [
          {
            labelKey: 'nav.fixtureStaffPage',
            fallback: 'Staff page',
            icon: 'puzzle',
            path: '/staff',
            adminOnly: true,
          },
        ],
      },
    ],
  }
})
vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useAddonPagesListPages: () => ({ data: [] }),
    useAddonsListUpdates: () => ({ data: [] }),
    useLiveEvent: () => undefined,
    useIsMobile: () => false,
    useIsMidWidth: () => false,
    useThemeMode: () => ({
      mode: 'dark',
      resolvedMode: 'dark',
      setMode: () => undefined,
      toggleMode: () => undefined,
    }),
  }
})
vi.mock('../pipeline/display-palette-gate', () => ({
  DisplayPaletteGate: ({ children }: { children: ReactNode }) => <>{children}</>,
  DisplayPaletteNotice: () => null,
}))
vi.mock('../search/GlobalSearch', () => ({ GlobalSearch: () => null }))
vi.mock('../system/PasskeyEnrollmentPrompt', () => ({
  PasskeyEnrollmentPrompt: () => null,
}))
vi.mock('../system/ServerNamePrompt', () => ({ ServerNamePrompt: () => null }))
vi.mock('../../hooks/useOwnLanguage', () => ({
  useApplyUiLanguage: () => undefined,
  useOwnLanguage: () => ({
    language: 'en',
    saving: false,
    error: null,
    setLanguage: () => Promise.resolve(),
  }),
}))
vi.mock('../ui/AlertBell', () => ({
  AlertBell: ({ variant }: { variant?: string }) => (
    <button type="button">{variant === 'sidebar' ? 'Alerts' : 'bell'}</button>
  ),
}))
vi.mock('../activity/ActivityButton', () => ({
  ActivityButton: ({ variant }: { variant?: string }) => (
    <button type="button">{variant === 'sidebar' ? 'Activity' : 'pulse'}</button>
  ),
}))
vi.mock('../ui/CriticalAlertsOnLoadPanel', () => ({
  CriticalAlertsOnLoadPanel: () => null,
}))
vi.mock('../release-identity-footer', () => ({
  ReleaseIdentityFooter: () => null,
}))
vi.mock('../PageRequiresCapability', () => ({
  NavItemCapabilityGate: ({ children }: { children: (absent: boolean) => ReactNode }) => (
    <>{children(false)}</>
  ),
}))
vi.mock('../../contexts/auth-context', () => ({
  useAuth: () => ({
    user: { isAdmin: auth.isAdmin, username: 'ada' },
    logout: () => undefined,
  }),
}))
vi.mock('../../hooks/use-server-name', () => ({
  useServerName: () => ({ info: null }),
}))
vi.mock('../../hooks/useConnectionHealth', () => ({
  useConnectionHealth: () => null,
}))
vi.mock('../../lib/connection-health', () => ({
  describeConnectionHealth: () => null,
}))
vi.mock('../../layouts/AddonPageLoader', () => ({ flattenPages: () => [] }))
vi.mock('../../layouts/AddonPageFrame', () => ({
  ShellContentBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('../../layouts/KeepAliveOutlet', () => ({
  KeepAliveOutlet: () => null,
}))

function mount(path = '/devices') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AppLayout />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** The text of every foldable section header, in sidebar order. */
function headerLabels(container: HTMLElement): string[] {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]:not([aria-haspopup])'),
  ).map((h) => h.textContent?.trim() ?? '')
}

beforeEach(() => {
  window.localStorage.clear()
  auth.isAdmin = true
})

describe('sidebar sections are data', () => {
  it('renders the four built-in groups and a fifth section nobody hard-coded', () => {
    const { container } = mount()
    expect(headerLabels(container)).toEqual([
      'Cameras',
      'Connections',
      'System',
      'Fifth fixture group',
      'Staff only group',
    ])
    expect(screen.getByText('Fifth page')).toBeTruthy()
  })

  it('shows no header for a section whose items are all admin-only to a non-admin', () => {
    auth.isAdmin = false
    const { container } = mount()
    const labels = headerLabels(container)
    expect(labels).toContain('Fifth fixture group')
    expect(labels).not.toContain('Staff only group')
    expect(screen.queryByText('Staff page')).toBeNull()
  })
})

describe('sidebar footer', () => {
  it('lists Alerts and Activity as labelled rows', () => {
    mount()
    expect(screen.getByRole('button', { name: 'Alerts' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Activity' })).toBeTruthy()
  })

  it('holds My access, Language, Theme and Sign out in one user menu', () => {
    mount()
    const trigger = screen.getByRole('button', { name: /ada/ })
    fireEvent.click(trigger)
    const menu = screen.getByRole('menu')
    expect(within(menu).getByText('My access')).toBeTruthy()
    expect(within(menu).getByText('Language')).toBeTruthy()
    expect(within(menu).getByText('Theme')).toBeTruthy()
    expect(within(menu).getByText('Sign out')).toBeTruthy()
  })

  it('no longer carries Theme, Language, My access or Sign out as rows of their own', () => {
    mount()
    expect(screen.queryByText('Sign out')).toBeNull()
    expect(screen.queryByText('My access')).toBeNull()
    expect(screen.queryByText('Language')).toBeNull()
  })
})
