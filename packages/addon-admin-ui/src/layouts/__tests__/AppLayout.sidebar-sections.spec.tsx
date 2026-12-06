/**
 * Sidebar sections of AppLayout: foldable, remembered per browser, and the
 * section holding the current route is always open. Only collaborators that
 * fetch or portal are stubbed; the layout and the section group are real.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import { AppLayout } from '../AppLayout'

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
vi.mock('../../components/pipeline/display-palette-gate', () => ({
  DisplayPaletteGate: ({ children }: { children: ReactNode }) => <>{children}</>,
  DisplayPaletteNotice: () => null,
}))
vi.mock('../../components/search/GlobalSearch', () => ({ GlobalSearch: () => null }))
vi.mock('../../components/system/PasskeyEnrollmentPrompt', () => ({
  PasskeyEnrollmentPrompt: () => null,
}))
vi.mock('../../components/system/ServerNamePrompt', () => ({ ServerNamePrompt: () => null }))
vi.mock('../../components/users/LanguageMenu', () => ({ LanguageMenu: () => null }))
vi.mock('../../components/users/ThemeMenu', () => ({
  ThemeMenu: () => <button type="button" aria-label="Appearance" />,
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
vi.mock('../../components/ui/AlertBell', () => ({ AlertBell: () => null }))
vi.mock('../../components/activity/ActivityButton', () => ({ ActivityButton: () => null }))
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
vi.mock('../../hooks/use-server-name', () => ({ useServerName: () => ({ info: null }) }))
vi.mock('../../hooks/useConnectionHealth', () => ({ useConnectionHealth: () => null }))
vi.mock('../../lib/connection-health', () => ({ describeConnectionHealth: () => null }))
vi.mock('../AddonPageLoader', () => ({ flattenPages: () => [] }))
vi.mock('../AddonPageFrame', () => ({
  ShellContentBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('../KeepAliveOutlet', () => ({ KeepAliveOutlet: () => null }))

const KEY = 'dominevo:sidebar-collapsed-groups'

function mount(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AppLayout />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Section headers in sidebar order: cameras, connections, system. */
function headers(container: HTMLElement): HTMLButtonElement[] {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]:not([aria-haspopup])'),
  )
}

function expanded(container: HTMLElement): (string | null)[] {
  return headers(container).map((h) => h.getAttribute('aria-expanded'))
}

beforeEach(() => {
  window.localStorage.clear()
})

describe('AppLayout sidebar sections', () => {
  it('every section is open by default', () => {
    const { container } = mount('/devices')
    expect(expanded(container)).toEqual(['true', 'true', 'true'])
  })

  it('a header click folds the section and the choice survives a remount', () => {
    const first = mount('/devices')
    const connections = headers(first.container)[1]
    if (connections === undefined) throw new Error('no connections header')
    fireEvent.click(connections)
    expect(expanded(first.container)).toEqual(['true', 'false', 'true'])
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? '[]')).toEqual(['connections'])
    first.unmount()

    const second = mount('/devices')
    expect(expanded(second.container)).toEqual(['true', 'false', 'true'])
  })

  it('the section holding the current route stays open even when stored folded', () => {
    window.localStorage.setItem(KEY, JSON.stringify(['cameras', 'connections']))
    const { container } = mount('/library')
    expect(expanded(container)).toEqual(['true', 'false', 'true'])
    const cameras = headers(container)[0]
    if (cameras === undefined) throw new Error('no cameras header')
    fireEvent.click(cameras)
    expect(expanded(container)).toEqual(['true', 'false', 'true'])
  })

  it('an unreadable stored value falls back to everything open', () => {
    window.localStorage.setItem(KEY, '{not json')
    const { container } = mount('/devices')
    expect(expanded(container)).toEqual(['true', 'true', 'true'])
  })
})
