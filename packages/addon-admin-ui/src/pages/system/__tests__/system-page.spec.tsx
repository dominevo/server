// @vitest-environment jsdom
/**
 * System keeps only Settings; the pages it used to host are tabs of Diagnostics, the legacy
 * standalone routes redirect there, and the sidebar lists System and Diagnostics once each.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../Settings', () => ({ SettingsPage: () => <p>settings-content</p> }))
vi.mock('../Diagnostics', () => ({ DiagnosticsPage: () => <p>diagnostics-content</p> }))

import { SystemTabRedirect } from '../../../components/system/SystemTabRedirect'
import { buildNavSections } from '../../../lib/nav-items'
import {
  DIAGNOSTICS_PAGE_PATH,
  SYSTEM_LEGACY_ROUTES,
  SYSTEM_PAGE_PATH,
} from '../../../lib/system-page-url'
import { SystemPage } from '../System'

function Where() {
  const loc = useLocation()
  return <output data-testid="where">{loc.pathname + loc.search}</output>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={SYSTEM_PAGE_PATH} element={<SystemPage />} />
        <Route path="/system/storage" element={<div>data-page</div>} />
        <Route path={DIAGNOSTICS_PAGE_PATH} element={<div>diagnostics-page</div>} />
        {SYSTEM_LEGACY_ROUTES.map((r) => (
          <Route key={r.path} path={r.path} element={<SystemTabRedirect tab={r.tab} />} />
        ))}
      </Routes>
      <Where />
    </MemoryRouter>,
  )
}

describe('SystemPage', () => {
  it('shows Settings, with no tab strip of its own', () => {
    renderAt('/system/settings')
    expect(screen.getByText('settings-content')).toBeTruthy()
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('the pages it used to host are not tabs of it any more', () => {
    renderAt('/system/settings?tab=capabilities')
    expect(screen.getByText('settings-content')).toBeTruthy()
    expect(screen.queryByText('capabilities-content')).toBeNull()
  })
})

describe('legacy standalone routes', () => {
  it.each([
    ['/system/capabilities', '/system/diagnostics?tab=capabilities'],
    [
      '/system/api-explorer?method=addons.list',
      '/system/diagnostics?method=addons.list&tab=api-explorer',
    ],
  ])('%s redirects to its Diagnostics tab', (from, to) => {
    renderAt(from)
    expect(screen.getByTestId('where').textContent).toBe(to)
    expect(screen.getByText('diagnostics-page')).toBeTruthy()
  })

  it('the old /system/settings?tab=secrets deep link follows to Data', () => {
    renderAt('/system/settings?view=audit&tab=secrets')
    expect(screen.getByTestId('where').textContent).toBe(
      '/system/storage?tab=secrets&secretsView=audit',
    )
  })
})

describe('sidebar', () => {
  const t = ((key: string, fallback?: string) => fallback ?? key) as never
  const paths = buildNavSections({ t, isAdmin: true }).flatMap((s) => s.items.map((i) => i.path))

  it('lists System and Diagnostics once, and none of the pages Diagnostics now hosts', () => {
    expect(paths.filter((p) => p === SYSTEM_PAGE_PATH)).toHaveLength(1)
    expect(paths.filter((p) => p === DIAGNOSTICS_PAGE_PATH)).toHaveLength(1)
    for (const r of SYSTEM_LEGACY_ROUTES) expect(paths).not.toContain(r.path)
    for (const gone of [
      '/system/logs',
      '/system/jobs',
      '/system/terminal',
      '/system/addon-settings',
      '/system/integrations',
    ]) {
      expect(paths).not.toContain(gone)
    }
  })
})
