/**
 * AppLayout inside the viewer shell: the admin keeps its own sidebar and phone top
 * bar, but once the shell has said `hello` the footer (account, theme, language,
 * release), the server name and the phone drawer footer are the shell's.
 * Only the layout's collaborators that fetch or portal are stubbed; the layout,
 * the app-shell hook and the bridge rules are the real ones.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { ConnectionBanner } from '../../lib/connection-health'
import { AppLayout } from '../AppLayout'

const viewport = vi.hoisted(() => ({ mobile: false }))
const health = vi.hoisted((): { banner: ConnectionBanner | null } => ({ banner: null }))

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
  DisplayPaletteGate: ({ children }: { children: ReactNode }) => <>{children}</>,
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
vi.mock('../../components/users/UserMenu', () => ({
  UserMenu: () => <div data-testid="user-menu" />,
}))
vi.mock('../../components/users/ThemeMenu', () => ({
  ThemeMenu: () => <div data-testid="theme-menu" />,
}))
vi.mock('../../hooks/useOwnLanguage', () => ({
  useApplyUiLanguage: () => undefined,
  useOwnLanguage: () => ({
    language: 'en',
    saving: false,
    error: null,
    setLanguage: () => Promise.resolve(),
  }),
}))
vi.mock('../../components/ui/AlertBell', () => ({
  AlertBell: () => <div data-testid="alert-bell" />,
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
  useAuth: () => ({ user: { isAdmin: true, username: 'admin' }, logout: () => undefined }),
}))
vi.mock('../../hooks/use-server-name', () => ({
  useServerName: () => ({ info: { name: 'Home hub' } }),
}))
vi.mock('../../hooks/useConnectionHealth', () => ({ useConnectionHealth: () => null }))
vi.mock('../../lib/connection-health', () => ({ describeConnectionHealth: () => health.banner }))
vi.mock('../AddonPageLoader', () => ({ flattenPages: () => [] }))
vi.mock('../AddonPageFrame', () => ({
  ShellContentBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('../KeepAliveOutlet', () => ({ KeepAliveOutlet: () => null }))

const LOST: ConnectionBanner = {
  severity: 'danger',
  message: 'Server unreachable',
  i18nKey: 'connection.unreachable',
  showSpinner: true,
}
const HELLO = { dominevo: 'app-bridge', v: 1, type: 'hello' } as const
const originalParent = Object.getOwnPropertyDescriptor(window, 'parent')

function mount(path = '/devices') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AppLayout />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function sayHello(shell: unknown, data: object = HELLO): void {
  const event = new MessageEvent('message', { data, origin: window.location.origin })
  Object.defineProperty(event, 'source', { value: shell })
  act(() => {
    window.dispatchEvent(event)
  })
}

beforeEach(() => {
  Object.defineProperty(window, 'parent', { value: { postMessage: vi.fn() }, configurable: true })
})

afterEach(() => {
  window.localStorage.clear()
  viewport.mobile = false
  health.banner = null
  if (originalParent !== undefined) Object.defineProperty(window, 'parent', originalParent)
})

describe('AppLayout chrome in the viewer shell', () => {
  it('desktop: the sidebar footer and server name go on hello, the sidebar stays', () => {
    const { container } = mount()
    expect(screen.getByTestId('user-menu')).not.toBeNull()
    expect(screen.getByTestId('sidebar-server-name')).not.toBeNull()
    sayHello(window.parent)
    expect(container.querySelector('aside')).not.toBeNull()
    expect(screen.getByTestId('nav-devices')).not.toBeNull()
    expect(screen.queryByTestId('user-menu')).toBeNull()
    expect(screen.queryByTestId('sidebar-server-name')).toBeNull()
  })

  it('desktop: activity and alerts move to the sidebar header on hello', () => {
    const { container } = mount()
    const header = (): Element | null => container.querySelector('aside > div')
    expect(header()?.querySelector('[data-testid="alert-bell"]')).toBeNull()
    sayHello(window.parent)
    expect(header()?.querySelector('[data-testid="alert-bell"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-testid="alert-bell"]')).toHaveLength(1)
  })

  it('desktop collapsed: the footer is present standalone, gone when framed', () => {
    mount()
    fireEvent.click(screen.getByLabelText('Collapse sidebar'))
    expect(screen.getByTestId('theme-menu')).not.toBeNull()
    expect(screen.getByTestId('language-menu')).not.toBeNull()
    sayHello(window.parent)
    expect(screen.queryByTestId('theme-menu')).toBeNull()
    expect(screen.queryByTestId('language-menu')).toBeNull()
    // Alerts stay reachable in the folded header column.
    expect(screen.getByTestId('alert-bell')).not.toBeNull()
  })

  it('phone: the drawer footer is present standalone, gone when framed; the top bar stays', () => {
    viewport.mobile = true
    const { container } = mount()
    fireEvent.click(screen.getByLabelText('Open menu'))
    expect(screen.getByTestId('user-menu')).not.toBeNull()
    expect(screen.getByTestId('sidebar-server-name')).not.toBeNull()
    sayHello(window.parent)
    expect(container.querySelector('header[data-debug-header]')).not.toBeNull()
    expect(screen.getByTestId('nav-devices')).not.toBeNull()
    expect(screen.queryByTestId('user-menu')).toBeNull()
    expect(screen.queryByTestId('sidebar-server-name')).toBeNull()
  })

  it('a hello from another origin leaves the chrome', () => {
    const { container } = mount()
    const event = new MessageEvent('message', { data: HELLO, origin: 'https://other.example.com' })
    Object.defineProperty(event, 'source', { value: window.parent })
    act(() => {
      window.dispatchEvent(event)
    })
    expect(container.querySelector('aside')).not.toBeNull()
    expect(screen.getByTestId('user-menu')).not.toBeNull()
  })

  it('framed: the shell search reaches the floating search box; standalone has none', () => {
    mount()
    expect(screen.queryByTestId('floating-search')).toBeNull()
    sayHello(window.parent)
    sayHello(window.parent, { ...HELLO, type: 'search', query: 'garage' })
    expect(screen.getByTestId('floating-search').textContent).toBe('garage')
  })
})

describe('the connection banner of AppLayout', () => {
  const isOverlay = (): boolean => screen.getByRole('status').className.split(' ').includes('fixed')

  beforeEach(() => {
    health.banner = LOST
  })

  it.each(['/dashboards', '/dashboards/dash1/page1'])('has its own row on %s', (path) => {
    mount(path)
    expect(isOverlay()).toBe(false)
  })

  it('lies over every other page', () => {
    mount('/devices')
    expect(isOverlay()).toBe(true)
  })
})
