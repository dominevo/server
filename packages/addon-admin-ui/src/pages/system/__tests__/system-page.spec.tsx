// @vitest-environment jsdom
/**
 * System keeps only Settings; the pages it used to host are tabs of Diagnostics, the old
 * standalone routes no longer exist, and the sidebar lists System and Diagnostics once each.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../Settings', () => ({ SettingsPage: () => <p>settings-content</p> }))
vi.mock('../Diagnostics', () => ({ DiagnosticsPage: () => <p>diagnostics-content</p> }))

import { buildNavSections } from '../../../lib/nav-items'
import { DIAGNOSTICS_PAGE_PATH, SYSTEM_PAGE_PATH } from '../../../lib/system-page-url'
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

describe('removed standalone routes', () => {
  it.each([
    '/system/capabilities',
    '/system/api-explorer?method=addons.list',
  ])('%s matches no route and redirects nowhere', (from) => {
    renderAt(from)
    expect(screen.getByTestId('where').textContent).toBe(from)
    expect(screen.queryByText('diagnostics-page')).toBeNull()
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
    for (const gone of ['/system/capabilities', '/system/api-explorer'])
      expect(paths).not.toContain(gone)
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
